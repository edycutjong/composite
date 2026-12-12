import { createHash } from 'node:crypto';
// The one-time calibration freeze (invariant I8).
// Re-derives the calibration window from the stored raw pages with the frozen engine, then computes, per core stock:
//   floor_bps            leave-one-venue-out stability (≥ 90 % of recomputes inside u = max(u_raw, floor); > 25 bps → cannot arm)
//   structural_bps       median Jupiter buy premium per size bucket over quiet minutes (thin < 60 → window extends to 09:00 UTC)
//   structural_tape_bps  median dev_bps of quiet executed buy prints (USDC-paired, one per tx) per size bucket
// and the fixed before the data lag-aligned premium test + the L distribution. Dry run by default; --write freezes
// config/params.json and docs/CALIBRATION.md. Refuses to write before the window has closed.
//
//   tsx scripts/calibrate.ts --raw <collector-out> [--from 2026-12-12T01:00Z --to 2026-12-12T05:00Z] [--write]
//   env: DATABASE_URL (trades), RPC_URL/RPC_TOKEN (mint accounts)
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import {
  aggregateByTx, CALIBRATION, ENGINE_VERSION, fillNearest, floorFromStability, isQuiet, lagAlignedTest, PARAMS, quantile, median,
  regimeOf, SIZE_BUCKETS, structuralFromQuotes, structuralFromTape, type FrozenParams, type QuoteObs, type TapeObs, type VenueTable,
} from '@composite/engine';
import { multAt, readMintMeta, type MintMeta } from '../apps/collector/src/mint.js';
import { deriveWindow, type WinSnapshot } from '../apps/collector/src/window.js';

const args = process.argv.slice(2);
const arg = (n: string, d?: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const RAW = path.resolve(arg('--raw', '../logs/collector')!);
const from = new Date(arg('--from', CALIBRATION.from)!);
const to = new Date(arg('--to', CALIBRATION.to)!);
const WRITE = args.includes('--write');
const CORE = (arg('--stocks', 'nvidia,tesla,microstrategy,alphabet-class-a')!).split(',');
const ROOT = new URL('..', import.meta.url).pathname;

if (WRITE && Date.now() < to.getTime() + 60_000) { console.error(`refusing to freeze before the window closes (${to.toISOString()})`); process.exit(2); }
if (WRITE && fs.existsSync(path.join(ROOT, 'config/params.json')) && !args.includes('--force-refreeze')) { console.error('config/params.json exists: the calibration is frozen once (I8)'); process.exit(2); }

const venues: VenueTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/venues.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(path.join(RAW, 'state.json'), 'utf8'));
const mintMeta = new Map<string, MintMeta>();
for (const s of CORE) { const m = state.mints[s]?.primary; if (m) mintMeta.set(m, await readMintMeta(m)); }

const log: string[] = [];
const out = (s = '') => { console.log(s); log.push(s); };
const f = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));

out(`# Calibration — ${ENGINE_VERSION}`);
out();
out(`Window ${from.toISOString()} → ${to.toISOString()} (regime at start: ${regimeOf(from)}), core stocks ${CORE.join(', ')}. Re-derived from raw pages by ${ENGINE_VERSION}; venue table ${venues.version}.`);
out(`Mint accounts read ${new Date().toISOString()}: ${[...mintMeta.values()].map((m) => `${m.mint.slice(0, 6)}… dec ${m.decimals} multiplier in force ${multAt(m, from.getTime() / 1000)}`).join(' · ')}`);

// ---- pass 1: floor from leave-one-venue-out stability
const ctx = { venues, mints: state.mints, mintMeta, stocks: CORE };
const w1 = deriveWindow(RAW, from, to, ctx);
out(`Raw tick files: ${w1.files}; minutes without a file: ${w1.missing_minutes}.`);
out();
out('## floor_bps — leave-one-venue-out stability (target ≥ 90 % of recomputes within u = max(u_raw, floor); > 25 bps cannot arm)');
out();
out('| stock | snapshots | recomputes | floor_bps | coverage | coverage at 25 bps | can arm |');
out('|---|---|---|---|---|---|---|');
const floors: Record<string, ReturnType<typeof floorFromStability>> = {};
for (const s of CORE) {
  // Every minute with a computable P and ≥ 2 venues — including venues-disagree and thin minutes: the band never selects its own sample.
  const snaps = w1.snaps.filter((x) => x.stock_id === s && x.P != null && x.venues.length >= 2);
  const fr = floorFromStability(snaps.map((x) => ({ P: x.P, u_raw_bps: x.u_raw_bps, venues: x.venues })));
  floors[s] = fr;
  out(`| ${s} | ${fr.n_snapshots} | ${fr.n_recomputes} | ${fr.floor_bps} | ${(fr.coverage * 100).toFixed(1)} % | ${(fr.coverage_at_max * 100).toFixed(1)} % | ${fr.can_arm ? 'yes' : 'NO'} |`);
}

