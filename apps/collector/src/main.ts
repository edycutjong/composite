// Collector v0 — deriver. Turns every raw-capture tick (written by raw-capture.mjs, the only CoinGecko caller)
// into Postgres rows: reference snapshots, Jupiter quotes priced against them, Solana trades, CoinGecko call log.
//
//   tsx apps/collector/src/main.ts --raw <collector-out> [--once] [--since 2026-12-11T20:00]
//
// Env: DATABASE_URL, RPC_URL (+ RPC_TOKEN) for mint metadata. Heartbeat: <collector-out>/deriver-heartbeat.json.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { computeReference, ENGINE_VERSION, finalizeSnapshot, loadFrozen, PARAMS_VERSION, regimeOf, type Reference, type VenueTable } from '@composite/engine';
import { partialPages, readTick, type RawRecord, type RawTick, type MintInfo } from './derive.js';
import { multAt, readMintMeta, type MintMeta } from './mint.js';
import { normaliseTrade } from './trades.js';

const args = process.argv.slice(2);
const arg = (n: string, d?: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const RAW = path.resolve(arg('--raw', './collector-out')!);
const ONCE = args.includes('--once');
const SINCE = arg('--since');
// I8: --rederive re-derives every stored tick in [--from, --to) with the current (frozen) engine + params and UPDATES
// snapshots and quote premiums in place; trades, call logs and key reads are untouched.
const REDERIVE = args.includes('--rederive');
const RFROM = arg('--from'), RTO = arg('--to');
const frozen = loadFrozen();
const PV = frozen?.params_version ?? PARAMS_VERSION;
const venues: VenueTable = JSON.parse(fs.readFileSync(new URL('../../../config/venues.json', import.meta.url), 'utf8'));

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const log = (m: string) => fs.appendFileSync(path.join(RAW, 'deriver.log'), `${new Date().toISOString()} ${m}\n`);

const mintMeta = new Map<string, MintMeta>();
async function ensureMintMeta(mints: string[], maxAgeMs = 3_600_000) {
  for (const m of mints) {
    const cur = mintMeta.get(m);
    if (cur && Date.now() - Date.parse(cur.read_at) < maxAgeMs) continue;
    try { mintMeta.set(m, await readMintMeta(m)); } catch (e) { log(`mint meta ${m} failed: ${(e as Error).message}`); }
  }
}

function* tickFiles(dir: string): Generator<string> {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* tickFiles(p);
    else if (e.name.endsWith('.json.gz')) yield p;
  }
}

const compact = (r: Reference) => r.constituents.map((c) => [c.venue_id, c.venue_class, c.coin_id, c.base, c.target, c.price_usd, c.vol_usd, c.spread_pct, c.age_s, c.status]);
const bps = (a: number | null | undefined, b: number | null | undefined) => (a != null && b != null && b > 0 ? (a / b - 1) * 1e4 : null);
const endpointOf = (url: string) => url.replace(/^https:\/\/[^/]+\/api\/v3/, '').replace(/\?.*$/, '').replace(/\/(tokens|pools)\/[A-Za-z0-9]{32,44}/, '/$1/{address}');

