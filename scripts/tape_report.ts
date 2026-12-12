// Overpay tape report — replays every recorded Solana buy of the 4 core xStocks against the snapshot of its minute,
// on OUT-OF-SAMPLE data only (the calibration window Sat 01:00–05:00 UTC is excluded, and the run stops if any figure
// would use a snapshot from inside it, a snapshot not derived by the frozen engine, or params that drifted — I8).
//
//   tsx scripts/tape_report.ts [--from ISO] [--to ISO] [--raw ../logs/collector] [--write] [--json]
//     --write  → docs/TAPE.md + docs/tape-report.json, and the tape_lines / tape_reports tables the app reads
//   env: DATABASE_URL, RPC_URL/RPC_TOKEN (mint accounts: Token-2022 scaled-UI multiplier)
//
// Sections (rule fixed before the data; frozen in config/params.json): coverage · headline premium distribution (P and P_spot) · tape line
// flags + both overpay figures · policy line on routed quotes · decision outcome (does refusing help?) · who buys ·
// lag-aligned premium + L distribution · accuracy tests (a) LOO stability, (b) out-of-venue prediction vs CoinGecko's
// aggregate, (c) the Monday-open test. Every figure here is printed by this script; nothing is typed by hand.
import fs from 'node:fs';
import path from 'node:path';
import {
  aggregateByTx, bucketFor, coverageGaps, ENGINE_VERSION, inGap, judgeTapeTrade, quantiles, referenceFromVenues, SIZE_BUCKETS,
  usdAbove, waitOutcome, weightedMedian, type QuotePoint, type TapeJudgement, type TradePoll, type VenuePrice,
} from '@composite/engine';
import { evaluate, USDC_MINT, type GuardResult } from '@composite/guard';
import { readTick } from '../apps/collector/src/derive.js';
import { multAt, readMintMeta, type MintMeta } from '../apps/collector/src/mint.js';
import { db, guardCalib, loadFrozen, mintsState, RAW_DEFAULT, rowToSnapshot, type StoredSnapshot } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const WRITE = a.includes('--write');
const RAW = path.resolve(opt('--raw', RAW_DEFAULT)!);
const ROOT = new URL('..', import.meta.url).pathname;
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'] as const;
const TICKER: Record<string, string> = { nvidia: 'NVDAx', tesla: 'TSLAx', microstrategy: 'MSTRx', 'alphabet-class-a': 'GOOGLx' };
const WINDOW1 = { from: '2026-12-11T21:00:00.000Z', to: '2026-12-14T14:30:00.000Z', label: 'Fri 11 Dec 21:00 UTC (NYSE close) → Mon 14 Dec 14:30 UTC (open)' };
const MIN = 60_000;
const CAPTURE_START = '2026-12-11T20:03:00.000Z'; // first raw tick on disk (docs/KILL-TEST-RESULT.md)
const recordedH = (t: number) => Math.round(((t - Math.max(t - 24 * 3600_000, Date.parse(CAPTURE_START))) / 3600_000) * 10) / 10;

const frozen = loadFrozen(); // throws on engine/param/venue drift from the freeze
if (!frozen) throw new Error('no frozen params (config/params.json): the tape reports only after the calibration freeze');
const cal = { from: Date.parse(frozen.calibration_window.from), to: Date.parse(frozen.calibration_window.to) };
const from = Date.parse(opt('--from', WINDOW1.from)!);
const to = Math.min(Date.parse(opt('--to', WINDOW1.to)!), Date.now());
const inCal = (t: number) => t >= cal.from && t < cal.to;

const mints = mintsState(RAW);
const primary = Object.fromEntries(CORE.map((s) => [s, mints[s]!.primary!])) as Record<string, string>;
const meta = new Map<string, MintMeta>();
for (const s of CORE) meta.set(primary[s]!, await readMintMeta(primary[s]!));

const c = db();
await c.connect();

// ---------------------------------------------------------------- snapshots (+ 2 minutes past the end for the bracket / lag)
const snapRows = (await c.query(
  `select * from snapshots where stock_id = any($1) and ts_minute >= $2 and ts_minute <= $3 order by ts_minute`,
  [CORE, new Date(from - MIN).toISOString(), new Date(to + 3 * MIN).toISOString()])).rows;
const snaps = new Map<string, StoredSnapshot & { raw: any }>();
const used = new Set<string>(); // every snapshot a figure touches → checked against I8 at the end
for (const r of snapRows) snaps.set(`${r.stock_id}@${Date.parse(new Date(r.ts_minute).toISOString())}`, Object.assign(rowToSnapshot(r), { raw: r }));
const snapAt = (s: string, t: number) => { const x = snaps.get(`${s}@${t}`); if (x) used.add(`${s}@${t}`); return x; };
/** A snapshot for a lag figure: never one from inside the calibration window (I8), marked as used. */
const lagAt = (s: string, t: number) => (inCal(t) ? undefined : snapAt(s, t));
const reportable = (t: number, regime: string | null) => t >= from && t < to && !inCal(t) && regime !== 'regular';

// ---------------------------------------------------------------- trades (USDC-paired prints of the primary mint, one per tx)
const tr = (await c.query(
  `select tx_hash, stock_id, mint, ts, direction, price_usd, price_src, stock_amount, volume_usd, is_anomalous, tx_from, kind_agrees
     from solana_trades where stock_id = any($1) and ts >= $2 and ts < $3`,
  [CORE, new Date(from).toISOString(), new Date(to).toISOString()])).rows;
const txFrom = new Map<string, string | null>();
for (const r of tr) if (!txFrom.has(r.tx_hash)) txFrom.set(r.tx_hash, r.tx_from);
const prim = tr.filter((r) => r.mint === primary[r.stock_id] && r.price_src === 'usdc-amounts');
const counts = {
  rows_all_mints: tr.length, rows_other_mints: tr.filter((r) => r.mint !== primary[r.stock_id]).length,
  rows_primary_not_usdc: tr.filter((r) => r.mint === primary[r.stock_id] && r.price_src !== 'usdc-amounts').length,
  rows_primary_usdc: prim.length, anomalous: prim.filter((r) => r.is_anomalous).length,
  kind_disagrees: prim.filter((r) => r.kind_agrees === false).length,
};
const txs = aggregateByTx(prim.map((r) => ({ tx_hash: r.tx_hash, stock_id: r.stock_id, ts: new Date(r.ts).toISOString(), direction: r.direction, price_usd: r.price_usd == null ? null : Number(r.price_usd), shares: r.stock_amount == null ? null : Number(r.stock_amount), is_anomalous: r.is_anomalous })));