// ---- pass 2: re-derive with the per-stock floor → u → quiet minutes
const w = deriveWindow(RAW, from, to, { ...ctx, floorFor: (s) => floors[s]?.floor_bps });
const snapAt = new Map<string, WinSnapshot>();
for (const s of w.snaps) snapAt.set(`${s.stock_id}@${s.minute}`, s);
const quoteObs: QuoteObs[] = [];
const lagObs: { stock_id: string; size_usd: number; raw: number; at60: number | null; at120: number | null }[] = [];
for (const q of w.quotes) {
  const s = snapAt.get(`${q.stock_id}@${q.minute}`);
  if (!s || s.P == null || q.eff == null) { quoteObs.push({ stock_id: q.stock_id, size_usd: q.size_usd, ts_minute: String(q.minute), premium_bps: null, quiet: false }); continue; }
  const prem = (q.eff / s.P - 1) * 1e4;
  const quiet = isQuiet(s);
  quoteObs.push({ stock_id: q.stock_id, size_usd: q.size_usd, ts_minute: String(q.minute), premium_bps: prem, quiet });
  if (quiet) {
    const a = snapAt.get(`${q.stock_id}@${q.minute + 60_000}`)?.P ?? null, b = snapAt.get(`${q.stock_id}@${q.minute + 120_000}`)?.P ?? null;
    lagObs.push({ stock_id: q.stock_id, size_usd: q.size_usd, raw: prem, at60: a ? (q.eff / a - 1) * 1e4 : null, at120: b ? (q.eff / b - 1) * 1e4 : null });
  }
}

out();
out('## Reference health on the window (re-derived)');
out();
out('| stock | snapshots | OK | FILL-armed | quiet | u_raw p50/p90 | move p50/p90 | ref_age p50/p90/max | n_eff p10 | reasons |');
out('|---|---|---|---|---|---|---|---|---|---|');
for (const s of CORE) {
  const xs = w.snaps.filter((x) => x.stock_id === s);
  const reasons = new Map<string, number>();
  for (const x of xs) for (const r of x.reasons) reasons.set(r, (reasons.get(r) ?? 0) + 1);
  const col = (k: keyof WinSnapshot) => xs.map((x) => x[k] as number).filter((v) => v != null && Number.isFinite(v));
  out(`| ${s} | ${xs.length} | ${xs.filter((x) => x.verdict === 'OK').length} | ${xs.filter((x) => x.fill_armed).length} | ${xs.filter(isQuiet).length} | ${f(quantile(col('u_raw_bps'), 0.5))} / ${f(quantile(col('u_raw_bps'), 0.9))} | ${f(quantile(col('move_bps'), 0.5))} / ${f(quantile(col('move_bps'), 0.9))} | ${f(quantile(col('ref_age_s'), 0.5), 0)} / ${f(quantile(col('ref_age_s'), 0.9), 0)} / ${f(Math.max(...col('ref_age_s')), 0)} | ${f(quantile(col('n_eff'), 0.1), 2)} | ${[...reasons].map(([k, v]) => `${k} ${v}`).join(', ') || '–'} |`);
}

// ---- lag-aligned test (fixed before the data: decides the headline once, before any figure)
const lag = lagAlignedTest(lagObs);
out();
out('## Lag-aligned premium test (rule fixed before the data; frozen in config/params.json)');
out();
out(`Pooled over quiet quotes (n = ${lag.pooled.n}): median premium vs P(t) ${f(lag.pooled.raw_p50, 2)} bps · vs P(t+60 s) ${f(lag.pooled.at60_p50, 2)} (same quotes vs P(t): ${f(lag.pooled.raw60_p50, 2)}) · vs P(t+120 s) ${f(lag.pooled.at120_p50, 2)} (same quotes vs P(t): ${f(lag.pooled.raw120_p50, 2)}) → falls ≥ 50 %: ${lag.pooled.falls_50pct ? 'YES' : 'no'} → headline **${lag.headline}**.`);
out();
out('| stock | size | n | vs P(t) | vs P(t+60) | vs P(t+120) | ≥ 50 % drop |');
out('|---|---|---|---|---|---|---|');
for (const [s, cells] of Object.entries(lag.cells)) for (const [z, c] of Object.entries(cells)) out(`| ${s} | $${z} | ${c.n} | ${f(c.raw_p50, 2)} | ${f(c.at60_p50, 2)} | ${f(c.at120_p50, 2)} | ${c.falls_50pct ? 'yes' : 'no'} |`);

