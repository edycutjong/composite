// The guard (architecture §Guard maths, steps 4–6): Jupiter buy quote → effective price → premium over the reference
// → verdict against the line L = u + move_bps + structural_bps + τ. Pure: no network, no clock (the caller passes now).
// Sell side is out of scope (needs its own calibrated offset): no sell verdict ships.
import { fx, PARAMS, sha256Hex, type Params } from '@composite/engine';
import { USDC_MINT } from './solana.js';

/** A quote older than this when judged is STALE (guard policy, not a calibrated parameter: replays judge at fetch time). */
export const QUOTE_MAX_AGE_S = 30;
/** Weights are stored at 6 dp per venue (≤ 60 perp venues): the realised perp share may read up to ~3e-5 over the cap. */
const PERP_SHARE_EPS = 1e-4;

export type GuardVerdict = 'FILL' | 'REFUSE:USUAL' | 'REFUSE:POLICY' | 'NO_REFERENCE' | 'STALE';

export interface GuardSnapshot {
  stock_id: string;
  ts: string;
  sha256: string;
  P: number | null;
  u_raw_bps: number | null;
  move_bps: number | null;
  ref_age_s: number | null;
  n_venues: number;
  n_classes: number;
  n_eff: number | null;
  verdict_ref: string;
  /** Rows the identity gate excluded although the venue table said non-Solana (blocks FILL until the table is fixed). */
  identity_only_excluded?: number;
  /** params_version the deriver stamped on this snapshot; must equal the calibration the guard judges with. */
  params_version?: string;
  /** Realised weight of PERP_INDEX venues in P (from the stored venue weights); must not exceed perp_class_cap. */
  perp_share: number | null;
}

export interface GuardQuote {
  /** The quote must be for THIS order: USDC in, the judged mint out, size_usd in. */
  inputMint: string;
  outputMint: string;
  inAmount: string; // USDC raw (6 dp)
  outAmount: string; // stock raw (mint decimals)
  priceImpactPct?: string | number | null;
  routeLabels: string[];
  fetched_at: string;
}

export interface GuardMint {
  mint: string;
  dec: number;
  /** Scaled-UI multiplier in force (Token-2022), from the mint ACCOUNT. '1' when none. */
  mult: string;
}

export interface GuardCalibration {
  params_version: string;
  floor_bps: number;
  floor_ok: boolean;
  structural_bps: number | null;
  structural_src: string;
}

export interface GuardInput {
  side: 'buy';
  size_usd: number;
  now: Date;
  snapshot: GuardSnapshot;
  quote: GuardQuote;
  mint: GuardMint;
  usdc_usd: number;
  calib: GuardCalibration;
  /** Tolerance τ in bps: [−max(structural, 0), +100]; negative = stricter than usual. */
  tau_bps?: number;
  /** Optional absolute cap on the premium (user policy), bps. */
  cap_bps?: number | null;
  params?: Params;
}

export interface GuardResult {
  verdict: GuardVerdict;
  reasons: string[];
  stock_id: string;
  size_usd: number;
  usd_in: number | null;
  ui_out: number | null;
  eff: number | null;
  P: number | null;
  premium_bps: number | null;
  u_bps: number | null;
  move_bps: number | null;
  structural_bps: number | null;
  structural_src: string;
  tau_bps: number;
  cap_bps: number | null;
  L0_bps: number | null;
  L_bps: number | null;
  gap_bps: number | null;
  /** Dollar cost of the gap beyond the line on the user's size (positive = paid beyond the line). */
  gap_usd: number | null;
  /** Dollar cost of the whole premium over the reference on the user's size. */
  premium_usd: number | null;
  /** τ that would make this quote pass the usual line (null when > +100 or not computable). */
  tau_to_pass: number | null;
  better_than_usual: boolean;
  /** Only on FILL: the slippage that makes Jupiter's min-out encode the line (floor(min(L, cap) − premium)). */
  slippage_bps: number | null;
  min_out: string | null;
  /** On FILL: the premium at the worst price min-out allows (always ≤ the line). */
  worst_premium_bps: number | null;
  snapshot_sha256: string;
  snapshot_age_s: number;
  decision16: string | null;
  /** The exact strings decision16 hashes — stored with a receipt so /verify recomputes it bit-for-bit. */
  decision_canon: DecisionCanon | null;
  memo: string | null;
}

const r2 = (x: number | null) => (x == null ? null : Math.round(x * 100) / 100);

export function tauRange(structural_bps: number | null): [number, number] {
  return [-Math.max(structural_bps ?? 0, 0), 100];
}