// ---------------------------------------------------------------- page_full: holes in the 5-minute trade poll
const polls: TradePoll[] = [];
let rawSeen = 0;
for (let t = Math.floor(from / MIN) * MIN - 10 * MIN; t < to; t += MIN) {
  const d = new Date(t).toISOString();
  const dir = path.join(RAW, 'raw', d.slice(0, 10), d.slice(11, 13));
  const base = `${d.slice(0, 10)}T${d.slice(11, 13)}${d.slice(14, 16)}Z`; // raw/YYYY-MM-DD/HH/YYYY-MM-DDTHHMMZ[.n].json.gz
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((x) => x.startsWith(base) && x.endsWith('.json.gz'))) {
    rawSeen++;
    let tick; try { tick = readTick(path.join(dir, f)); } catch { continue; }
    for (const r of tick.records as any[]) {
      if (r.kind !== 'token_trades' || r.status !== 200 || !Object.values(primary).includes(r.mint)) continue;
      const rows: any[] = r.body?.data ?? [];
      const ts = rows.map((x) => x.attributes?.block_timestamp).filter(Boolean).sort();
      polls.push({ mint: r.mint, fetched_at: r.fetched_at, n_rows: rows.length, oldest_ts: ts[0] ? new Date(ts[0]).toISOString() : null, newest_ts: ts.at(-1) ? new Date(ts.at(-1)).toISOString() : null });
    }
  }
}
const gaps = coverageGaps(polls);

// ---------------------------------------------------------------- tape lines
interface Line extends TapeJudgement { tx_hash: string; stock_id: string; ts: string; usd: number; price_usd: number; shares: number; regime: string; P: number | null; u_bps: number | null; move_bps: number | null; structural_tape_bps: number | null; page_full: boolean; tx_from: string | null; dev_lag60: number | null; dev_lag120: number | null; snapshot_sha256: string | null }
const lines: Line[] = [];
let excludedCal = 0, excludedRegular = 0;
for (const t of txs.filter((x) => x.direction === 'buy').sort((x, y) => x.ts.localeCompare(y.ts))) {
  const m = Math.floor(Date.parse(t.ts) / MIN) * MIN;
  const peek = snaps.get(`${t.stock_id}@${m}`);
  if (inCal(m) || inCal(m + MIN)) { excludedCal++; continue; }
  if ((peek?.regime ?? null) === 'regular') { excludedRegular++; continue; }
  const before = snapAt(t.stock_id, m), after = snapAt(t.stock_id, m + MIN);
  const b = bucketFor(t.usd);
  const st = b ? frozen.stocks[t.stock_id]?.structural_tape_bps[String(b)] ?? null : null;
  const j = judgeTapeTrade({ usd: t.usd, price_usd: t.price_usd }, before ? { P: before.P, P_spot: before.P_spot, u_bps: before.u_bps, move_bps: before.move_bps, verdict: before.verdict_ref } : null, after ? { P: after.P, P_spot: after.P_spot, u_bps: after.u_bps, move_bps: after.move_bps, verdict: after.verdict_ref } : null, st);
  const a60 = lagAt(t.stock_id, m + MIN)?.P, a120 = lagAt(t.stock_id, m + 2 * MIN)?.P;
  lines.push({
    ...j, tx_hash: t.tx_hash, stock_id: t.stock_id, ts: t.ts, usd: t.usd, price_usd: t.price_usd, shares: t.shares, regime: before?.regime ?? 'unknown',
    P: before?.P ?? null, u_bps: before?.u_bps ?? null, move_bps: before?.move_bps ?? null, structural_tape_bps: st,
    page_full: inGap(gaps, primary[t.stock_id]!, t.ts), tx_from: txFrom.get(t.tx_hash) ?? null,
    dev_lag60: a60 ? (t.price_usd / a60 - 1) * 1e4 : null, dev_lag120: a120 ? (t.price_usd / a120 - 1) * 1e4 : null,
    snapshot_sha256: before?.sha256 ?? null,
  });
}

// ---------------------------------------------------------------- routed quotes re-judged by the guard (τ = 0)
const qRows = (await c.query(
  `select q.stock_id, q.ts, q.ts_minute, q.size_usd, q.mint, q.in_amount, q.out_amount, q.route
     from jup_quotes q where q.stock_id = any($1) and q.status = 200 and q.ts_minute >= $2 and q.ts_minute < $3 order by q.ts_minute`,
  [CORE, new Date(from).toISOString(), new Date(to).toISOString()])).rows.filter((q) => q.mint === primary[q.stock_id]);
interface Judged { stock_id: string; t: number; size: number; regime: string; res: GuardResult }
const judged: Judged[] = [];
for (const q of qRows) {
  const t = Date.parse(new Date(q.ts_minute).toISOString());
  const s = snaps.get(`${q.stock_id}@${t}`);
  if (!s || !reportable(t, s.regime)) continue;
  used.add(`${q.stock_id}@${t}`);
  const size = Number(q.size_usd), mm = meta.get(q.mint)!;
  const res = evaluate({
    side: 'buy', size_usd: size, now: new Date(q.ts), snapshot: s,
    quote: { inputMint: USDC_MINT, outputMint: q.mint, inAmount: String(q.in_amount), outAmount: String(q.out_amount), routeLabels: ((q.route ?? []) as unknown[][]).map((h) => String(h[0] ?? '?')), fetched_at: new Date(q.ts).toISOString() },
    mint: { mint: q.mint, dec: mm.decimals, mult: String(multAt(mm, Date.parse(new Date(q.ts).toISOString()) / 1000)) },
    usdc_usd: s.usdc_usd ?? NaN, calib: guardCalib(frozen, q.stock_id, size), tau_bps: 0,
  });
  judged.push({ stock_id: q.stock_id, t, size, regime: s.regime ?? '?', res });
}
// the feed's own 24 h $ volume of each primary mint, ending at the window's last snapshot (for the coverage line)
const vol24ByStock = new Map<string, number>();
for (const s of CORE) {
  const r = await c.query(`select coalesce(sum(volume_usd), 0) v from solana_trades where stock_id = $1 and mint = $2 and ts > greatest($3::timestamptz - interval '24 hours', $4::timestamptz) and ts <= $3`, [s, primary[s], new Date(to).toISOString(), CAPTURE_START]);
  vol24ByStock.set(s, Number(r.rows[0].v));
}
await c.end();