// If the headline switches, structural_bps is derived on aligned data (the alignment with the larger drop).
let structObs = quoteObs;
if (lag.headline === 'lag-aligned') {
  const use = Math.abs(lag.pooled.at60_p50 ?? Infinity) <= Math.abs(lag.pooled.at120_p50 ?? Infinity) ? 60_000 : 120_000;
  out(`structural_bps derived on data aligned at t+${use / 1000} s.`);
  structObs = quoteObs.map((o) => {
    const q = w.quotes.find((x) => x.stock_id === o.stock_id && String(x.minute) === o.ts_minute && x.size_usd === o.size_usd);
    const a = snapAt.get(`${o.stock_id}@${Number(o.ts_minute) + use}`);
    return { ...o, premium_bps: q?.eff != null && a?.P ? (q.eff / a.P - 1) * 1e4 : null };
  });
}

// ---- structural_bps per stock × bucket
const st = structuralFromQuotes(structObs, CALIBRATION.min_quiet_quote_minutes);
out();
out('## structural_bps — usual buy-route premium (median over quiet minutes; thin < 60 quiet minutes)');
out();
out('| stock | $50 | $500 | $5k | $25k |');
out('|---|---|---|---|---|');
let thin = false;
for (const s of CORE) {
  const cells = SIZE_BUCKETS.map((b) => st[s]?.[String(b)]);
  if (cells.some((c) => !c || c.thin)) thin = true;
  out(`| ${s} | ${cells.map((c) => (c ? `${f(c.structural_bps, 2)} (n ${c.n_quiet}/${c.n_total}, p10–p90 ${f(c.p10)}…${f(c.p90)})${c.thin ? ' THIN' : ''}` : '–')).join(' | ')} |`);
}
if (thin) out(`\n**Thin calibration:** at least one stock/size bucket has < ${CALIBRATION.min_quiet_quote_minutes} quiet quote minutes → the fixed before the data rule extends the window once to ${CALIBRATION.extended_to} for every stock (re-run with --to ${CALIBRATION.extended_to}).`);

// ---- structural_tape_bps from executed prints
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const primaries = CORE.map((s) => state.mints[s]?.primary).filter(Boolean);
const tr = await db.query(
  `select tx_hash, stock_id, ts, direction, price_usd, stock_amount, is_anomalous from solana_trades
   where ts >= $1 and ts < $2 and price_src = 'usdc-amounts' and mint = any($3)`, [from.toISOString(), to.toISOString(), primaries]);
await db.end();
const txs = aggregateByTx(tr.rows.map((r) => ({ tx_hash: r.tx_hash, stock_id: r.stock_id, ts: r.ts.toISOString(), direction: r.direction, price_usd: r.price_usd == null ? null : Number(r.price_usd), shares: r.stock_amount == null ? null : Number(r.stock_amount), is_anomalous: r.is_anomalous })));
const tapeObs: TapeObs[] = [];
let noBracket = 0;
for (const t of txs.filter((x) => x.direction === 'buy')) {
  const m = Math.floor(Date.parse(t.ts) / 60_000) * 60_000;
  const before = snapAt.get(`${t.stock_id}@${m}`), after = snapAt.get(`${t.stock_id}@${m + 60_000}`);
  if (!before?.P || !after?.P || before.u_bps == null) { noBracket++; continue; }
  const moved = (Math.abs(after.P - before.P) / before.P) * 1e4;
  tapeObs.push({ stock_id: t.stock_id, usd: t.usd, dev_bps: (t.price_usd / before.P - 1) * 1e4, quiet: moved <= before.u_bps && before.verdict !== 'NO_REFERENCE' });
}
const tape = structuralFromTape(tapeObs, 20);
out();
out(`## structural_tape_bps — usual premium of executed buy prints (USDC-paired, primary mint, one per tx; quiet = reference moved ≤ u across the bracketing snapshots; cells with < 20 quiet prints are reported but not used)`);
out();
out(`Prints: ${tr.rows.length} rows → ${txs.length} txs (${txs.filter((x) => x.direction === 'buy').length} buys); buys without a bracketing snapshot: ${noBracket}.`);
out();
out('| stock | $50 | $500 | $5k | $25k |');
out('|---|---|---|---|---|');
for (const s of CORE) out(`| ${s} | ${SIZE_BUCKETS.map((b) => { const c = tape[s]?.[String(b)]; return c ? `${f(c.structural_bps, 2)} (n ${c.n_quiet}/${c.n_total})${c.thin ? ' thin' : ''}` : '–'; }).join(' | ')} |`);

