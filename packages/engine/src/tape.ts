// Overpay tape (architecture I6, spec §Success Metrics) — pure maths shared by scripts/tape_report.ts and its tests.
// One executed Solana buy (one tx, volume-weighted stock-leg price) is judged against the snapshot AT OR BEFORE its
// minute (no interpolation). It is in a quiet window when the reference moved ≤ u between the two bracketing snapshots.
//   dev_bps       = (p_trade / P_before − 1)·1e4            (gross premium over the composite fair price)
//   L_tape        = u + move_bps + structural_tape_bps        (τ = 0; executed-print line, never the routed-quote line)
//   beyond_usual  ⇔ quiet ∧ dev_bps > L_tape
// Dollars are exact, not bps × size: the buyer paid `usd`; the shares are worth usd/(1+p) at the reference, so
//   premium_usd = usd·p/(1+p)  and  beyond_usd = usd·(p − L)/(1+p)   (p, L as fractions).

export interface TapeSnap { P: number | null; P_spot: number | null; u_bps: number | null; move_bps: number | null; verdict: string }
export interface TapeTrade { usd: number; price_usd: number }

export type TapeStatus = 'no-bracket' | 'moving' | 'unlined' | 'inside' | 'beyond';

export interface TapeJudgement {
  status: TapeStatus;
  dev_bps: number | null;
  dev_spot_bps: number | null;
  moved_bps: number | null;
  quiet: boolean;
  L_tape: number | null;
  beyond_usual: boolean;
  premium_usd: number | null;
  beyond_usd: number | null;
}

/** Dollars a buyer paid above `bps` over the reference on a `usd` order (exact; negative when below). */
export const usdAbove = (usd: number, bps: number): number => (usd * (bps / 1e4)) / (1 + bps / 1e4);

export function judgeTapeTrade(t: TapeTrade, before: TapeSnap | null | undefined, after: TapeSnap | null | undefined, structural_tape_bps: number | null): TapeJudgement {
  const none: TapeJudgement = { status: 'no-bracket', dev_bps: null, dev_spot_bps: null, moved_bps: null, quiet: false, L_tape: null, beyond_usual: false, premium_usd: null, beyond_usd: null };
  if (!before || before.P == null || !(before.P > 0) || !after || after.P == null || before.u_bps == null || !(t.price_usd > 0) || !(t.usd > 0)) return none;
  const dev = (t.price_usd / before.P - 1) * 1e4;
  const devSpot = before.P_spot != null && before.P_spot > 0 ? (t.price_usd / before.P_spot - 1) * 1e4 : null;
  const moved = (Math.abs(after.P - before.P) / before.P) * 1e4;
  const quiet = before.verdict !== 'NO_REFERENCE' && moved <= before.u_bps;
  const base = { dev_bps: dev, dev_spot_bps: devSpot, moved_bps: moved, quiet, premium_usd: usdAbove(t.usd, dev) };
  if (!quiet) return { ...base, status: 'moving', L_tape: null, beyond_usual: false, beyond_usd: null };
  if (structural_tape_bps == null || before.move_bps == null) return { ...base, status: 'unlined', L_tape: null, beyond_usual: false, beyond_usd: null };
  const L = before.u_bps + before.move_bps + structural_tape_bps;
  const beyond = dev > L;
  return { ...base, status: beyond ? 'beyond' : 'inside', L_tape: L, beyond_usual: beyond, beyond_usd: beyond ? (t.usd * ((dev - L) / 1e4)) / (1 + dev / 1e4) : 0 };
}

// ---------------------------------------------------------------- distributions

export function quantiles(xs: number[], qs: number[] = [0.25, 0.5, 0.9]): (number | null)[] {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return qs.map((q) => {
    if (!s.length) return null;
    const i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
  });
}

// ---------------------------------------------------------------- decision outcome (does refusing help?)

export interface QuotePoint { t: number; premium_bps: number; eff: number; P: number }

export interface WaitOutcome { k_min: number; gain_bps: number; pool_bps: number; ref_bps: number }

/**
 * For a refused minute t, what waiting k minutes would have done at the same size: gain = premium_t − premium_{t+k}
 * (positive = waiting paid). Gap-closure attribution splits the premium change into the pool's move (ln eff) and the
 * reference's move (−ln P): pool_bps + ref_bps = premium change in log terms, so it says which side closed the gap.
 */
export function waitOutcome(at: QuotePoint, later: QuotePoint | undefined, k_min: number): WaitOutcome | null {
  if (!later) return null;
  return {
    k_min, gain_bps: at.premium_bps - later.premium_bps,
    pool_bps: -Math.log(later.eff / at.eff) * 1e4, // pool got cheaper → positive (it closed the gap)
    ref_bps: Math.log(later.P / at.P) * 1e4, // reference rose to meet the pool → positive
  };
}

// ---------------------------------------------------------------- page_full coverage (5-minute trade poll)

export interface TradePoll { mint: string; fetched_at: string; n_rows: number; oldest_ts: string | null; newest_ts: string | null }
export interface CoverageGap { mint: string; from: string; to: string; poll_at: string }

/**
 * A poll returns the latest `pageSize` trades. A FULL page whose oldest trade is newer than the previous poll's newest
 * trade left a hole between the two: trades in it were never seen. Each hole is returned so every figure can say its
 * counts are a lower bound there (the `page_full` flag).
 */
export function coverageGaps(polls: TradePoll[], pageSize = 300): CoverageGap[] {
  const out: CoverageGap[] = [];
  const last = new Map<string, string>();
  for (const p of [...polls].sort((a, b) => a.fetched_at.localeCompare(b.fetched_at))) {
    const prev = last.get(p.mint);
    if (p.n_rows >= pageSize && prev && p.oldest_ts && p.oldest_ts > prev) out.push({ mint: p.mint, from: prev, to: p.oldest_ts, poll_at: p.fetched_at });
    if (p.newest_ts && (!prev || p.newest_ts > prev)) last.set(p.mint, p.newest_ts);
  }
  return out;
}

export const inGap = (gaps: CoverageGap[], mint: string, ts: string, slackMs = 5 * 60_000): boolean =>
  gaps.some((g) => g.mint === mint && Date.parse(ts) >= Date.parse(g.from) - slackMs && Date.parse(ts) <= Date.parse(g.to) + slackMs);