// ---------------------------------------------------------------- figures
const r2 = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const regimes = ['after-hours', 'weekend-dark', 'pre-open'];
const by = <T,>(xs: T[], f: (x: T) => boolean) => xs.filter(f);

const status = (xs: Line[]) => ({ n: xs.length, quiet: xs.filter((l) => l.quiet).length, moving: xs.filter((l) => l.status === 'moving').length, no_bracket: xs.filter((l) => l.status === 'no-bracket').length, unlined: xs.filter((l) => l.status === 'unlined').length, page_full: xs.filter((l) => l.page_full).length });
const dist = (xs: number[]) => { const [p50, p90] = quantiles(xs, [0.5, 0.9]); return { n: xs.length, p50: r2(p50), p90: r2(p90), max: r2(xs.length ? Math.max(...xs) : null), on5k_p50: r2(p50 == null ? null : usdAbove(5000, p50)), on5k_p90: r2(p90 == null ? null : usdAbove(5000, p90)) }; };

const headline: Record<string, Record<string, unknown>> = {};
for (const s of CORE) {
  headline[s] = {};
  for (const g of ['all', ...regimes]) {
    const q = lines.filter((l) => l.stock_id === s && l.quiet && (g === 'all' || l.regime === g));
    headline[s]![g] = { vs_P: dist(q.map((l) => l.dev_bps!)), vs_P_spot: dist(q.map((l) => l.dev_spot_bps!).filter((x) => x != null)) };
  }
}

const flags = (xs: Line[]) => {
  const q = xs.filter((l) => l.quiet);
  const lined = q.filter((l) => l.status === 'inside' || l.status === 'beyond');
  const beyond = q.filter((l) => l.beyond_usual);
  return {
    buys: xs.length, quiet_buys: q.length, lined: lined.length, flagged: beyond.length,
    flagged_pct_of_lined: r2(lined.length ? (100 * beyond.length) / lined.length : null, 1),
    usd_beyond_line: r2(sum(beyond.map((l) => l.beyond_usd!))),
    usd_above_fair: r2(sum(q.filter((l) => l.dev_bps! > 0).map((l) => l.premium_usd!))),
    usd_net_vs_fair: r2(sum(q.map((l) => l.premium_usd!))),
    usd_volume_quiet: r2(sum(q.map((l) => l.usd))),
    median_gross_bps: r2(quantiles(q.map((l) => l.dev_bps!), [0.5])[0]),
    worst: beyond.length ? (() => { const w = beyond.reduce((x, y) => (y.beyond_usd! > x.beyond_usd! ? y : x)); return { ts: w.ts, stock: w.stock_id, usd: r2(w.usd), dev_bps: r2(w.dev_bps), L_tape: r2(w.L_tape), beyond_usd: r2(w.beyond_usd), tx: w.tx_hash }; })() : null,
  };
};
const tape = { total: flags(lines), ...Object.fromEntries(CORE.map((s) => [s, flags(lines.filter((l) => l.stock_id === s))])), by_regime: Object.fromEntries(regimes.map((g) => [g, flags(lines.filter((l) => l.regime === g))])) };

// policy line on routed quotes (out-of-sample refusal rate per stock × size)
const policy: Record<string, Record<string, unknown>> = {};
for (const s of CORE) {
  policy[s] = {};
  for (const z of SIZE_BUCKETS) {
    const js = judged.filter((j) => j.stock_id === s && j.size === z);
    const fill = js.filter((j) => j.res.verdict === 'FILL').length, usual = js.filter((j) => j.res.verdict === 'REFUSE:USUAL').length;
    const prem = js.map((j) => j.res.premium_bps).filter((x): x is number => x != null);
    const [p50, p90] = quantiles(prem, [0.5, 0.9]);
    policy[s]![z] = { minutes: js.length, fill, refuse_usual: usual, stale: js.filter((j) => j.res.verdict === 'STALE').length, no_reference: js.filter((j) => j.res.verdict === 'NO_REFERENCE').length, refusal_rate_pct: r2(fill + usual ? (100 * usual) / (fill + usual) : null, 1), premium_p50: r2(p50), premium_p90: r2(p90), structural_bps: js[0]?.res.structural_bps ?? frozen.stocks[s]?.structural_bps[String(z)] ?? null };
  }
}

// decision outcome: every refused minute → what waiting 5/15/60 minutes did at the same size
const outcome: Record<string, unknown> = {};
for (const z of SIZE_BUCKETS) {
  const pts = new Map<string, QuotePoint>();
  for (const j of judged.filter((x) => x.size === z && x.res.premium_bps != null && x.res.eff != null && x.res.P != null)) pts.set(`${j.stock_id}@${j.t}`, { t: j.t, premium_bps: j.res.premium_bps!, eff: j.res.eff!, P: j.res.P! });
  const refused = judged.filter((x) => x.size === z && x.res.verdict === 'REFUSE:USUAL');
  const ks: Record<string, unknown> = {};
  for (const k of [5, 15, 60]) {
    const ws = refused.map((j) => waitOutcome(pts.get(`${j.stock_id}@${j.t}`)!, pts.get(`${j.stock_id}@${j.t + k * MIN}`), k)).filter((w): w is NonNullable<typeof w> => w != null);
    const [g25, g50, g75] = quantiles(ws.map((w) => w.gain_bps), [0.25, 0.5, 0.75]);
    const later = refused.filter((j) => { const p = pts.get(`${j.stock_id}@${j.t + k * MIN}`); return p != null; });
    const nowInside = later.filter((j) => judged.find((x) => x.stock_id === j.stock_id && x.size === z && x.t === j.t + k * MIN)?.res.verdict === 'FILL').length;
    ks[`${k}m`] = { n: ws.length, gain_p25: r2(g25), gain_p50: r2(g50), gain_p75: r2(g75), waiting_lost: ws.filter((w) => w.gain_bps < 0).length, inside_line_after: nowInside, pool_closed_bps_p50: r2(quantiles(ws.map((w) => w.pool_bps), [0.5])[0]), ref_closed_bps_p50: r2(quantiles(ws.map((w) => w.ref_bps), [0.5])[0]) };
  }
  outcome[z] = { refused_minutes: refused.length, judged_minutes: judged.filter((x) => x.size === z && (x.res.verdict === 'FILL' || x.res.verdict.startsWith('REFUSE'))).length, by_stock: Object.fromEntries(CORE.map((s) => [s, refused.filter((j) => j.stock_id === s).length])), wait: ks };
}