export type DecisionCanon = Record<'params_version' | 'side' | 'size_usd' | 'u' | 'move_bps' | 'structural_bps' | 'tau' | 'cap' | 'L' | 'eff' | 'premium_bps' | 'min_out', string | null>;

/** The canonical decision inputs (step 6): fixed-decimal strings, in this key order. Stored with every receipt. */
export function decisionCanon(d: {
  params_version: string; side: string; size_usd: number; u: number; move_bps: number; structural_bps: number; tau: number;
  cap: number | null; L: number; eff: number; premium_bps: number; min_out: string | null;
}): DecisionCanon {
  return {
    params_version: d.params_version, side: d.side, size_usd: fx(d.size_usd, 2), u: fx(d.u, 2), move_bps: fx(d.move_bps, 2),
    structural_bps: fx(d.structural_bps, 2), tau: fx(d.tau, 2), cap: fx(d.cap, 2), L: fx(d.L, 2), eff: fx(d.eff, 6),
    premium_bps: fx(d.premium_bps, 2), min_out: d.min_out,
  };
}

/** decision16 = first 16 hex of sha256 over the canonical JSON of the decision inputs. */
export const decision16FromCanon = (c: DecisionCanon): string => sha256Hex(JSON.stringify(c)).slice(0, 16);
export const decision16 = (d: Parameters<typeof decisionCanon>[0]): string => decision16FromCanon(decisionCanon(d));

/** Memo text: composite:v1|<side>|<mint>|<snapshot_sha256>|<verdict>|<decision16> (≈ 150 B). */
export function memoText(side: string, mint: string, snapshotSha: string, verdict: GuardVerdict, d16: string): string {
  return `composite:v1|${side}|${mint}|${snapshotSha}|${verdict}|${d16}`;
}

export function parseMemo(m: string): { side: string; mint: string; snapshot_sha256: string; verdict: string; decision16: string } | null {
  const parts = m.trim().split('|');
  if (parts.length !== 6 || parts[0] !== 'composite:v1') return null;
  const [, side, mint, snapshot_sha256, verdict, d16] = parts as [string, string, string, string, string, string];
  if (!/^[0-9a-f]{64}$/.test(snapshot_sha256) || !/^[0-9a-f]{16}$/.test(d16)) return null;
  return { side, mint, snapshot_sha256, verdict, decision16: d16 };
}

