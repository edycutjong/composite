# Calibration — engine-v1.0

Window 2026-12-12T01:00:00.000Z → 2026-12-12T05:00:00.000Z (regime at start: weekend-dark), core stocks nvidia, tesla, microstrategy, alphabet-class-a. Re-derived from raw pages by engine-v1.0; venue table 2026-12-11-seed.
Mint accounts read 2026-12-12T05:03:27.233Z: Xsc9qv… dec 8 multiplier in force 1.0028200945446666 · XsDoVf… dec 8 multiplier in force 1 · XsP7xz… dec 8 multiplier in force 1 · XsCPL9… dec 8 multiplier in force 1.0029181453141018
Raw tick files: 240; minutes without a file: 0.

## floor_bps — leave-one-venue-out stability (target ≥ 90 % of recomputes within u = max(u_raw, floor); > 25 bps cannot arm)

| stock | snapshots | recomputes | floor_bps | coverage | coverage at 25 bps | can arm |
|---|---|---|---|---|---|---|
| nvidia | 239 | 19920 | 0.5 | 100.0 % | 100.0 % | yes |
| tesla | 240 | 17741 | 0.5 | 100.0 % | 100.0 % | yes |
| microstrategy | 240 | 14222 | 0.5 | 99.8 % | 100.0 % | yes |
| alphabet-class-a | 240 | 15532 | 0.5 | 100.0 % | 100.0 % | yes |

## Reference health on the window (re-derived)

| stock | snapshots | OK | FILL-armed | quiet | u_raw p50/p90 | move p50/p90 | ref_age p50/p90/max | n_eff p10 | reasons |
|---|---|---|---|---|---|---|---|---|---|
| nvidia | 239 | 231 | 231 | 237 | 17.4 / 30.1 | 0.4 / 7.0 | 160 / 219 / 261 | 8.32 | ref-age 8 |
| tesla | 240 | 222 | 222 | 238 | 23.4 / 35.3 | 0.3 / 3.7 | 179 / 225 / 293 | 11.75 | ref-age 16, venues-disagree 2 |
| microstrategy | 240 | 202 | 202 | 209 | 29.9 / 52.3 | 0.0 / 5.6 | 166 / 221 / 263 | 6.92 | ref-age 9, venues-disagree 29 |
| alphabet-class-a | 240 | 221 | 221 | 238 | 11.5 / 20.2 | 0.0 / 2.6 | 166 / 227 / 293 | 7.83 | ref-age 19 |

## Lag-aligned premium test (rule fixed before the data; frozen in config/params.json)

Pooled over quiet quotes (n = 3688): median premium vs P(t) 4.22 bps · vs P(t+60 s) 3.82 (same quotes vs P(t): 4.26) · vs P(t+120 s) 3.42 (same quotes vs P(t): 4.27) → falls ≥ 50 %: no → headline **beyond-usual**.

| stock | size | n | vs P(t) | vs P(t+60) | vs P(t+120) | ≥ 50 % drop |
|---|---|---|---|---|---|---|
| nvidia | $50 | 237 | -3.89 | -3.44 | -2.88 | no |
| nvidia | $500 | 237 | -3.30 | -3.02 | -2.58 | no |
| nvidia | $5000 | 237 | -1.42 | -1.16 | -0.57 | yes |
| nvidia | $25000 | 237 | 5.49 | 6.14 | 6.64 | no |
| tesla | $50 | 238 | -1.09 | -1.04 | -0.99 | no |
| tesla | $500 | 238 | -0.83 | -0.78 | -0.72 | no |
| tesla | $5000 | 238 | 0.82 | 0.87 | 0.93 | no |
| tesla | $25000 | 238 | 7.35 | 7.43 | 7.42 | no |
| microstrategy | $50 | 209 | 16.76 | 16.06 | 15.75 | no |
| microstrategy | $500 | 209 | 32.57 | 31.75 | 31.51 | no |
| microstrategy | $5000 | 209 | 53.49 | 52.71 | 52.15 | no |
| microstrategy | $25000 | 209 | 147.14 | 146.66 | 146.32 | no |
| alphabet-class-a | $50 | 238 | -2.85 | -2.89 | -3.02 | no |
| alphabet-class-a | $500 | 238 | -1.61 | -1.77 | -1.86 | no |
| alphabet-class-a | $5000 | 238 | 7.82 | 7.73 | 7.64 | no |
| alphabet-class-a | $25000 | 238 | 34.33 | 34.33 | 34.24 | no |

## structural_bps — usual buy-route premium (median over quiet minutes; thin < 60 quiet minutes)

