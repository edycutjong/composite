import 'server-only';
import { bucketFor, SIZE_BUCKETS } from '@composite/engine';
import { quoteBuy, routeLabels, tauRange, type GuardResult, type JupQuote } from '@composite/guard';
import { stockById } from '../stocks';
import { calibFor, FROZEN, guardMint, history, judge, latestSnapshot, pool, rowToSnapshot, storedQuotes, type StoredSnapshot } from './core';

export interface GuardRequest { stock: string; size_usd: number; tau_bps?: number; cap_bps?: number | null; strict?: boolean; mode?: 'live' | 'replay'; at?: string | null; session?: string | null }

// A live Jupiter quote per (stock, size) is reused for 8 s: the guard's quote-age gate is 30 s, and slider traffic
// must not hammer the keyless lite API.
const quoteCache = new Map<string, { q: JupQuote; fetched_at: string; at: number }>();
export async function liveQuote(mint: string, size: number, fresh = false) {
  const k = `${mint}:${size}`;
  const c = quoteCache.get(k);
  if (!fresh && c && Date.now() - c.at < 8_000) return c;
  const { quote, fetched_at } = await quoteBuy(mint, size);
  const v = { q: quote, fetched_at, at: Date.now() };
  quoteCache.set(k, v);
  if (quoteCache.size > 200) quoteCache.clear();
  return v;
}

export function clampInputs(r: GuardRequest) {
  const size = Math.round(Math.min(25_000, Math.max(10, Number(r.size_usd) || 5000)) * 100) / 100;
  const calib = calibFor(r.stock, size);
  const [lo, hi] = tauRange(calib.structural_bps);
  const tau = r.strict ? lo : Math.min(hi, Math.max(lo, Number(r.tau_bps) || 0));
  const cap = r.cap_bps == null || !Number.isFinite(Number(r.cap_bps)) ? null : Math.max(0, Math.min(1000, Number(r.cap_bps)));
  return { size, tau, cap, calib, tau_range: [lo, hi] as [number, number] };
}

/**
 * The replay hero minute, by the written rule (specs/seed-data.md, not taste): among recorded minutes AFTER the
 * calibration cut, with quotes at all 4 sizes, the US regular session closed, ≥ 3 eligible non-Solana venues and
 * ≥ 2 classes, the minute where the $5,000 buy's gap (premium − L at τ = 0) is largest; ties → earliest. If no
 * minute has gap > 0 it is still the largest-gap minute (it then shows FILL ARMED, honestly). Cached 10 min per stock.
 */
const replayCache = new Map<string, { t: string | null; gap: number | null; at: number }>();
export async function pickReplay(stock: string): Promise<{ t: string | null; gap: number | null }> {
  const c = replayCache.get(stock);
  if (c && Date.now() - c.at < 600_000) return c;
  // fast path: the minute scripts/tape_report.ts picked by the same rule (stored with the report)
  try {
    const rep = (await pool().query("select body->'replay'->$1->'hero' h from tape_reports order by id desc limit 1", [stock])).rows[0]?.h;
    if (rep?.minute) { const v = { t: String(rep.minute), gap: rep.gap_bps ?? null, at: Date.now() }; replayCache.set(stock, v); return v; }
  } catch { /* fall back to the live pick */ }
  const st = stockById(stock)!;
  const r = await pool().query(
    `select s.*, q.in_amount, q.out_amount, q.ts qts from snapshots s
       join jup_quotes q on q.stock_id = s.stock_id and q.ts_minute = s.ts_minute and q.size_usd = 5000 and q.mint = $2 and q.status = 200
      where s.stock_id = $1 and s.ts_minute >= $3 and coalesce(s.regime, '') <> 'regular' and s.n_venues >= 3 and s.n_classes >= 2
        and s.ts_minute in (select ts_minute from jup_quotes where stock_id = $1 and mint = $2 and status = 200 and ts_minute >= $3 group by ts_minute having count(distinct size_usd) = 4)
      order by s.ts_minute`, [stock, st.mint, FROZEN.calibration_window.to]);
  let best: { t: string | null; gap: number | null } = { t: null, gap: null };
  if (r.rows.length) {
    const gm = await guardMint(st.mint, new Date());
    for (const h of r.rows) {
      const s = rowToSnapshot(h);
      const res = judge(s, { mint: st.mint, inAmount: String(h.in_amount), outAmount: String(h.out_amount), fetched_at: new Date(h.qts).toISOString(), routeLabels: [] }, 5000, gm, new Date(h.qts), 0, null);
      // only minutes the guard actually judged (FILL / REFUSE); STALE and NO_REFERENCE minutes are not candidates
      const judgedMin = res.verdict === 'FILL' || res.verdict.startsWith('REFUSE');
      const gap = judgedMin && res.premium_bps != null && res.L_bps != null ? res.premium_bps - res.L_bps : null;
      if (gap != null && (best.gap == null || gap > best.gap)) best = { t: s.ts_minute, gap: Math.round(gap * 100) / 100 };
    }
  }
  replayCache.set(stock, { ...best, at: Date.now() });
  return best;
}

export interface GuardPayload {
  mode: 'live' | 'replay';
  stock: string;
  size_usd: number;
  snapshot: Pick<StoredSnapshot, 'ts' | 'ts_minute' | 'sha256' | 'P' | 'P_spot' | 'u_raw_bps' | 'u_bps' | 'move_bps' | 'ref_age_s' | 'n_venues' | 'n_classes' | 'n_eff' | 'verdict_ref' | 'cg_aggregate' | 'regime' | 'top_issuer_share'> & { age_s: number };
  quote: { fetched_at: string; route: string[]; price_impact_pct: number | null; hops: number };
  result: GuardResult;
  usual: { bps: number | null; src: string };
  tau_range: [number, number];
  others: { size_usd: number; premium_bps: number | null; verdict: string; L_bps: number | null }[];
  last60: { inside: number; judged: number; bucket: number | null; ticks: { t: string; verdict: string; premium_bps: number | null; L_bps: number | null }[] };
  params_version: string;
  decision_id: number | null;
}