export function evaluate(inp: GuardInput): GuardResult {
  const p = inp.params ?? PARAMS;
  const s = inp.snapshot;
  const tau = inp.tau_bps ?? 0;
  const cap = inp.cap_bps ?? null;
  const reasons: string[] = [];
  const structural = inp.calib.structural_bps;
  const [tmin, tmax] = tauRange(structural);
  // (uncalibrated size → no range to check; the verdict is NO_REFERENCE 'uncalibrated-size' below)
  if (structural != null && Number.isFinite(structural) && !(tau >= tmin - 1e-9 && tau <= tmax + 1e-9)) throw new RangeError(`tolerance ${tau} bps outside [${tmin}, ${tmax}]`);
  if (inp.side !== 'buy') throw new Error('sell side is out of scope (no calibrated sell offset)');

  // Step 4 — effective price from the quote, units from the mint account (never assumed).
  const dec = inp.mint.dec;
  const mult = Number(inp.mint.mult);
  const inRaw = Number(inp.quote.inAmount), outRaw = Number(inp.quote.outAmount);
  const mintOk = Number.isInteger(dec) && mult > 0 && Number.isFinite(mult);
  const usd_in = inRaw > 0 && inp.usdc_usd > 0 ? (inRaw / 1e6) * inp.usdc_usd : null;
  const ui_out = mintOk && outRaw > 0 ? (outRaw * mult) / 10 ** dec : null;
  const eff = usd_in != null && ui_out != null ? usd_in / ui_out : null;
  const P = s.P;
  const premium = eff != null && P != null && P > 0 ? (eff / P - 1) * 1e4 : null;

  const u = s.u_raw_bps == null ? null : Math.max(s.u_raw_bps, inp.calib.floor_bps);
  const move = s.move_bps;
  const L0 = u != null && move != null && structural != null ? u + move + structural : null;
  const L = L0 == null ? null : L0 + tau;

  // I3 — every precondition of FILL is re-checked here, not trusted from the stored row.
  const age_s = (inp.now.getTime() - Date.parse(s.ts)) / 1000;
  let gate: 'NO_REFERENCE' | 'STALE' | null = null;
  const noRef = (r: string) => { reasons.push(r); gate ??= 'NO_REFERENCE'; };
  const stale = (r: string) => { reasons.push(r); if (gate !== 'NO_REFERENCE') gate = 'STALE'; };
  if (!mintOk) noRef('mint-mismatch');
  // The quote is bound to the order it claims to judge: USDC in, this mint out, exactly size_usd in.
  if (inp.quote.inputMint !== USDC_MINT || inp.quote.outputMint !== inp.mint.mint) noRef('quote-mismatch');
  if (!(inRaw === Math.round(inp.size_usd * 1e6))) noRef('size-mismatch');
  if (s.perp_share == null || s.perp_share > p.perp_class_cap + PERP_SHARE_EPS) noRef('perp-cap');
  if (s.params_version != null && s.params_version !== inp.calib.params_version) noRef('params-mismatch');
  if (P == null || s.n_venues < p.min_venues || s.n_classes < p.min_classes) noRef('thin');
  else if ((s.n_eff ?? 0) < p.fill_min_n_eff) noRef('thin-n-eff');
  if (s.u_raw_bps == null || s.u_raw_bps > p.cap_bps) noRef('venues-disagree');
  if ((s.identity_only_excluded ?? 0) > 0) noRef('venue-table-mismatch');
  if (!inp.calib.floor_ok) noRef('unstable-estimate');
  if (structural == null) noRef('uncalibrated-size');
  if (s.verdict_ref === 'NO_REFERENCE') noRef('reference-verdict');
  if (!(age_s <= p.snapshot_max_age_s) || age_s < -5) stale('snapshot-age');
  if (s.ref_age_s == null || s.ref_age_s > p.ref_age_max_s) stale('ref-age');
  if (move == null) stale('move-unknown');
  else if (move > p.cap_bps) stale('reference-moving');
  if (s.verdict_ref === 'STALE' && !reasons.some((r) => ['ref-age', 'move-unknown', 'reference-moving', 'snapshot-age'].includes(r))) stale('reference-verdict');
  const qAge = (inp.now.getTime() - Date.parse(inp.quote.fetched_at)) / 1000;
  if (!(qAge <= QUOTE_MAX_AGE_S) || qAge < -5) stale('quote-age');
  if (premium == null) noRef('no-quote');
  // Fail closed on any non-number: the ladder below would read `premium > NaN` as false and arm FILL.
  else if (!gate && !(Number.isFinite(premium) && Number.isFinite(L) && Number.isFinite(L0))) noRef('non-finite');

  let verdict: GuardVerdict;
  if (gate) verdict = gate;
  else if (premium! > L! && premium! > L0!) { verdict = 'REFUSE:USUAL'; reasons.push('beyond-usual-line'); }
  else if (premium! > L!) { verdict = 'REFUSE:POLICY'; reasons.push(`strict-tolerance ${tau}`); }
  else if (cap != null && premium! > cap) { verdict = 'REFUSE:POLICY'; reasons.push(`cap ${cap}`); }
  else verdict = 'FILL';

  const gap = premium != null && L != null ? premium - L : null;
  let worst_premium_bps: number | null = null;
  let slippage_bps: number | null = null;
  let min_out: string | null = null;
  if (verdict === 'FILL') {
    const line = cap != null ? Math.min(L!, cap) : L!;
    // Largest integer s whose worst fill stays inside the line: the worst price is eff/(1 − s/1e4), so
    // (1 + premium/1e4)/(1 − s/1e4) ≤ 1 + line/1e4  ⇔  s ≤ 1e4·(1 − (1 + premium/1e4)/(1 + line/1e4)).
    // s = 0 (headroom < 1 bp) is a FILL whose min-out is the quoted amount itself: Jupiter accepts slippageBps 0 (P1a).
    slippage_bps = Math.max(0, Math.floor(1e4 * (1 - (1 + premium! / 1e4) / (1 + line / 1e4)) + 1e-9));
    // Same arithmetic as Jupiter's on-chain check: out ≥ quoted_out · (10000 − slippage_bps) / 10000.
    min_out = ((BigInt(inp.quote.outAmount) * BigInt(10_000 - slippage_bps)) / 10_000n).toString();
    // The spec's /verify assertion, checked here too: the worst price the chain can fill is inside the line.
    const worstEff = usd_in! / ((Number(min_out) * mult) / 10 ** dec);
    worst_premium_bps = (worstEff / P! - 1) * 1e4;
    if (worst_premium_bps > line + 1e-6) throw new Error(`min-out would allow ${worst_premium_bps} bps > line ${line}`);
  }
  const pv = inp.calib.params_version;
  const canon = verdict === 'FILL' || verdict.startsWith('REFUSE')
    ? decisionCanon({ params_version: pv, side: 'buy', size_usd: inp.size_usd, u: u!, move_bps: move!, structural_bps: structural!, tau, cap, L: L!, eff: eff!, premium_bps: premium!, min_out })
    : null;
  const d16 = canon ? decision16FromCanon(canon) : null;
  return {
    verdict, reasons, stock_id: s.stock_id, size_usd: inp.size_usd, usd_in, ui_out, eff, P,
    premium_bps: r2(premium), u_bps: r2(u), move_bps: r2(move), structural_bps: structural, structural_src: inp.calib.structural_src,
    tau_bps: tau, cap_bps: cap, L0_bps: r2(L0), L_bps: r2(L), gap_bps: r2(gap),
    // Exact dollars, not bps × size: the shares bought are worth usd_in/(1+p) at the reference and usd_in·(1+L)/(1+p) at
    // the line, so the overpay is usd_in·p/(1+p) and the part beyond the line usd_in·(p−L)/(1+p) (bps × size overstates
    // both by the factor 1+p: ≈ $3.8 on MSTR $25k at 124 bps).
    gap_usd: gap != null && usd_in != null ? Math.round(((gap / 1e4) * usd_in) / (1 + premium! / 1e4) * 100) / 100 : null,
    premium_usd: premium != null && usd_in != null ? Math.round(((premium / 1e4) * usd_in) / (1 + premium / 1e4) * 100) / 100 : null,
    tau_to_pass: premium != null && L0 != null && premium - L0 <= 100 ? r2(Math.max(tmin, premium - L0)) : null,
    better_than_usual: verdict === 'FILL' && premium != null && structural != null && u != null && premium < structural - u,
    slippage_bps, min_out, worst_premium_bps: r2(worst_premium_bps), snapshot_sha256: s.sha256, snapshot_age_s: Math.round(age_s),
    decision16: d16, decision_canon: canon, memo: d16 ? memoText('buy', inp.mint.mint, s.sha256, verdict, d16) : null,
  };
}