// who buys (persona from the trade feed)
const persona = Object.fromEntries(['all', ...regimes].map((g) => {
  const xs = lines.filter((l) => g === 'all' || l.regime === g);
  const [p25, p50, p75, p90] = quantiles(xs.map((l) => l.usd), [0.25, 0.5, 0.75, 0.9]);
  return [g, { buys: xs.length, distinct_wallets: new Set(xs.map((l) => l.tx_from).filter(Boolean)).size, usd_p25: r2(p25), usd_p50: r2(p50), usd_p75: r2(p75), usd_p90: r2(p90), usd_max: r2(xs.length ? Math.max(...xs.map((l) => l.usd)) : null), over_5k: xs.filter((l) => l.usd >= 5000).length }];
}));

// lag-aligned premium (quotes and prints) + L distribution
const lag: Record<string, unknown> = {};
for (const g of ['all', ...regimes]) {
  const js = judged.filter((j) => (g === 'all' || j.regime === g) && j.res.eff != null && j.res.premium_bps != null);
  const raw: number[] = [], a60: number[] = [], a120: number[] = [];
  for (const j of js) {
    const p1 = lagAt(j.stock_id, j.t + MIN)?.P, p2 = lagAt(j.stock_id, j.t + 2 * MIN)?.P;
    if (p1 && p2) { raw.push(j.res.premium_bps!); a60.push((j.res.eff! / p1 - 1) * 1e4); a120.push((j.res.eff! / p2 - 1) * 1e4); }
  }
  const ls = lines.filter((l) => (g === 'all' || l.regime === g) && l.quiet && l.dev_lag60 != null && l.dev_lag120 != null);
  const L5k = judged.filter((j) => (g === 'all' || j.regime === g) && j.size === 5000 && j.res.L0_bps != null).map((j) => j.res.L0_bps!);
  const [L50, L90] = quantiles(L5k, [0.5, 0.9]);
  lag[g] = {
    quotes: { n: raw.length, raw_p50: r2(quantiles(raw, [0.5])[0]), at60_p50: r2(quantiles(a60, [0.5])[0]), at120_p50: r2(quantiles(a120, [0.5])[0]) },
    prints: { n: ls.length, raw_p50: r2(quantiles(ls.map((l) => l.dev_bps!), [0.5])[0]), at60_p50: r2(quantiles(ls.map((l) => l.dev_lag60!), [0.5])[0]), at120_p50: r2(quantiles(ls.map((l) => l.dev_lag120!), [0.5])[0]) },
    L_5k: { n: L5k.length, p50: r2(L50), p90: r2(L90) },
  };
}

// accuracy tests on out-of-sample OK snapshots
const venuesOf = (raw: any): Omit<VenuePrice, 'weight'>[] => (Array.isArray(raw.venues) ? raw.venues : []).map((v: any[]) => ({ venue_id: String(v[0]), venue_class: v[1], price: Number(v[2]), vol_usd: Number(v[3]), age_s: Number(v[4]), n_rows: Number(v[5]) }));
const accuracy: Record<string, unknown> = {};
for (const s of CORE) {
  let looIn = 0, looN = 0, covIn = 0, covN = 0, wins = 0, pairs = 0;
  const eOurs: number[] = [], eCg: number[] = [];
  const dCg: number[] = [], dSpotCg: number[] = [];
  for (const [k, x] of snaps) {
    if (!k.startsWith(`${s}@`)) continue;
    const t = Number(k.split('@')[1]);
    if (!reportable(t, x.regime) || x.verdict_ref !== 'OK' || x.P == null || x.u_bps == null) continue;
    used.add(k);
    if (x.cg_aggregate) { dCg.push((x.P / x.cg_aggregate - 1) * 1e4); if (x.P_spot) dSpotCg.push((x.P_spot / x.cg_aggregate - 1) * 1e4); }
    const vs = venuesOf(x.raw);
    const nxt = lagAt(s, t + MIN);
    const nv = nxt ? new Map(venuesOf(nxt.raw).map((v) => [v.venue_id, v.price])) : new Map<string, number>();
    for (let i = 0; i < vs.length; i++) {
      const rest = vs.filter((_, j) => j !== i);
      const Pm = referenceFromVenues(rest);
      if (Pm != null) { looN++; if ((Math.abs(x.P - Pm) / x.P) * 1e4 <= x.u_bps) looIn++; }
      covN++; if ((Math.abs(vs[i]!.price / x.P - 1)) * 1e4 <= x.u_bps) covIn++;
      const next = nv.get(vs[i]!.venue_id);
      if (Pm != null && next && x.cg_aggregate) {
        const eo = Math.abs(Pm / next - 1) * 1e4, ec = Math.abs(x.cg_aggregate / next - 1) * 1e4;
        eOurs.push(eo); eCg.push(ec); pairs++; if (eo < ec) wins++;
      }
    }
  }
  accuracy[s] = {
    loo_stability_pct: r2(looN ? (100 * looIn) / looN : null, 1), loo_n: looN,
    constituent_coverage_pct: r2(covN ? (100 * covIn) / covN : null, 1), coverage_n: covN,
    vs_coingecko_aggregate: (() => { const [p10, p50, p90] = quantiles(dCg, [0.1, 0.5, 0.9]); const [a50, a90] = quantiles(dCg.map(Math.abs), [0.5, 0.9]); return { n: dCg.length, p10: r2(p10), p50: r2(p50), p90: r2(p90), abs_p50: r2(a50), abs_p90: r2(a90), spot_p50: r2(quantiles(dSpotCg, [0.5])[0]) }; })(),
    predict_next_minute: { pairs, ours_better_pct: r2(pairs ? (100 * wins) / pairs : null, 1), ours_err_p50_bps: r2(quantiles(eOurs, [0.5])[0]), cg_err_p50_bps: r2(quantiles(eCg, [0.5])[0]) },
  };
}

