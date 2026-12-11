// Engine parameters (architecture §Guard maths). Starting values; the calibration window may change
// structural_*, min_vol_usd and floor_bps ONCE before any figure is reported, logged with a new params_version.
export const ENGINE_VERSION = 'engine-v1.0';
export const PARAMS_VERSION = 'params-v0.1-precal';

export const PARAMS = {
  age_max_s: 300,
  perp_age_max_s: 600,
  min_vol_usd: 25_000,
  max_spread_pct: 1.0,
  outlier_pct: 5,
  perp_class_cap: 0.33,
  venue_cap_floor: 0.25, // a single venue may hold at most max(25 %, 1/(n−1))
  min_venues: 3,
  min_classes: 2,
  fill_min_n_eff: 4,
  floor_bps: 5,
  k: 2,
  cap_bps: 50,
  snapshot_max_age_s: 150,
  ref_age_max_s: 240,
  requote_drift_bps: 10,
} as const;
export type Params = typeof PARAMS;
