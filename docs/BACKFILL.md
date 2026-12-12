# Historical backfill — is there a weekend price problem on Solana? (Day-0 test)

**Read-only historical study, run 2026-12-11T20:21:04.831Z → 2026-12-11T20:41:22.231Z UTC.** Labelled
**aggregate-referenced, coarse** wherever shown: the reference here is CoinGecko's hourly `/rwas/{id}/market_chart`
(`tokenized_prices`). We assume it includes Solana venues (it aggregates the tickers CoinGecko tracks for the RWA, and Solana
pools are among them; the docs don't state the composition), so premiums are likely understated relative to Composite's
leave-Solana-out reference. The live product uses its own minute-level reference; this file only asks whether the problem exists.

## Method
- Windows: weekend-dark = Sat 01:00 → Mon 09:00 UTC, the four weekends starting 14, 21, 28 Nov and 5 Dec 2026 (56 h each).
- Trades: `/onchain/networks/solana/tokens/{mint}/trades/range`, one query per hour, newest first, ≤ 3 pages (300 prints each)
  per hour for the 4 core stocks' xStock mint and 1 page for the other 6. A full last page means the hour's count is a lower
  bound, so **counts below are sampled counts, not totals**.
- Buys only (`to_token_address` = the stock mint, never `kind`), USDC-paired only, one print per `tx_hash`.
- Price per share = USDC amount × CoinGecko USDC/USD (hourly) ÷ (stock amount × Token-2022 scaled-UI multiplier). The multiplier
  is read from the mint account: the pending value after its effective timestamp, otherwise the mint's current value. Earlier
  multiplier history is not on the mint, so weekends before a stock's last change assume the current value (NVDAx's 2 Dec change
  was +11 bps; MSFTx changed 19 Nov). Prints > 20 % from the reference are excluded.
- Premium = price ÷ hourly reference (linear between hourly points) − 1, in bps.
- Thresholds fixed before the data was read: **level** = median weekend-dark buy premium; **dislocation hour** = an hour whose
  median buy premium exceeds the stock's weekend median by ≥ 25 bps; GO = ≥ 5 dislocation hours, RE-SCOPE = 1–4 or 0 with
  level ≥ 20 bps, DROP-CANDIDATE = 0 and level < 20 bps. Fixed at implementation: only hours with ≥ 5 sampled
  buys count; the weekend median is the median of hourly medians pooled over the four weekends; the overall verdict applies the
  rule to the sum of the 4 core stocks. Sensitivity: with the baseline = the level instead, the core stocks have
  58 dislocation hours.

## Results
| Stock | Sampled USDC buys | Distinct buyer wallets (sampled) | Level (median, bps) | $ on $5,000 | p10 / p90 (bps) | Buy size p50 / p90 ($) | Hours with ≥ 5 buys | Dislocation hours | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| alphabet-class-a (core) | 24,880 | 3,228 | 3.5 | 1.77 | -16.7 / 28.1 | 22 / 176 | 222 | 11 | GO |
| microstrategy (core) | 15,672 | 952 | 18.2 | 9.08 | -50.2 / 101.5 | 16 / 117 | 206 | 38 | GO |
| nvidia (core) | 44,524 | 8,299 | 0.9 | 0.43 | -21.5 / 21.3 | 21 / 218 | 224 | 10 | GO |
| tesla (core) | 36,797 | 7,509 | 0.6 | 0.29 | -13.0 / 15.3 | 15 / 218 | 224 | 4 | RE-SCOPE |
| amazon | 5,363 | 1,635 | 8.4 | 4.19 | -9.8 / 37.8 | 10 / 149 | 197 | 16 | GO |
| apple | 12,728 | 2,489 | -9.3 | -4.67 | -19.8 / 2.9 | 7 / 52 | 224 | 3 | RE-SCOPE |
| circle-internet-group | 17,752 | 692 | 9.2 | 4.61 | -30.6 / 46.0 | 160 / 439 | 221 | 27 | GO |
| coinbase | 7,439 | 907 | 17.1 | 8.54 | -21.4 / 74.5 | 9 / 79 | 193 | 31 | GO |
| meta-platforms | 7,277 | 1,230 | 3.2 | 1.60 | -11.7 / 23.8 | 10 / 160 | 172 | 9 | GO |
| microsoft | 7,676 | 2,290 | 10.3 | 5.13 | -2.5 / 28.1 | 18 / 144 | 203 | 5 | GO |

Core stocks combined: **63 dislocation hours** → overall verdict **GO** (the per-stock rule applied to the sum of the 4 core stocks).