// (c) Monday-open test — needs Mon 00:59 / 02:00 and 14:29 / 15:30 UTC snapshots; pending until they exist.
const monday: Record<string, unknown> = {};
for (const [lbl, t0s, t1s] of [['first US session (Mon 01:00 UTC)', '2026-12-14T00:59:00Z', '2026-12-14T02:00:00Z'], ['regular open (Mon 14:30 UTC)', '2026-12-14T14:29:00Z', '2026-12-14T15:30:00Z']] as const) {
  const t0 = Date.parse(t0s), t1 = Date.parse(t1s);
  const rows: Record<string, unknown> = {};
  for (const s of CORE) {
    const x0 = lagAt(s, t0), x1 = lagAt(s, t1);
    if (!x0 || !x1 || x1.P_spot == null) { rows[s] = 'pending'; continue; }
    const perps = venuesOf(x0.raw).filter((v) => v.venue_class === 'PERP_INDEX');
    const perpMed = weightedMedian(perps.map((v) => ({ v: v.price, w: 1 })));
    const q500 = judged.find((j) => j.stock_id === s && j.t === t0 && j.size === 500)?.res.eff ?? null;
    const d = (p: number | null | undefined) => (p == null ? null : r2((p / x1.P_spot! - 1) * 1e4));
    rows[s] = { P: d(x0.P), P_spot: d(x0.P_spot), perp_median: d(perpMed), jupiter_500: d(q500) };
  }
  monday[lbl] = rows;
}

// replay hero minute per stock, by the written rule: after the calibration cut, quotes at all 4
// sizes, regular session closed, ≥ 3 venues and ≥ 2 classes, judged (FILL/REFUSE) → the largest $5,000 gap (premium − L,
// τ = 0), ties earliest; the median minute is printed beside it so the reader sees the hero is a tail.
const replay: Record<string, unknown> = {};
for (const s of CORE) {
  const sizesAt = new Map<number, number>();
  for (const j of judged.filter((x) => x.stock_id === s)) sizesAt.set(j.t, (sizesAt.get(j.t) ?? 0) + 1);
  const cands = judged.filter((j) => {
    const x = snaps.get(`${s}@${j.t}`);
    return j.stock_id === s && j.size === 5000 && j.t >= cal.to && sizesAt.get(j.t) === 4 && (j.res.verdict === 'FILL' || j.res.verdict.startsWith('REFUSE'))
      && x != null && x.n_venues >= 3 && x.n_classes >= 2 && j.res.premium_bps != null && j.res.L_bps != null;
  }).map((j) => ({ t: j.t, gap: j.res.premium_bps! - j.res.L_bps!, verdict: j.res.verdict }));
  const best = cands.reduce<typeof cands[number] | null>((b, c) => (!b || c.gap > b.gap ? c : b), null);
  const sorted = [...cands].sort((a, b) => a.gap - b.gap);
  const med = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : null;
  replay[s] = { candidates: cands.length, hero: best ? { minute: new Date(best.t).toISOString(), gap_bps: r2(best.gap), verdict: best.verdict } : null, median: med ? { minute: new Date(med.t).toISOString(), gap_bps: r2(med.gap), verdict: med.verdict } : null };
}

// coverage line: tape $ volume ÷ the mint's 24 h volume (CoinGecko, Solana tickers of the primary mint, latest snapshot)
const coverage: Record<string, unknown> = {};
for (const s of CORE) {
  const latest = [...snaps.values()].filter((x) => x.stock_id === s).at(-1);
  const cons: any[][] = Array.isArray(latest?.raw.constituents) ? latest!.raw.constituents : [];
  const vol24 = sum(cons.filter((r) => r[1] === 'DEX_SOLANA' && String(r[3]).toLowerCase() === primary[s]!.toLowerCase()).map((r) => Number(r[6]) || 0));
  const t1 = latest ? Date.parse(latest.ts_minute) : to, t0 = t1 - 24 * 3600_000;
  const tape24 = vol24ByStock.get(s) ?? 0;
  coverage[s] = { mint: primary[s], cg_24h_volume_usd: r2(vol24, 0), tape_24h_volume_usd: r2(tape24, 0), recorded_hours: recordedH(to), ratio: r2(vol24 ? tape24 / vol24 : null, 3), at: latest?.ts_minute ?? null };
}

// ---------------------------------------------------------------- I8: refuse rather than report on in-sample or unfrozen data
const bad: string[] = [];
for (const k of used) {
  const s = snaps.get(k)!;
  const t = Number(k.split('@')[1]);
  if (inCal(t)) bad.push(`${k} is inside the calibration window`);
  if (s.engine_version !== frozen.engine_version || s.engine_version !== ENGINE_VERSION) bad.push(`${k} engine ${s.engine_version}`);
  if (s.params_version !== frozen.params_version) bad.push(`${k} params ${s.params_version}`);
}
if (bad.length) { console.error(`tape_report REFUSES (I8): ${bad.length} snapshot(s) not reportable, e.g.\n  ${bad.slice(0, 5).join('\n  ')}`); process.exit(1); }