| stock | $50 | $500 | $5k | $25k |
|---|---|---|---|---|
| nvidia | -3.89 (n 237/239, p10–p90 -13.3…5.3) | -3.30 (n 237/239, p10–p90 -13.0…5.6) | -1.42 (n 237/239, p10–p90 -11.0…7.8) | 5.49 (n 237/239, p10–p90 -3.2…14.7) |
| tesla | -1.09 (n 238/240, p10–p90 -6.5…5.5) | -0.83 (n 238/240, p10–p90 -6.2…5.8) | 0.82 (n 238/240, p10–p90 -4.6…7.4) | 7.35 (n 238/240, p10–p90 1.8…13.0) |
| microstrategy | 16.76 (n 209/240, p10–p90 3.8…28.9) | 32.57 (n 209/240, p10–p90 8.5…50.9) | 53.49 (n 209/240, p10–p90 29.9…74.0) | 147.14 (n 209/240, p10–p90 125.0…166.9) |
| alphabet-class-a | -2.85 (n 238/240, p10–p90 -5.5…0.3) | -1.61 (n 238/240, p10–p90 -4.3…1.7) | 7.82 (n 238/240, p10–p90 4.5…11.2) | 34.33 (n 238/240, p10–p90 30.3…38.1) |

## structural_tape_bps — usual premium of executed buy prints (USDC-paired, primary mint, one per tx; quiet = reference moved ≤ u across the bracketing snapshots; cells with < 20 quiet prints are reported but not used)

Prints: 4501 rows → 4392 txs (2185 buys); buys without a bracketing snapshot: 15.

| stock | $50 | $500 | $5k | $25k |
|---|---|---|---|---|
| nvidia | 2.97 (n 1021/1026) | 8.08 (n 354/355) | 2.18 (n 9/9) thin | 19.76 (n 1/1) thin |
| tesla | 3.95 (n 314/324) | 6.93 (n 55/56) | 9.32 (n 3/3) thin | – |
| microstrategy | 35.03 (n 161/172) | 30.18 (n 3/3) thin | – | – |
| alphabet-class-a | -1.74 (n 92/93) | -0.74 (n 117/117) | -3.28 (n 11/11) thin | – |

## The line L = u + move + structural at τ = 0, over every minute with a reference

| stock | size | L p50 | L p90 | structural | p90 > 2 × structural |
|---|---|---|---|---|---|
| nvidia | $50 | 15.88 | 29.72 | -3.89 | no |
| nvidia | $500 | 16.47 | 30.31 | -3.30 | no |
| nvidia | $5000 | 18.35 | 32.19 | -1.42 | no |
| nvidia | $25000 | 25.26 | 39.10 | 5.49 | yes |
| tesla | $50 | 23.43 | 35.34 | -1.09 | no |
| tesla | $500 | 23.69 | 35.60 | -0.83 | no |
| tesla | $5000 | 25.34 | 37.25 | 0.82 | yes |
| tesla | $25000 | 31.87 | 43.78 | 7.35 | yes |
| microstrategy | $50 | 48.84 | 69.25 | 16.76 | yes |
| microstrategy | $500 | 64.65 | 85.06 | 32.57 | yes |
| microstrategy | $5000 | 85.57 | 105.98 | 53.49 | no |
| microstrategy | $25000 | 179.22 | 199.63 | 147.14 | no |
| alphabet-class-a | $50 | 9.87 | 17.69 | -2.85 | no |
| alphabet-class-a | $500 | 11.11 | 18.93 | -1.61 | no |
| alphabet-class-a | $5000 | 20.54 | 28.36 | 7.82 | yes |
| alphabet-class-a | $25000 | 47.05 | 54.87 | 34.33 | no |

## Frozen values (params-v1.0-202612120503)

```json
{
 "nvidia": {
  "floor_bps": 0.5,
  "floor_coverage": 1,
  "floor_ok": true,
  "structural_bps": {
   "50": -3.89,
   "500": -3.3,
   "5000": -1.42,
   "25000": 5.49
  },
  "structural_src": {
   "50": "own",
   "500": "own",
   "5000": "own",
   "25000": "own"
  },
  "structural_tape_bps": {
   "50": 2.97,
   "500": 8.08,
   "5000": null,
   "25000": null
  }
 },
 "tesla": {
  "floor_bps": 0.5,
  "floor_coverage": 1,
  "floor_ok": true,
  "structural_bps": {
   "50": -1.09,
   "500": -0.83,
   "5000": 0.82,
   "25000": 7.35
  },
  "structural_src": {
   "50": "own",
   "500": "own",
   "5000": "own",
   "25000": "own"
  },
  "structural_tape_bps": {
   "50": 3.95,
   "500": 6.93,
   "5000": null,
   "25000": null
  }
 },
 "microstrategy": {
  "floor_bps": 0.5,
  "floor_coverage": 0.998,
  "floor_ok": true,
  "structural_bps": {
   "50": 16.76,
   "500": 32.57,
   "5000": 53.49,
   "25000": 147.14
  },
  "structural_src": {
   "50": "own",
   "500": "own",
   "5000": "own",
   "25000": "own"
  },
  "structural_tape_bps": {
   "50": 35.03,
   "500": null,
   "5000": null,
   "25000": null
  }
 },
 "alphabet-class-a": {
  "floor_bps": 0.5,
  "floor_coverage": 1,
  "floor_ok": true,
  "structural_bps": {
   "50": -2.85,
   "500": -1.61,
   "5000": 7.82,
   "25000": 34.33
  },
  "structural_src": {
   "50": "own",
   "500": "own",
   "5000": "own",
   "25000": "own"
  },
  "structural_tape_bps": {
   "50": -1.74,
   "500": -0.74,
   "5000": null,
   "25000": null
  }
 }
}
```
