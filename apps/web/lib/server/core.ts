import 'server-only';
// Server-side core of the app: stored snapshots (Neon), frozen params, mint-account units (cached ≥ 60 s), and the
// guard re-run. The app NEVER calls CoinGecko: the collector on the recording host is the only caller (it holds the
// key); the app reads what it stored. Browser → /api/* only; RPC and DB credentials stay on the server.
import pg from 'pg';
import { assertFrozenMatchesCode, bucketFor, PARAMS, structuralFor, type FrozenParams } from '@composite/engine';
import { evaluate, rpcFromEnv, USDC_MINT, type GuardCalibration, type GuardMint, type GuardResult, type GuardSnapshot } from '@composite/guard';
import paramsJson from '../../../../config/params.json';
import { stockById } from '../stocks';

export const FROZEN = paramsJson as unknown as FrozenParams;
assertFrozenMatchesCode(FROZEN); // the deployed guard judges with exactly the frozen params, or it does not start

const g = globalThis as unknown as { __pool?: pg.Pool };
export function pool(): pg.Pool {
  if (!g.__pool) {
    const cs = process.env.DATABASE_URL;
    if (!cs) throw new Error('DATABASE_URL not set');
    g.__pool = new pg.Pool({ connectionString: cs, max: 3, idleTimeoutMillis: 10_000 });
  }
  return g.__pool;
}

export interface StoredSnapshot extends GuardSnapshot {
  ts_minute: string; P_spot: number | null; u_bps: number | null; usdc_usd: number | null; cg_aggregate: number | null; regime: string | null;
  engine_version: string; mad_w: number | null; top_issuer_share: number | null; counts: Record<string, number>; venues: unknown[]; constituents: unknown[];
}
const num = (x: unknown) => (x == null ? null : Number(x));
export function rowToSnapshot(x: any): StoredSnapshot {
  return {
    stock_id: x.stock_id, ts: new Date(x.ts).toISOString(), ts_minute: new Date(x.ts_minute).toISOString(), sha256: x.sha256, P: num(x.ref_price), P_spot: num(x.ref_price_spot),
    u_raw_bps: num(x.u_raw_bps), u_bps: num(x.u_bps), move_bps: num(x.move_bps), ref_age_s: num(x.ref_age_s), n_venues: x.n_venues, n_classes: x.n_classes,
    n_eff: num(x.n_eff), verdict_ref: x.verdict_ref, identity_only_excluded: x.identity_only_excluded ?? 0, params_version: x.params_version,
    usdc_usd: num(x.usdc_usd), cg_aggregate: num(x.cg_aggregate), regime: x.regime ?? null, engine_version: x.engine_version,
    perp_share: perpShare(x.venues), mad_w: num(x.mad_w), top_issuer_share: num(x.top_issuer_share), counts: x.counts ?? {},
    venues: Array.isArray(x.venues) ? x.venues : [], constituents: Array.isArray(x.constituents) ? x.constituents : [],
  };
}
/** Realised PERP_INDEX weight from the stored venue rows [venue_id, class, price, vol, age_s, n_rows, weight]. */
export function perpShare(venues: unknown): number | null {
  if (!Array.isArray(venues)) return null;
  return venues.reduce((s: number, v: any) => s + (Array.isArray(v) && v[1] === 'PERP_INDEX' ? Number(v[6]) : 0), 0);
}

export async function latestSnapshot(stock: string, at?: string): Promise<StoredSnapshot | null> {
  const r = at
    ? await pool().query('select * from snapshots where stock_id = $1 and ts_minute <= $2 order by ts_minute desc limit 1', [stock, at])
    : await pool().query('select * from snapshots where stock_id = $1 order by ts_minute desc limit 1', [stock]);
  return r.rows[0] ? rowToSnapshot(r.rows[0]) : null;
}

export function calibFor(stock: string, size: number): GuardCalibration {
  const s = structuralFor(FROZEN, stock, size);
  const c = FROZEN.stocks[stock];
  return {
    params_version: FROZEN.params_version, floor_bps: c?.floor_bps ?? PARAMS.floor_bps, floor_ok: c?.floor_ok ?? false,
    structural_bps: s.bps, structural_src: `${s.src}${s.bucket ? ` ($${s.bucket.toLocaleString('en-US')} bucket)` : ''}`,
  };
}