const report = {
  generated_at: new Date().toISOString(), engine_version: frozen.engine_version, params_version: frozen.params_version,
  window: { from: new Date(from).toISOString(), to: new Date(to).toISOString(), label: WINDOW1.label, closed: to >= Date.parse(WINDOW1.to), calibration_excluded: frozen.calibration_window },
  counts: { ...counts, tx_buys: txs.filter((t) => t.direction === 'buy').length, tx_sells: txs.filter((t) => t.direction === 'sell').length, buys_excluded_calibration: excludedCal, buys_excluded_regular: excludedRegular, lines: status(lines), raw_files_read: rawSeen, trade_polls: polls.length, polls_full: polls.filter((p) => p.n_rows >= 300).length, coverage_gaps: gaps.length, gap_minutes: r2(sum(gaps.map((g) => (Date.parse(g.to) - Date.parse(g.from)) / MIN)), 1), snapshots_used: used.size },
  headline, tape, policy, outcome, persona, lag, accuracy, monday, coverage, replay, gaps,
};

// ---------------------------------------------------------------- output
const md: string[] = [];
const f = (x: unknown, d = 2) => (x == null ? '–' : typeof x === 'number' ? x.toFixed(d) : String(x));
const sg = (x: number | null | undefined, d = 2) => (x == null ? '–' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}`);
const usd = (x: number | null | undefined) => (x == null ? '–' : `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const W = report.window;
md.push(`# TAPE — what Solana buyers of tokenized stocks paid while NYSE was closed`, '',
  `> Generated by \`scripts/tape_report.ts\` at ${report.generated_at} · ${report.engine_version} · ${report.params_version}. Every figure below is printed by the script; nothing is typed by hand. Powered by [CoinGecko API](https://www.coingecko.com/en/api).`, '',
  `**Window:** ${W.label} — ${W.closed ? 'closed' : `**in progress, data through ${W.to}**`}. Out-of-sample only: the calibration window ${frozen.calibration_window.from} → ${frozen.calibration_window.to} is excluded (${excludedCal} buys), and so are minutes of the regular session (${excludedRegular} buys). The script refuses to run if a figure would use a snapshot from inside the calibration window or one not derived by the frozen engine (I8); ${used.size} snapshots passed that check.`, '');
const T = tape.total;
md.push(`## The three figures`, '',
  `| trades flagged (beyond the tape's usual-cost line) | dollars beyond the line | dollars paid above the composite fair price (gross, quiet buys) |`, `|---|---|---|`,
  `| **${T.flagged}** of ${T.lined} lined quiet buys (${f(T.flagged_pct_of_lined, 1)} %) | **${usd(T.usd_beyond_line)}** | **${usd(T.usd_above_fair)}** (net of buys below fair: ${usd(T.usd_net_vs_fair)}) |`, '',
  `"A guard at the tape line would have flagged ${T.flagged} of ${T.lined} buys." These trades executed; the tape stamps them WOULD REFUSE, never REFUSED. Quiet buys: ${T.quiet_buys} of ${T.buys} (the rest happened while the reference moved more than its own uncertainty, and are counted, not judged). Quiet $ volume ${usd(T.usd_volume_quiet)}; median gross premium ${sg(T.median_gross_bps)} bps.`, '');
if (T.worst) md.push(`Largest single flag: ${T.worst.stock} ${T.worst.ts} — $${f(T.worst.usd)} buy at ${sg(T.worst.dev_bps)} bps vs line ${f(T.worst.L_tape)} bps → ${usd(T.worst.beyond_usd)} beyond the line (tx \`${T.worst.tx}\`).`, '');
md.push(`| stock | buys | quiet | lined | flagged | $ beyond line | $ above fair (gross) | median gross bps |`, `|---|---|---|---|---|---|---|---|`);
for (const s of CORE) { const x = (tape as any)[s]; md.push(`| ${TICKER[s]} | ${x.buys} | ${x.quiet_buys} | ${x.lined} | ${x.flagged} | ${usd(x.usd_beyond_line)} | ${usd(x.usd_above_fair)} | ${sg(x.median_gross_bps)} |`); }
md.push('', `| regime | buys | quiet | flagged | $ beyond line | $ above fair |`, `|---|---|---|---|---|---|`);
for (const g of regimes) { const x = (tape.by_regime as any)[g]; md.push(`| ${g} | ${x.buys} | ${x.quiet_buys} | ${x.flagged} | ${usd(x.usd_beyond_line)} | ${usd(x.usd_above_fair)} |`); }

md.push('', `## Headline — the measured premium distribution (quiet buys, gross, bps over the reference at or before the trade's minute)`, '',
  `| stock | regime | N | p50 vs P | p90 vs P | worst vs P | p50 vs P_spot | p90 vs P_spot | on $5,000 at p50 / p90 (vs P) |`, `|---|---|---|---|---|---|---|---|---|`);
for (const s of CORE) for (const g of ['all', ...regimes]) { const h: any = headline[s]![g]; if (!h.vs_P.n) continue; md.push(`| ${TICKER[s]} | ${g} | ${h.vs_P.n} | ${sg(h.vs_P.p50)} | ${sg(h.vs_P.p90)} | ${sg(h.vs_P.max)} | ${sg(h.vs_P_spot.p50)} | ${sg(h.vs_P_spot.p90)} | ${usd(h.vs_P.on5k_p50)} / ${usd(h.vs_P.on5k_p90)} |`); }

md.push('', `## Policy line on routed quotes — the guard re-run on every recorded Jupiter quote (τ = 0)`, '',
  `"A guard at the usual line would have refused Y % of buy quotes." Refusal rate = REFUSE:USUAL ÷ (FILL + REFUSE:USUAL); STALE / NO_REFERENCE minutes are counted, never judged. The usual cost is the frozen median premium of the calibration window, so the line is a median, not a ceiling: how often it refuses depends on the stock and size (table below), not on a tuned target.`, '',
  `| stock | size | minutes | FILL | REFUSE:USUAL | STALE | NO_REF | refusal % | premium p50 / p90 bps | usual (frozen) bps |`, `|---|---|---|---|---|---|---|---|---|---|`);
for (const s of CORE) for (const z of SIZE_BUCKETS) { const p: any = policy[s]![z]; md.push(`| ${TICKER[s]} | $${z.toLocaleString('en-US')} | ${p.minutes} | ${p.fill} | ${p.refuse_usual} | ${p.stale} | ${p.no_reference} | ${f(p.refusal_rate_pct, 1)} | ${sg(p.premium_p50)} / ${sg(p.premium_p90)} | ${sg(p.structural_bps)} |`); }