export async function runGuard(r: GuardRequest, ctx: { ua_bot: boolean }): Promise<GuardPayload | { error: string; status: number }> {
  const st = stockById(r.stock);
  if (!st) return { error: 'unknown stock', status: 400 };
  const mode = r.mode === 'replay' ? 'replay' : 'live';
  let { size, tau, cap, calib, tau_range } = clampInputs(r);
  let snap: StoredSnapshot | null;
  let res: GuardResult;
  let quoteInfo: GuardPayload['quote'];
  if (mode === 'live') {
    snap = await latestSnapshot(st.id);
    if (!snap) return { error: 'no stored snapshot yet', status: 503 };
    const { q, fetched_at } = await liveQuote(st.mint, size);
    const now = new Date();
    res = judge(snap, { mint: st.mint, inAmount: q.inAmount, outAmount: q.outAmount, fetched_at, routeLabels: routeLabels(q) }, size, await guardMint(st.mint, now), now, tau, cap);
    quoteInfo = { fetched_at, route: routeLabels(q), price_impact_pct: q.priceImpactPct == null ? null : Number(q.priceImpactPct), hops: (q.routePlan ?? []).length };
  } else {
    // Replay snaps the size to the 4 recorded sizes and judges the quote recorded in that minute, as it was then.
    const b = bucketFor(size) ?? 25_000;
    size = (SIZE_BUCKETS as readonly number[]).reduce((best, z) => (Math.abs(Math.log(z / size)) < Math.abs(Math.log(best / size)) ? z : best), b);
    ({ tau, cap, calib, tau_range } = clampInputs({ ...r, size_usd: size }));
    const at = r.at ?? (await pickReplay(st.id)).t;
    snap = at ? await latestSnapshot(st.id, at) : null;
    if (!snap) return { error: 'no recorded minute to replay', status: 404 };
    const q = (await storedQuotes(st.id, snap.ts_minute)).find((x) => x.size_usd === size);
    if (!q) return { error: `no recorded $${size} quote at ${snap.ts_minute}`, status: 404 };
    res = judge(snap, q, size, await guardMint(st.mint, new Date(q.fetched_at)), new Date(q.fetched_at), tau, cap);
    quoteInfo = { fetched_at: q.fetched_at, route: q.routeLabels, price_impact_pct: null, hops: q.routeLabels.length };
  }
  // Actions available on Solana from recorded data: the other recorded sizes this minute, and the last 60 minutes.
  // the recorded-data reads are independent: run them together (the DB is a Pacific away from some regions)
  const [gm, quotesThisMinute, h] = await Promise.all([guardMint(st.mint, new Date(snap.ts)), storedQuotes(st.id, snap.ts_minute), history(st.id, size, snap.ts_minute, 60)]);
  const others = quotesThisMinute.filter((q) => q.size_usd !== size).map((q) => {
    const x = judge(snap!, q, q.size_usd, gm, new Date(q.fetched_at), 0, null);
    return { size_usd: q.size_usd, premium_bps: x.premium_bps, verdict: x.verdict, L_bps: x.L_bps };
  });
  const judged = h.filter((x) => x.verdict === 'FILL' || x.verdict.startsWith('REFUSE'));
  let decision_id: number | null = null;
  try {
    const ins = await pool().query(
      `insert into decisions (session_id, ua_bot, kind, stock_id, size_usd, tau_bps, cap_bps, verdict, premium_bps, l_bps, gap_bps, gap_usd, snapshot_minute, snapshot_sha256, params_version, decision16)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
      [r.session?.slice(0, 64) ?? null, ctx.ua_bot, mode === 'live' ? 'dry-run' : 'replay', st.id, size, tau, cap, res.verdict, res.premium_bps, res.L_bps, res.gap_bps, res.gap_usd, snap.ts_minute, snap.sha256, FROZEN.params_version, res.decision16]);
    decision_id = Number(ins.rows[0].id);
  } catch { /* a logging failure never blocks the verdict */ }
  const { ts, ts_minute, sha256, P, P_spot, u_raw_bps, u_bps, move_bps, ref_age_s, n_venues, n_classes, n_eff, verdict_ref, cg_aggregate, regime, top_issuer_share } = snap;
  return {
    mode, stock: st.id, size_usd: size,
    snapshot: { ts, ts_minute, sha256, P, P_spot, u_raw_bps, u_bps, move_bps, ref_age_s, n_venues, n_classes, n_eff, verdict_ref, cg_aggregate, regime, top_issuer_share, age_s: Math.round((Date.now() - Date.parse(ts)) / 1000) },
    quote: quoteInfo, result: res, usual: { bps: calib.structural_bps, src: calib.structural_src }, tau_range, others,
    last60: { inside: judged.filter((x) => x.verdict === 'FILL').length, judged: judged.length, bucket: bucketFor(size), ticks: h.map(({ t, verdict, premium_bps, L_bps }) => ({ t, verdict, premium_bps, L_bps })) },
    params_version: FROZEN.params_version, decision_id,
  };
}

export const isBot = (ua: string | null) => !ua || /bot|crawl|spider|headless|playwright|puppeteer|curl|wget|python|node-fetch|undici|vercel-screenshot|lighthouse/i.test(ua);