## Worst dislocation hours (core stocks)
| Stock | Hour (UTC) | Hourly median premium (bps) | Sampled buys |
|---|---|---|---|
| nvidia | 2026-11-21 11:00 | 67.6 | 175 |
| nvidia | 2026-11-14 20:00 | 53.9 | 238 |
| nvidia | 2026-12-06 14:00 | 45.5 | 227 |
| nvidia | 2026-11-22 21:00 | 44.9 | 140 |
| nvidia | 2026-11-22 22:00 | 39.9 | 175 |
| tesla | 2026-11-23 03:00 | 48.5 | 338 |
| tesla | 2026-11-15 09:00 | 29.4 | 268 |
| tesla | 2026-11-16 02:00 | 29.4 | 213 |
| tesla | 2026-11-15 23:00 | 28.5 | 144 |
| microstrategy | 2026-11-15 02:00 | 160.0 | 236 |
| microstrategy | 2026-12-06 12:00 | 155.3 | 135 |
| microstrategy | 2026-12-05 03:00 | 118.6 | 147 |
| microstrategy | 2026-11-15 09:00 | 101.5 | 143 |
| microstrategy | 2026-12-05 05:00 | 101.0 | 104 |
| alphabet-class-a | 2026-11-14 22:00 | 102.4 | 219 |
| alphabet-class-a | 2026-11-28 11:00 | 43.1 | 71 |
| alphabet-class-a | 2026-11-23 03:00 | 34.6 | 420 |
| alphabet-class-a | 2026-11-16 02:00 | 34.6 | 298 |
| alphabet-class-a | 2026-11-14 07:00 | 32.3 | 37 |

## Per-weekend level (median bps)
| Stock | 2026-11-14 | 2026-11-21 | 2026-11-28 | 2026-12-05 |
|---|---|---|---|---|
| alphabet-class-a | 3.5 | 7.1 | 6.2 | -1.9 |
| microstrategy | 5.3 | 13.8 | 14.3 | 32.3 |
| nvidia | 3.3 | 6.4 | -1.3 | -4.4 |
| tesla | 4.2 | 1.9 | -2.7 | -1.3 |
| amazon | 17.7 | 20.9 | -1.5 | 4.7 |
| apple | -9.6 | -11.5 | -4.3 | -11.6 |
| circle-internet-group | 15.2 | 10.6 | 7.4 | 3.4 |
| coinbase | 17.0 | 16.1 | 8.1 | 30.7 |
| meta-platforms | 3.6 | 6.6 | 4.0 | -1.5 |
| microsoft | 8.3 | 6.8 | 7.2 | 18.3 |

## Limits
- The reference is hourly and (we assume) includes Solana venues: a premium that persists for an hour on Solana partly moves the reference with it.
- Sampling: ≤ 300–900 prints per hour, newest first. NVDAx printed 45,000 times in the last 4.5 h of the 14 Nov window alone (Mon 16 Nov 04:31–09:00 UTC:
  about 3–4k an hour, 26k in the 08:00 hour; a discarded run), so in busy hours the sample is the hour's last minutes, close to
  the next hourly reference point.
- Non-USDC-paired buys (SOL and other pairs) are excluded: 37.5–65 % of buy prints per stock (MSTR 65 %; its deepest pool is MSTRx/SOL).
- Prints on proprietary AMMs that CoinGecko's trade feed does not index (see `docs/DX-LOG.md` #4) are not in the sample.
- "Distinct buyer wallets" counts `tx_from_address`; bots and routers count as wallets.
- Not computed: gap-closure attribution (needs minute data; planned for the live tape).

Calls: 3066 CoinGecko calls in the final run (cap 10264); `/key` used 2093 → 6515 over the run
(the key is shared and the counter lags, so this is not a credits-per-call measurement).
Earlier attempts on the same day: one with backward paging over the whole window (171 calls; discarded because a 150-page cap
covered only the window's last 4.5 hours, a biased sample) and one sequential stratified run (357 logged calls plus one job killed
mid-way; its two finished NVDA jobs are reused above). Backfill total ≈ 3.6k logged calls (3,066 + 171 + 357) plus that unlogged
killed job, under the 11k-call backfill cap (the final run's cap, 10,264, was 11k minus the earlier spend).

Reproduce: needs a CoinGecko key with Analyst-plan access (`/trades/range`). Run `pnpm tsx scripts/backfill/mintmeta.ts` (mint
decimals + multipliers read on-chain, USDC/USD chart), then `COINGECKO_API_KEY=… PRIMARY_ONLY=1 node scripts/backfill/backfill.mjs`
(≈ 3.4k calls from a clean checkout), `node scripts/backfill/analyze.mjs` and `node scripts/backfill/report.mjs`. Raw pages go to
`scripts/backfill/raw/` (git-ignored, ~150 MB). `market_chart?days=31` is relative to the run time, so after 15 Dec 01:00 UTC
it no longer covers the 14 Nov weekend. The analysis output this file was generated from is committed as
`docs/backfill-analysis.json`.