// ---------------------------------------------------------------- mint account units (Token-2022 scaled-UI), cached 60 s
interface MintMeta { decimals: number; mult: string; new_mult: string | null; new_mult_ts: number | null; read_at: number }
const mintCache = new Map<string, MintMeta>();
export async function rpcCall<T = any>(method: string, params: unknown[]): Promise<T> {
  const r = rpcFromEnv();
  const res = await fetch(r.url, { method: 'POST', headers: { 'content-type': 'application/json', ...r.headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000), cache: 'no-store' });
  const j: any = await res.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error).slice(0, 200)}`);
  return j.result as T;
}
export async function guardMint(mint: string, at: Date): Promise<GuardMint> {
  let m = mintCache.get(mint);
  if (!m || Date.now() - m.read_at > 60_000) {
    const r: any = await rpcCall('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    const info = r?.value?.data?.parsed?.info;
    if (!info || typeof info.decimals !== 'number') throw new Error(`mint ${mint}: not a parsed mint account`);
    const st = (info.extensions ?? []).find((e: any) => e.extension === 'scaledUiAmountConfig')?.state ?? {};
    m = { decimals: info.decimals, mult: st.multiplier != null ? String(st.multiplier) : '1', new_mult: st.newMultiplier != null ? String(st.newMultiplier) : null, new_mult_ts: st.newMultiplierEffectiveTimestamp ?? null, read_at: Date.now() };
    mintCache.set(mint, m);
  }
  const mult = m.new_mult != null && m.new_mult_ts != null && at.getTime() / 1000 >= m.new_mult_ts ? m.new_mult : m.mult;
  return { mint, dec: m.decimals, mult };
}

// ---------------------------------------------------------------- per-IP token bucket (slider traffic must not exhaust keyless Jupiter)
const buckets = new Map<string, { tokens: number; at: number }>();
export function allow(ip: string, ratePerSec = 2, burst = 12): boolean {
  const now = Date.now();
  const b = buckets.get(ip) ?? { tokens: burst, at: now };
  b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * ratePerSec);
  b.at = now;
  if (b.tokens < 1) { buckets.set(ip, b); return false; }
  b.tokens -= 1;
  buckets.set(ip, b);
  if (buckets.size > 5000) buckets.clear();
  return true;
}
export const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') ?? '').split(',')[0]!.trim() || 'local';

// ---------------------------------------------------------------- stored quotes of one minute, re-judged
export interface StoredQuote { size_usd: number; mint: string; inAmount: string; outAmount: string; fetched_at: string; routeLabels: string[] }
export async function storedQuotes(stock: string, minute: string): Promise<StoredQuote[]> {
  const st = stockById(stock)!;
  const r = await pool().query('select * from jup_quotes where stock_id = $1 and ts_minute = $2 and status = 200 and mint = $3 order by size_usd', [stock, minute, st.mint]);
  return r.rows.map((q) => ({ size_usd: Number(q.size_usd), mint: q.mint, inAmount: String(q.in_amount), outAmount: String(q.out_amount), fetched_at: new Date(q.ts).toISOString(), routeLabels: ((q.route ?? []) as unknown[][]).map((h) => String(h[0] ?? '?')) }));
}

export function judge(snap: StoredSnapshot, q: Omit<StoredQuote, 'size_usd' | 'mint'> & { mint: string }, size: number, mint: GuardMint, now: Date, tau: number, cap: number | null): GuardResult {
  return evaluate({
    side: 'buy', size_usd: size, now, snapshot: snap,
    quote: { inputMint: USDC_MINT, outputMint: q.mint, inAmount: q.inAmount, outAmount: q.outAmount, routeLabels: q.routeLabels, fetched_at: q.fetched_at },
    mint, usdc_usd: snap.usdc_usd ?? NaN, calib: calibFor(snap.stock_id, size), tau_bps: tau, cap_bps: cap,
  });
}

/** The last `minutes` stored minutes at a recorded size, each judged at τ = 0 as it was then (the "wait" evidence). */
export async function history(stock: string, size: number, until: string, minutes = 60) {
  const st = stockById(stock)!;
  const b = bucketFor(size);
  if (!b) return [];
  const r = await pool().query(
    `select s.*, q.in_amount, q.out_amount, q.ts qts, q.route from snapshots s join jup_quotes q on q.stock_id = s.stock_id and q.ts_minute = s.ts_minute
      where s.stock_id = $1 and q.size_usd = $2 and q.mint = $3 and q.status = 200 and s.ts_minute > $4::timestamptz - make_interval(mins => $5) and s.ts_minute <= $4
      order by s.ts_minute`, [stock, b, st.mint, until, minutes]);
  const gm = await guardMint(st.mint, new Date(until));
  return r.rows.map((h) => {
    const s = rowToSnapshot(h);
    const res = judge(s, { mint: st.mint, inAmount: String(h.in_amount), outAmount: String(h.out_amount), fetched_at: new Date(h.qts).toISOString(), routeLabels: ((h.route ?? []) as unknown[][]).map((x) => String(x[0] ?? '?')) }, b, gm, new Date(h.qts), 0, null);
    return { t: s.ts_minute, verdict: res.verdict, premium_bps: res.premium_bps, L_bps: res.L_bps, size: b };
  });
}

export const SNAPSHOT_MAX_AGE_S = PARAMS.snapshot_max_age_s;