md.push('', `## Decision outcome — does refusing help?`, '', `For every refused minute (τ = 0), the premium of the same size 5, 15 and 60 minutes later from the recorded quotes. Gain > 0 = waiting paid; the cases where waiting lost are counted. Attribution: the premium change split (log terms) into the pool getting cheaper and the reference rising.`, '',
  `| size | refused / judged minutes | wait | n | gain p25 / p50 / p75 bps | waiting lost | inside the line after | pool closed p50 | reference closed p50 |`, `|---|---|---|---|---|---|---|---|---|`);
for (const z of SIZE_BUCKETS) { const o: any = outcome[z]; for (const k of ['5m', '15m', '60m']) { const w = o.wait[k]; md.push(`| $${z.toLocaleString('en-US')} | ${o.refused_minutes} / ${o.judged_minutes} | ${k} | ${w.n} | ${sg(w.gain_p25)} / ${sg(w.gain_p50)} / ${sg(w.gain_p75)} | ${w.waiting_lost} | ${w.inside_line_after} | ${sg(w.pool_closed_bps_p50)} | ${sg(w.ref_closed_bps_p50)} |`); } }

md.push('', `## Who actually buys (from the trade feed)`, '', `| regime | buys | distinct wallets | size p25 / p50 / p75 / p90 | max | ≥ $5,000 |`, `|---|---|---|---|---|---|`);
for (const g of ['all', ...regimes]) { const p: any = persona[g]; md.push(`| ${g} | ${p.buys} | ${p.distinct_wallets} | ${usd(p.usd_p25)} / ${usd(p.usd_p50)} / ${usd(p.usd_p75)} / ${usd(p.usd_p90)} | ${usd(p.usd_max)} | ${p.over_5k} |`); }
md.push('', `A $5,000 order is the illustrative size on the Guard page; the measured median buy is in the table above.`);

md.push('', `## Lag-aligned premium (rule fixed before the data; frozen in config/params.json)`, '', `CoinGecko's ticker data may trail the chain, so every raw premium is printed beside the same premium against the reference 60 s and 120 s later. The headline rule was decided once at the freeze on the calibration window (headline: **${frozen.headline}**); this is the out-of-sample check.`, '',
  `| regime | quotes n | raw p50 | vs P(t+60 s) | vs P(t+120 s) | prints n | raw p50 | vs P(t+60 s) | vs P(t+120 s) | L at $5,000 p50 / p90 |`, `|---|---|---|---|---|---|---|---|---|---|`);
for (const g of ['all', ...regimes]) { const l: any = lag[g]; md.push(`| ${g} | ${l.quotes.n} | ${sg(l.quotes.raw_p50)} | ${sg(l.quotes.at60_p50)} | ${sg(l.quotes.at120_p50)} | ${l.prints.n} | ${sg(l.prints.raw_p50)} | ${sg(l.prints.at60_p50)} | ${sg(l.prints.at120_p50)} | ${f(l.L_5k.p50)} / ${f(l.L_5k.p90)} |`); }
md.push('', `The line L = u + move + usual cost widens when the reference moves; it is not a fixed number.`);

md.push('', `## Accuracy checks (out-of-sample; leave-one-out stability is the quantity the floor was calibrated to reach)`, '', `(a) leave-one-venue-out stability: share of (snapshot, venue) drops with |P − P₋ᵥ| ≤ u; coverage: share of constituents inside P ± u (descriptive). (b) does P₋ᵥ at t (the reference WITHOUT venue v) predict venue v's price at t + 1 min better than CoinGecko's own aggregate (\`/rwas/markets\`) at t? The target is excluded from our predictor, so P cannot win by autocorrelation. Published whichever wins.`, '',
  `| stock | LOO stable % (n) | coverage % (n) | (b) pairs | ours better % | our error p50 bps | CoinGecko aggregate error p50 bps |`, `|---|---|---|---|---|---|---|`);
for (const s of CORE) { const x: any = accuracy[s]; md.push(`| ${TICKER[s]} | ${f(x.loo_stability_pct, 1)} (${x.loo_n}) | ${f(x.constituent_coverage_pct, 1)} (${x.coverage_n}) | ${x.predict_next_minute.pairs} | ${f(x.predict_next_minute.ours_better_pct, 1)} | ${f(x.predict_next_minute.ours_err_p50_bps)} | ${f(x.predict_next_minute.cg_err_p50_bps)} |`); }
md.push('', `**Ours vs CoinGecko's own aggregate** (\`/rwas/markets\` current_price at the same tick, out-of-sample OK minutes; Δ = P / aggregate − 1, bps):`, '', `| stock | minutes | Δ p10 / p50 / p90 | abs Δ p50 / p90 | P_spot vs aggregate p50 |`, `|---|---|---|---|---|`);
for (const s of CORE) { const v: any = (accuracy[s] as any).vs_coingecko_aggregate; md.push(`| ${TICKER[s]} | ${v.n} | ${sg(v.p10)} / ${sg(v.p50)} / ${sg(v.p90)} | ${f(v.abs_p50)} / ${f(v.abs_p90)} | ${sg(v.spot_p50)} |`); }
md.push('', `(c) **Monday-open test** — distance (bps) of each overnight series at the last closed minute from P_spot one hour after the session opens:`, '');
for (const [lbl, rows] of Object.entries(monday)) { md.push(`- ${lbl}: ${CORE.map((s) => { const r: any = (rows as any)[s]; return r === 'pending' ? `${TICKER[s]} pending` : `${TICKER[s]} P ${sg(r.P)} · P_spot ${sg(r.P_spot)} · perp ${sg(r.perp_median)} · Jupiter $500 ${sg(r.jupiter_500)}`; }).join('; ')}`); }