/**
 * Sign-time re-quote (spec: "the guard re-quotes at sign time and refuses on drift"; params.requote_drift_bps). The user
 * confirmed `shown`; `fresh` is the whole guard re-run on a new quote just before signing. Signing goes ahead only if
 * both are FILLs of the same order and the premium moved at most requote_drift_bps (either direction: the user signs
 * the numbers they saw, not better or worse ones).
 */
export function signTimeCheck(
  shown: Pick<GuardResult, 'verdict' | 'premium_bps' | 'stock_id' | 'size_usd'>,
  fresh: Pick<GuardResult, 'verdict' | 'premium_bps' | 'stock_id' | 'size_usd'>,
  p: Params = PARAMS,
): { ok: boolean; reason: string; drift_bps: number | null } {
  if (fresh.stock_id !== shown.stock_id || fresh.size_usd !== shown.size_usd) return { ok: false, reason: 'different order', drift_bps: null };
  if (shown.verdict !== 'FILL') return { ok: false, reason: `the confirmed verdict was ${shown.verdict}`, drift_bps: null };
  if (fresh.verdict !== 'FILL') return { ok: false, reason: `re-quote is ${fresh.verdict}`, drift_bps: null };
  const d = shown.premium_bps != null && fresh.premium_bps != null ? Math.abs(fresh.premium_bps - shown.premium_bps) : null;
  if (d == null || !(d <= p.requote_drift_bps)) return { ok: false, reason: `requote-drift ${d?.toFixed(2) ?? '?'} bps > ${p.requote_drift_bps}`, drift_bps: d };
  return { ok: true, reason: `re-quote drift ${d.toFixed(2)} bps ≤ ${p.requote_drift_bps}`, drift_bps: d };
}

/** "Actions available on Solana": the premium at the other recorded sizes and how often the last hour sat inside the line. */
export function alternatives(rows: { size_usd: number; premium_bps: number | null; L_bps: number | null }[]): { size_usd: number; premium_bps: number | null; inside: boolean | null }[] {
  return [...rows].sort((a, b) => a.size_usd - b.size_usd).map((r) => ({ size_usd: r.size_usd, premium_bps: r2(r.premium_bps), inside: r.premium_bps != null && r.L_bps != null ? r.premium_bps <= r.L_bps : null }));
}