// ---- L distribution at τ = 0 (copy rule: p90 of L > 2 × structural → "the line widens when the reference moves")
out();
out('## The line L = u + move + structural at τ = 0, over every minute with a reference');
out();
out('| stock | size | L p50 | L p90 | structural | p90 > 2 × structural |');
out('|---|---|---|---|---|---|');
const widen: string[] = [];
for (const s of CORE) for (const b of SIZE_BUCKETS) {
  const sb = st[s]?.[String(b)]?.structural_bps;
  if (sb == null) continue;
  const Ls = w.snaps.filter((x) => x.stock_id === s && x.u_bps != null && x.move_bps != null).map((x) => x.u_bps! + x.move_bps! + sb);
  const p90 = quantile(Ls, 0.9);
  const wide = p90 != null && sb > 0 && p90 > 2 * sb;
  if (wide) widen.push(`${s} $${b}`);
  out(`| ${s} | $${b} | ${f(median(Ls), 2)} | ${f(p90, 2)} | ${f(sb, 2)} | ${wide ? 'yes' : 'no'} |`);
}

// ---- freeze
const frozenAt = new Date().toISOString();
const pv = `params-v1.0-${frozenAt.slice(0, 16).replace(/[-:T]/g, '')}`;
const stocks: FrozenParams['stocks'] = {};
for (const s of CORE) {
  const own = Object.fromEntries(SIZE_BUCKETS.map((b) => { const c = st[s]?.[String(b)]; return [String(b), c && !c.thin ? c.structural_bps : null]; }));
  const nf = fillNearest(own);
  const tp = Object.fromEntries(SIZE_BUCKETS.map((b) => { const c = tape[s]?.[String(b)]; return [String(b), c && !c.thin ? c.structural_bps : null]; }));
  stocks[s] = { floor_bps: floors[s]!.floor_bps, floor_coverage: Math.round(floors[s]!.coverage * 1000) / 1000, floor_ok: floors[s]!.can_arm, structural_bps: nf.values, structural_src: nf.src, structural_tape_bps: tp };
}
const frozen: FrozenParams = {
  params_version: pv, engine_version: ENGINE_VERSION, frozen_at: frozenAt,
  venues_sha256: createHash('sha256').update(fs.readFileSync(new URL('../config/venues.json', import.meta.url))).digest('hex'), // pins the venue table (I8)
  calibration_window: { from: from.toISOString(), to: to.toISOString(), extended: to.getTime() > Date.parse(CALIBRATION.to) },
  headline: lag.headline, global: PARAMS, stocks,
  notes: [
    `quiet minute = reference present and moved ≤ u since the previous snapshot (I6 rule, u = max(u_raw, floor_bps of the stock))`,
    `thin bucket (< ${CALIBRATION.min_quiet_quote_minutes} quiet quote minutes) → nearest calibrated bucket of the same stock in log-size, ties to the smaller (stricter) bucket, labelled in structural_src`,
    ...(widen.length ? [`p90 of L exceeds 2 × structural_bps for: ${widen.join(', ')} → copy says "the line widens when the reference moves"`] : []),
  ],
};
out();
out(`## Frozen values (${pv})`);
out();
out('```json');
out(JSON.stringify(stocks, null, 1));
out('```');
if (WRITE) {
  if (thin && to.getTime() <= Date.parse(CALIBRATION.to)) { console.error('thin calibration: extend the window to 09:00 UTC (fixed before the data) before freezing'); process.exit(3); }
  fs.writeFileSync(path.join(ROOT, 'config/params.json'), JSON.stringify(frozen, null, 2) + '\n');
  fs.writeFileSync(path.join(ROOT, 'docs/CALIBRATION.md'), log.join('\n') + '\n');
  console.error(`FROZEN ${pv} → config/params.json, docs/CALIBRATION.md`);
} else console.error('dry run (no --write): nothing frozen');
