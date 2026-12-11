// Calibration maths for the one-time freeze (architecture §Guard maths, I8). Pure functions: the freeze script
// (scripts/calibrate.ts) feeds them the calibration window re-derived from raw pages by the frozen engine.
import { PARAMS, type Params } from './params.js';
import { referenceFromVenues } from './reference.js';
import { median, quantile } from './stats.js';
import type { VenuePrice } from './types.js';

export const SIZE_BUCKETS = [50, 500, 5000, 25000] as const;
export type SizeBucket = (typeof SIZE_BUCKETS)[number];
/** Sizes between buckets use the next larger bucket; above the largest → null (no calibrated line). */
export function bucketFor(sizeUsd: number): SizeBucket | null {
  for (const b of SIZE_BUCKETS) if (sizeUsd <= b) return b;
  return null;
}

const up = (x: number, step: number) => Math.ceil(x / step - 1e-9) * step;

// ---------------------------------------------------------------- floor_bps (leave-one-venue-out stability)

export interface LooSnapshot {
  P: number | null;
  u_raw_bps: number | null;
  venues: Omit<VenuePrice, 'weight'>[];
}

/** |P − P_{−v}| / P in bps for every venue v of one snapshot (re-weighed with the same caps after dropping v). */
export function looDeviations(s: LooSnapshot, p: Params = PARAMS): number[] {
  if (s.P == null || s.venues.length < 2) return [];
  const out: number[] = [];
  for (let i = 0; i < s.venues.length; i++) {
    const rest = s.venues.filter((_, j) => j !== i);
    const Pm = referenceFromVenues(rest, p);
    if (Pm != null) out.push((Math.abs(s.P - Pm) / s.P) * 1e4);
  }
  return out;
}

export interface FloorResult {
  floor_bps: number;
  /** Share of recomputes with |P − P_{−v}| ≤ max(u_raw, floor) at the chosen floor. */
  coverage: number;
  /** Coverage if the floor were the 25 bps maximum (for stocks that fail). */
  coverage_at_max: number;
  n_snapshots: number;
  n_recomputes: number;
  can_arm: boolean;
}

/**
 * The smallest floor (0.5 bps grid) at which |P − P_{−v}| ≤ u = max(u_raw, floor) for ≥ `target` of all
 * leave-one-venue-out recomputes on the window. A recompute already inside u_raw needs floor 0; otherwise it needs
 * floor ≥ its deviation, so the answer is the target-quantile of the per-recompute requirement. Above `max_bps`
 * (25) the stock cannot arm FILL (its figures are still published with the measured coverage).
 */
export function floorFromStability(snaps: LooSnapshot[], p: Params = PARAMS, target = 0.9, max_bps = 25): FloorResult {
  const need: number[] = [];
  let n_snapshots = 0;
  for (const s of snaps) {
    const ds = looDeviations(s, p);
    if (!ds.length || s.u_raw_bps == null) continue;
    n_snapshots++;
    for (const d of ds) need.push(d <= s.u_raw_bps ? 0 : d);
  }
  if (!need.length) return { floor_bps: max_bps, coverage: 0, coverage_at_max: 0, n_snapshots, n_recomputes: 0, can_arm: false };
  const q = quantile(need, target)!;
  const floor_bps = Math.max(0.5, up(q, 0.5));
  const cov = (f: number) => need.filter((x) => x <= f + 1e-9).length / need.length;
  return { floor_bps: Math.min(floor_bps, max_bps), coverage: cov(Math.min(floor_bps, max_bps)), coverage_at_max: cov(max_bps), n_snapshots, n_recomputes: need.length, can_arm: floor_bps <= max_bps };
}

// ---------------------------------------------------------------- quiet rule (I6, shared by quotes and the tape)

/** A minute is quiet when the reference exists and moved ≤ u (bps) since the previous snapshot. */
export function isQuiet(s: { P: number | null; u_bps: number | null; move_bps: number | null; verdict: string }): boolean {
  return s.P != null && s.u_bps != null && s.move_bps != null && s.verdict !== 'NO_REFERENCE' && s.move_bps <= s.u_bps;
}

// ---------------------------------------------------------------- structural_bps (Jupiter route premium)

export interface QuoteObs {
  stock_id: string;
  size_usd: number;
  ts_minute: string;
  premium_bps: number | null;
  quiet: boolean;
}

export interface StructuralCell {
  structural_bps: number | null;
  n_quiet: number;
  n_total: number;
  p10: number | null;
  p90: number | null;
  thin: boolean;
}

/** Median buy premium per stock × size bucket over quiet minutes; a cell with < `minQuiet` quiet minutes is thin. */
export function structuralFromQuotes(obs: QuoteObs[], minQuiet = 60): Record<string, Record<string, StructuralCell>> {
  const out: Record<string, Record<string, StructuralCell>> = {};
  const groups = new Map<string, QuoteObs[]>();
  for (const o of obs) {
    if (o.premium_bps == null || !Number.isFinite(o.premium_bps)) continue;
    const k = `${o.stock_id}\u0000${o.size_usd}`;
    groups.set(k, [...(groups.get(k) ?? []), o]);
  }
  for (const [k, os] of groups) {
    const [stock, size] = k.split('\u0000') as [string, string];
    const quiet = os.filter((o) => o.quiet).map((o) => o.premium_bps!);
    (out[stock] ??= {})[size] = {
      structural_bps: quiet.length ? round2(median(quiet)!) : null,
      n_quiet: quiet.length,
      n_total: os.length,
      p10: quiet.length ? round2(quantile(quiet, 0.1)!) : null,
      p90: quiet.length ? round2(quantile(quiet, 0.9)!) : null,
      thin: quiet.length < minQuiet,
    };
  }
  return out;
}