md.push('', `## Replay hero minute (rule: after the calibration cut, all 4 sizes quoted, NYSE closed, ≥ 3 venues and ≥ 2 classes, a judged FILL/REFUSE minute → the largest $5,000 gap = premium − line at τ = 0, ties earliest)`, '', `| stock | candidate minutes | hero minute | hero gap at $5,000 | median minute | median gap |`, `|---|---|---|---|---|---|`);
for (const s of CORE) { const x: any = replay[s]; md.push(`| ${TICKER[s]} | ${x.candidates} | ${x.hero ? `${x.hero.minute} (${x.hero.verdict})` : '–'} | ${x.hero ? sg(x.hero.gap_bps) : '–'} | ${x.median ? `${x.median.minute} (${x.median.verdict})` : '–'} | ${x.median ? sg(x.median.gap_bps) : '–'} |`); }
md.push('', `## Coverage and precision limits`, '',
  `- Trades: ${counts.rows_all_mints} feed rows in the window; the tape uses the primary xStocks mint's USDC-paired prints (${counts.rows_primary_usdc} rows → ${report.counts.tx_buys} buy / ${report.counts.tx_sells} sell transactions, one per tx_hash). Excluded and counted: ${counts.rows_other_mints} rows of other issuers' mints (a different token is a different instrument), ${counts.rows_primary_not_usdc} primary-mint rows not paired with USDC, ${counts.anomalous} anomalous prints; direction comes from addresses, and the feed's own \`kind\` disagreed on ${counts.kind_disagrees} rows.`,
  `- Judged lines: ${report.counts.lines.n} buys → ${report.counts.lines.quiet} quiet · ${report.counts.lines.moving} in moving minutes · ${report.counts.lines.no_bracket} without a bracketing snapshot · ${report.counts.lines.unlined} quiet but in a size bucket with no calibrated tape line (fewer than 20 quiet prints in calibration).`,
  `- **page_full:** the 5-minute trade poll returns the latest 300 trades; ${report.counts.polls_full} of ${report.counts.trade_polls} polls were full, and ${gaps.length} left a real hole (the page's oldest trade is newer than the previous poll's newest; ${f(report.counts.gap_minutes, 1)} minutes in total). ${report.counts.lines.page_full} judged buys sit next to a hole; counts there are lower bounds.`,
  ...CORE.map((s) => { const x: any = coverage[s]; return `- ${TICKER[s]}: the recorded feed's $ volume of the mint over the ${f(x.recorded_hours, 1)} h recorded in the 24 h to ${x.at} is ${usd(x.tape_24h_volume_usd)} vs CoinGecko's 24 h volume of the mint's Solana tickers ${usd(x.cg_24h_volume_usd)} (ratio ${f(x.ratio, 3)}${x.recorded_hours < 24 ? ', partial day' : ''}; the feed covers the pools its trades endpoint returns, the tickers only the pools CoinGecko lists).`; }),
  `- Precision is bounded by the 5-minute trade poll, 60 s snapshots, CoinGecko's own ticker lag and venue timestamps. The usual-cost line was calibrated on Sat 01:00–05:00 UTC and may not hold on other nights; the per-window median gross premium is printed beside every beyond-the-line figure for that reason.`,
  '', `## Method`, '', `Snapshot at or before the trade's minute (no interpolation). Quiet ⇔ the reference moved ≤ u between the two bracketing snapshots. \`dev_bps = (p_trade / P − 1)·1e4\`. Tape line \`L_tape = u + move + structural_tape_bps\` (executed-print usual cost per size bucket, frozen at ${frozen.params_version}; never the routed-quote line). Dollars are exact: \`premium_usd = usd·p/(1+p)\`, \`beyond_usd = usd·(p − L)/(1+p)\`. Code: \`packages/engine/src/tape.ts\` (tests in \`packages/engine/test/tape.test.ts\`, including the I6 quiet-filter test: a synthetic moving reference yields zero flags).`);
const text = md.join('\n') + '\n';

if (a.includes('--json')) console.log(JSON.stringify(report, null, 1));
else console.log(text);

if (WRITE) {
  fs.writeFileSync(path.join(ROOT, 'docs/TAPE.md'), text);
  fs.writeFileSync(path.join(ROOT, 'docs/tape-report.json'), JSON.stringify(report, null, 1) + '\n');
  const w = db();
  await w.connect();
  await w.query(fs.readFileSync(path.join(ROOT, 'apps/collector/sql/003_tape.sql'), 'utf8'));
  await w.query('begin');
  await w.query('delete from tape_lines where ts >= $1 and ts < $2', [new Date(from).toISOString(), new Date(to).toISOString()]);
  for (let i = 0; i < lines.length; i += 500) {
    const chunk = lines.slice(i, i + 500);
    const vals: unknown[] = [];
    const ph = chunk.map((l, j) => {
      const row = [l.tx_hash, l.stock_id, l.ts, l.regime, l.usd, l.price_usd, l.shares, l.P, l.u_bps, l.move_bps, l.structural_tape_bps, l.L_tape, l.dev_bps, l.dev_spot_bps, l.dev_lag60, l.moved_bps, l.status, l.quiet, l.beyond_usual, l.page_full, l.premium_usd, l.beyond_usd, l.tx_from, l.snapshot_sha256, frozen.params_version];
      vals.push(...row);
      return `(${row.map((_, k) => `$${j * row.length + k + 1}`).join(',')})`;
    });
    await w.query(`insert into tape_lines (tx_hash, stock_id, ts, regime, usd, price_usd, shares, ref_price, u_bps, move_bps, structural_tape_bps, l_tape, dev_bps, dev_spot_bps, dev_lag60, moved_bps, status, quiet, beyond_usual, page_full, premium_usd, beyond_usd, tx_from, snapshot_sha256, params_version) values ${ph.join(',')}
      on conflict (tx_hash, stock_id) do update set status = excluded.status, quiet = excluded.quiet, beyond_usual = excluded.beyond_usual, page_full = excluded.page_full, beyond_usd = excluded.beyond_usd, l_tape = excluded.l_tape, dev_bps = excluded.dev_bps, ref_price = excluded.ref_price`, vals);
  }
  await w.query('insert into tape_reports (generated_at, window_from, window_to, params_version, body) values ($1, $2, $3, $4, $5)', [report.generated_at, W.from, W.to, frozen.params_version, report]);
  await w.query('commit');
  await w.end();
  console.error(`tape_report: wrote docs/TAPE.md, docs/tape-report.json, ${lines.length} tape_lines, 1 tape_reports row`);
}