async function processTick(client: pg.PoolClient, rel: string, tick: RawTick, mints: Record<string, MintInfo>) {
  const recs = tick.records;
  const usdc = recs.find((r) => r.kind === 'usdc_usd' && r.status === 200)?.body?.['usd-coin']?.usd ?? null;
  const agg: Record<string, number> = Object.fromEntries((recs.find((r) => r.kind === 'rwa_markets' && r.status === 200)?.body ?? []).map((x: any) => [x.id, x.tokenized_market_data?.current_price]));
  const derivs = recs.filter((r) => r.kind === 'derivatives' && r.status === 200 && Array.isArray(r.body)).flatMap((r) => r.body);
  const stocks = [...new Set(recs.filter((r) => r.kind === 'tickers' && r.status === 200).map((r) => r.stock!))];
  const refs = new Map<string, Reference>();
  for (const id of stocks) {
    const pages = recs.filter((r) => r.kind === 'tickers' && r.stock === id && r.status === 200);
    const now = new Date(Math.max(...pages.map((r) => Date.parse(r.received_at ?? r.fetched_at))));
    const primary = mints[id]?.primary ?? null;
    const mm = primary ? mintMeta.get(primary) : undefined;
    const ref = computeReference({
      stock_id: id, now, tickers: pages.flatMap((r) => r.body?.tickers ?? []), derivatives: derivs,
      solanaMints: (mints[id]?.solana ?? []).map((m) => m.mint), venues,
      mintMeta: mm ? { mint: mm.mint, dec: mm.decimals, mult: String(multAt(mm, now.getTime() / 1000)) } : null,
      ...(frozen?.stocks[id] ? { floorBps: frozen.stocks[id]!.floor_bps } : {}),
    });
    refs.set(id, ref);
    const prevRow = await client.query('select ref_price, ts from snapshots where stock_id=$1 and ts_minute < $2 order by ts_minute desc limit 1', [id, ref.ts_minute]);
    const pr = prevRow.rows[0];
    const fin = finalizeSnapshot(ref, pr ? { P: pr.ref_price == null ? null : Number(pr.ref_price), ts: new Date(pr.ts).toISOString() } : null);
    const move = fin.move_bps;
    let verdict = fin.verdict, reasons = fin.reasons, fillArmed = fin.fill_armed;
    // A partial tick is still recorded (and hashed as computed) but never FILL-armed: STALE 'partial-pages:…'.
    const partial = partialPages(recs, id);
    if (partial) {
      reasons = [...reasons, partial];
      if (verdict === 'OK') verdict = 'STALE';
      fillArmed = false;
    }
    await client.query(
      `insert into snapshots (stock_id, ts, ts_minute, engine_version, params_version, ref_price, ref_price_spot, u_raw_bps, u_bps, mad_w,
         n_venues, n_classes, n_eff, top_issuer_share, ref_age_s, move_bps, verdict_ref, reasons, fill_armed, cg_aggregate, usdc_usd, sha256,
         counts, venues, constituents, raw_file, identity_only_excluded, regime)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28)
       on conflict (stock_id, ts_minute) do ${REDERIVE ? `update set ts=excluded.ts, engine_version=excluded.engine_version, params_version=excluded.params_version,
         ref_price=excluded.ref_price, ref_price_spot=excluded.ref_price_spot, u_raw_bps=excluded.u_raw_bps, u_bps=excluded.u_bps, mad_w=excluded.mad_w,
         n_venues=excluded.n_venues, n_classes=excluded.n_classes, n_eff=excluded.n_eff, top_issuer_share=excluded.top_issuer_share, ref_age_s=excluded.ref_age_s,
         move_bps=excluded.move_bps, verdict_ref=excluded.verdict_ref, reasons=excluded.reasons, fill_armed=excluded.fill_armed, cg_aggregate=excluded.cg_aggregate,
         usdc_usd=excluded.usdc_usd, sha256=excluded.sha256, counts=excluded.counts, venues=excluded.venues, constituents=excluded.constituents,
         raw_file=excluded.raw_file, identity_only_excluded=excluded.identity_only_excluded, regime=excluded.regime
       where snapshots.raw_file = excluded.raw_file` : 'nothing'}`,
      [id, ref.ts, ref.ts_minute, ref.engine_version, PV, ref.P, ref.P_spot, ref.u_raw_bps, ref.u_bps, ref.mad_w,
        ref.n_venues, ref.n_classes, ref.n_eff, ref.top_issuer_share, ref.ref_age_s, move, verdict, reasons, fillArmed,
        agg[id] ?? null, usdc, ref.sha256, JSON.stringify(ref.counts), JSON.stringify(ref.venues.map((v) => [v.venue_id, v.venue_class, v.price, v.vol_usd, v.age_s, v.n_rows, Number(v.weight.toFixed(6))])),
        JSON.stringify(compact(ref)), rel, ref.identity_only_excluded, regimeOf(ref.ts_minute)],
    );
  }
  // Jupiter quotes: eff = usd_in·usdc / ui_out, ui_out = raw·mult/10^dec from the mint account (never assumed).
  for (const q of recs.filter((r) => r.kind === 'jup_quote')) {
    const ref = refs.get(q.stock!);
    const mm = q.mint ? mintMeta.get(q.mint) : undefined;
    const b = q.body ?? {};
    const out = Number(b.outAmount);
    let eff: number | null = null;
    if (mm && out > 0 && q.size_usd && usdc) eff = (q.size_usd * usdc) / ((out * multAt(mm, Date.parse(q.fetched_at) / 1000)) / 10 ** mm.decimals);
    const route = Array.isArray(b.routePlan) ? b.routePlan.map((h: any) => [h.swapInfo?.label, h.swapInfo?.ammKey, h.percent ?? null, h.bps ?? null]) : null;
    await client.query(
      `insert into jup_quotes (stock_id, ts, ts_minute, mint, size_usd, in_amount, out_amount, other_amount_threshold, slippage_bps, price_impact_pct,
         route, eff_usd, premium_bps, premium_spot_bps, premium_agg_bps, status, raw_file)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict (stock_id, ts_minute, size_usd, mint) do ${REDERIVE
         ? 'update set eff_usd=excluded.eff_usd, premium_bps=excluded.premium_bps, premium_spot_bps=excluded.premium_spot_bps, premium_agg_bps=excluded.premium_agg_bps where jup_quotes.raw_file = excluded.raw_file'
         : 'nothing'}`,
      [q.stock, q.fetched_at, tick.tick_start, q.mint, q.size_usd, b.inAmount ?? null, b.outAmount ?? null, b.otherAmountThreshold ?? null,
        b.slippageBps ?? null, b.priceImpactPct ?? null, route ? JSON.stringify(route) : null, eff,
        bps(eff, ref?.P), bps(eff, ref?.P_spot), bps(eff, agg[q.stock!]), q.status ?? 0, rel],
    );
  }
  if (REDERIVE) return refs;
  // Solana trades: direction from addresses (buy ⇔ to_token = the stock mint), price of the stock leg, per share via mult.
  const trades: Record<string, unknown>[] = [];
  for (const t of recs.filter((r) => r.kind === 'token_trades' && r.status === 200)) {
    const mint = t.mint!;
    const mm = mintMeta.get(mint);
    for (const d of t.body?.data ?? []) {
      const a = d.attributes ?? {};
      const n = normaliseTrade(a, mint, mm, usdc);
      trades.push({
        id: d.id, stock_id: t.stock, mint, coin_id: (t as any).coin_id ?? null, pool_address: a.pool_address ?? null, pool_dex: a.pool_dex ?? null,
        ts: a.block_timestamp, tx_hash: a.tx_hash, tx_from: a.tx_from_address ?? null, kind: a.kind ?? null, direction: n.direction,
        kind_agrees: n.kind_agrees, is_anomalous: a.is_anomalous ?? null,
        price_usd: n.price_usd, price_src: n.price_src, price_usd_gt: n.price_usd_gt,
        counter_mint: n.counter_mint, counter_amount: n.counter_amount,
        volume_usd: Number(a.volume_in_usd) || null, stock_amount: n.shares, seen_in_file: rel,
      });
    }
  }
  if (trades.length) {
    await client.query(
      `insert into solana_trades select * from jsonb_to_recordset($1::jsonb) as x(id text, stock_id text, mint text, coin_id text, pool_address text,
         pool_dex text, ts timestamptz, tx_hash text, tx_from text, kind text, direction text, kind_agrees boolean, is_anomalous boolean,
         price_usd numeric, price_src text, price_usd_gt numeric, counter_mint text, counter_amount numeric, volume_usd numeric, stock_amount numeric,
         seen_in_file text) on conflict (id) do nothing`,
      [JSON.stringify(trades)],
    );
  }
  for (const r of recs.filter((x: RawRecord & { source?: string; url?: string; ms?: number }) => (x as any).source === 'coingecko')) {
    const x = r as RawRecord & { url?: string; ms?: number };
    await client.query('insert into cg_calls (ts, endpoint, stock_id, status, ms, raw_file) values ($1,$2,$3,$4,$5,$6)', [x.fetched_at, endpointOf(x.url ?? ''), x.stock ?? null, x.status ?? 0, x.ms ?? null, rel]);
  }
  const key = recs.find((r) => r.kind === 'key' && r.status === 200)?.body;
  if (key) await client.query('insert into key_reads (ts, used, remaining, monthly, raw_file) values ($1,$2,$3,$4,$5) on conflict do nothing', [recs.find((r) => r.kind === 'key')!.fetched_at, key.current_total_monthly_calls, key.current_remaining_monthly_calls, key.monthly_call_credit, rel]);
  await client.query('insert into raw_ticks (file, tick_start, records, non200) values ($1,$2,$3,$4)', [rel, tick.tick_start, recs.length, recs.filter((r) => r.status !== 200).length]);
  return refs;
}