// ---------------------------------------------------------------- structural_tape_bps (executed pool prints)

export interface TradePrint {
  tx_hash: string;
  stock_id: string;
  ts: string;
  direction: string;
  price_usd: number | null;
  shares: number | null;
  is_anomalous?: boolean | null;
}

export interface TxTrade { tx_hash: string; stock_id: string; ts: string; direction: string; price_usd: number; shares: number; usd: number; rows: number }

/** One trade per tx_hash (I6): volume-weighted stock-leg price; rows with mixed direction or no price are dropped. */
export function aggregateByTx(prints: TradePrint[]): TxTrade[] {
  const by = new Map<string, TradePrint[]>();
  for (const t of prints) {
    if (t.is_anomalous || t.price_usd == null || !(t.price_usd > 0) || t.shares == null || !(t.shares > 0)) continue;
    const k = `${t.stock_id}\u0000${t.tx_hash}`;
    by.set(k, [...(by.get(k) ?? []), t]);
  }
  const out: TxTrade[] = [];
  for (const ts of by.values()) {
    const dirs = new Set(ts.map((t) => t.direction));
    if (dirs.size !== 1) continue;
    const shares = ts.reduce((s, t) => s + t.shares!, 0);
    const usd = ts.reduce((s, t) => s + t.shares! * t.price_usd!, 0);
    out.push({ tx_hash: ts[0]!.tx_hash, stock_id: ts[0]!.stock_id, ts: ts.map((t) => t.ts).sort()[0]!, direction: ts[0]!.direction, price_usd: usd / shares, shares, usd, rows: ts.length });
  }
  return out;
}

export interface TapeObs { stock_id: string; usd: number; dev_bps: number; quiet: boolean }

/** Median dev_bps of quiet BUY prints per stock × size bucket (bucket by the trade's USD size). */
export function structuralFromTape(obs: TapeObs[], minQuiet = 20): Record<string, Record<string, StructuralCell>> {
  const rows: QuoteObs[] = [];
  for (const o of obs) {
    const b = bucketFor(o.usd);
    if (b == null) continue;
    rows.push({ stock_id: o.stock_id, size_usd: b, ts_minute: '', premium_bps: o.dev_bps, quiet: o.quiet });
  }
  return structuralFromQuotes(rows, minQuiet);
}

// ---------------------------------------------------------------- lag-aligned premium test (spec §Success Metrics)

export interface LagObs { stock_id: string; size_usd: number; raw: number; at60: number | null; at120: number | null }
export interface LagCell { n: number; raw_p50: number | null; at60_p50: number | null; at120_p50: number | null; raw60_p50: number | null; raw120_p50: number | null; falls_50pct: boolean }

// Each aligned median is compared with the raw median of the SAME paired subset (quotes that have the later snapshot).
const lagCell = (os: LagObs[]): LagCell => {
  const raw = median(os.map((o) => o.raw));
  const p60 = os.filter((o) => o.at60 != null), p120 = os.filter((o) => o.at120 != null);
  const a60 = median(p60.map((o) => o.at60!)), r60 = median(p60.map((o) => o.raw));
  const a120 = median(p120.map((o) => o.at120!)), r120 = median(p120.map((o) => o.raw));
  const falls = (r: number | null, a: number | null) => r != null && a != null && Math.abs(r) > 0 && Math.abs(a) <= 0.5 * Math.abs(r);
  return { n: os.length, raw_p50: r2(raw), at60_p50: r2(a60), at120_p50: r2(a120), raw60_p50: r2(r60), raw120_p50: r2(r120), falls_50pct: falls(r60, a60) || falls(r120, a120) };
};

/**
 * Pre-registered rule: if the median premium falls by ≥ 50 % when the quote at t is compared with the reference at
 * t+60 s or t+120 s, the headline becomes the lag sentence and structural_bps is derived on aligned data.
 * Evaluated pooled over the core stocks (the headline) and per stock × size (printed).
 */
export function lagAlignedTest(obs: LagObs[]): { pooled: LagCell; cells: Record<string, Record<string, LagCell>>; headline: 'beyond-usual' | 'lag-aligned' } {
  const cells: Record<string, Record<string, LagCell>> = {};
  const g = new Map<string, LagObs[]>();
  for (const o of obs) { const k = `${o.stock_id}\u0000${o.size_usd}`; g.set(k, [...(g.get(k) ?? []), o]); }
  for (const [k, os] of g) { const [s, z] = k.split('\u0000') as [string, string]; (cells[s] ??= {})[z] = lagCell(os); }
  const pooled = lagCell(obs);
  return { pooled, cells, headline: pooled.falls_50pct ? 'lag-aligned' : 'beyond-usual' };
}

function round2(x: number): number { return Math.round(x * 100) / 100; }
function r2(x: number | null): number | null { return x == null ? null : round2(x); }