async function pass() {
  const state = JSON.parse(fs.readFileSync(path.join(RAW, 'state.json'), 'utf8'));
  const mints: Record<string, MintInfo> = state.mints ?? {};
  await ensureMintMeta(Object.values(mints).flatMap((m) => m.solana.map((s) => s.mint)));
  const done = REDERIVE ? new Set<string>() : new Set((await pool.query('select file from raw_ticks')).rows.map((r) => r.file));
  const inRange = (rel: string) => {
    if (!REDERIVE) return true;
    const m = /(\d{4}-\d{2}-\d{2})T(\d{2})(\d{2})Z/.exec(path.basename(rel));
    if (!m) return false;
    const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00Z`);
    return (!RFROM || t >= Date.parse(RFROM)) && (!RTO || t < Date.parse(RTO));
  };
  const files = [...tickFiles(path.join(RAW, 'raw'))].map((f) => path.relative(RAW, f)).filter((f) => !done.has(f) && inRange(f));
  let n = 0; const latest: Record<string, any> = {};
  for (const rel of files) {
    const tick = readTick(path.join(RAW, rel));
    if (SINCE && tick.tick_start < SINCE) continue;
    // Skip the tick still being written by the capture loop (it writes atomically via rename, so any file seen is complete).
    const client = await pool.connect();
    try {
      await client.query('begin');
      const refs = await processTick(client, rel, tick, tick.mints ?? mints);
      await client.query('commit');
      for (const [id, r] of refs) latest[id] = { ts: r.ts, P: r.P, u_bps: r.u_bps, verdict: r.verdict, n_eff: r.n_eff, ref_age_s: r.ref_age_s };
      n++;
    } catch (e) {
      await client.query('rollback');
      log(`tick ${rel} failed: ${(e as Error).stack}`);
    } finally { client.release(); }
  }
  const lastSnap = (await pool.query('select stock_id, max(ts) ts from snapshots group by stock_id')).rows;
  const hb = { ts: new Date().toISOString(), processed: n, pending_before: files.length, snapshot_age_s: Object.fromEntries(lastSnap.map((r) => [r.stock_id, Math.round((Date.now() - new Date(r.ts).getTime()) / 1000)])), latest, mint_meta: [...mintMeta.values()].map((m) => ({ mint: m.mint, dec: m.decimals, mult: m.mult, new_mult: m.new_mult, eff_ts: m.new_mult_effective_ts })) };
  if (!REDERIVE) fs.writeFileSync(path.join(RAW, 'deriver-heartbeat.json'), JSON.stringify(hb, null, 1));
  if (n) log(`processed ${n} ticks; snapshot ages ${JSON.stringify(hb.snapshot_age_s)}`);
}

for (const m of ['001_init.sql', '002_engine_v1.sql']) await pool.query(fs.readFileSync(new URL(`../sql/${m}`, import.meta.url), 'utf8'));
if (frozen) await pool.query(
  'insert into params_log (params_version, engine_version, frozen_at, window_from, window_to, body) values ($1,$2,$3,$4,$5,$6) on conflict (params_version) do nothing',
  [frozen.params_version, frozen.engine_version, frozen.frozen_at, frozen.calibration_window.from, frozen.calibration_window.to, JSON.stringify(frozen)]);
if (frozen && frozen.engine_version !== ENGINE_VERSION) throw new Error(`engine ${ENGINE_VERSION} ≠ frozen ${frozen.engine_version}: re-freeze or revert (I8)`);
log(`deriver start pid=${process.pid} raw=${RAW} engine=${ENGINE_VERSION} params=${PV}${REDERIVE ? ` REDERIVE ${RFROM ?? '…'} → ${RTO ?? '…'}` : ''}`);
if (REDERIVE) { await pass(); await pool.end(); process.exit(0); }
for (;;) {
  try { await pass(); } catch (e) { log(`pass error: ${(e as Error).stack}`); }
  if (ONCE) break;
  await new Promise((r) => setTimeout(r, 15_000));
}
await pool.end();
