# Kill test — result (Day 0, NYSE closed)

**Run:** 2026-12-11 21:00:49 → 21:01:08 UTC, 49 s after the NYSE close, with `pnpm kill-test` (`scripts/kill_test.ts`) on the
submission key. A smoke run at 20:18 UTC (market open) gave the same verdicts. Engine `engine-v0.1`, params `params-v0.1-precal`.

**Verdict: PASS.** The decided test passes on 10 of 10 stocks, the binding engine + liquidity gate on 10 of 10, and the
swap + memo transaction fits on both routes measured. Core stocks selected: **NVDA, TSLA, MSTR, GOOGL**.

## 1. The decided test and the binding gate
Decided test, as recorded at decision time: *"10 tokenized stocks while NYSE closed: `/rwas/{id}/tickers` shows ≥2 venues priced in the last 5 min; else pools-only Nightshift or kill"*.
We count only **non-Solana** spot venues with a fresh (≤ 300 s), unflagged price (any volume), which is stricter than the test asks.
Binding gate (build plan): the engine's own reference gate (≥ 3 eligible non-Solana venues, ≥ 2 classes, effective number of
venues `n_eff` ≥ 4) **and** a Solana pool with ≥ $100k reserve.

| Stock | Ticker pages / rows | Fresh non-Solana venues | Reference venues (spot + perp index) | Classes | n_eff | u_raw (bps) | ref_age (s) | Top-issuer weight | Top Solana pool reserve | Decided | Gate |
|---|---|---|---|---|---|---|---|---|---|---|---|
| nvidia | 2 / 181 | 42 | 89 | 3 | 8.80 | 18.6 | 113 | 0.317 | $2,351,029 (Raydium CLMM) | PASS | PASS |
| tesla | 2 / 102 | 40 | 80 | 3 | 15.24 | 28.8 | 204 | 0.333 | $1,901,552 | PASS | PASS |
| microstrategy | 1 / 81 | 29 | 65 | 3 | 7.08 | 13.4 | 179 | 0.270 | $705,005 | PASS | PASS |
| alphabet-class-a | 1 / 99 | 29 | 68 | 3 | 8.68 | 18.8 | 179 | 0.315 | $1,319,905 | PASS | PASS |
| apple | 1 / 88 | 32 | 70 | 3 | 10.62 | 22.8 | 113 | 0.241 | $276,863 | PASS | PASS |
| circle-internet-group | 1 / 66 | 29 | 71 | 3 | 7.65 | 46.9 | 150 | 0.413 | $2,119,695 | PASS | PASS |
| meta-platforms | 1 / 79 | 33 | 73 | 3 | 9.96 | 26.5 | 114 | 0.251 | $930,527 | PASS | PASS |
| coinbase | 1 / 60 | 22 | 58 | 3 | 9.31 | 21.2 | 115 | 0.434 | $796,902 | PASS | PASS |
| amazon | 1 / 65 | 23 | 64 | 3 | 7.62 | 17.6 | 64 | 0.250 | $415,190 | PASS | PASS |
| microsoft | 1 / 47 | 18 | 56 | 3 | 8.61 | 17.0 | 63 | 0.250 | $325,961 | PASS | PASS |

Row statuses for NVDA (181 ticker rows + its perp rows): eligible 106 · Solana venue 53 · unclassified 10 (perp venues whose
chain is not positively known, excluded by design) · CoinGecko stale flag 23 · anomaly flag 4 · older than 300 s 35 ·
volume < $25k 28 · identity-gate-only exclusions 0 · outliers 0. Every stock had 0 identity-gate-only exclusions: no row from
a venue the table classes as non-Solana carried a Solana-looking address.

The test ran at the close. Tokenized venues trade 24/7, but US extended hours run until 01:00 UTC, so the deep-weekend
re-runs on recorded data (Sat 12:00 UTC, Sun 03:00 UTC: `pnpm tsx scripts/kill_rerun.ts --from … --to …`) are the stronger
evidence. They are appended here when they run.

## 2. First recorded hour (20:03 → 21:03 UTC, from stored snapshots)
`scripts/kill_rerun.ts` over the collector's own snapshots, core 4:

| Stock | Snapshots | Reference OK | n_eff p10 | u_raw p50 / p90 (bps) | ref_age p50 / p90 / max (s) | \|P − P_spot\| p50 (bps) | CoinGecko aggregate vs P, p50 (bps) |
|---|---|---|---|---|---|---|---|
| nvidia | 60/60 | 57 | 8.58 | 15.2 / 37.1 | 160 / 202 / 237 | 1.6 | 0.0 |
| tesla | 60/60 | 56 | 12.68 | 18.0 / 28.8 | 184 / 224 / 299 | 4.3 | −6.8 |
| microstrategy | 60/60 | 56 | 6.98 | 14.6 / 19.7 | 175 / 217 / 252 | 1.7 | −1.6 |
| alphabet-class-a | 60/60 | 60 | 8.38 | 13.7 / 21.7 | 167 / 211 / 237 | 1.5 | −6.0 |

Minutes without an OK reference were `venues-disagree` (u_raw > 50 bps) or `ref-age` (> 240 s). Median age of each stock's latest snapshot when the
script ran (just after the window): 26 s (bar < 150 s).

## 3. Transaction and data probes
| Probe | Result |
|---|---|
| Key identity | `/key`: plan "Other", 500 req/min, 500,000 monthly credits (the key in `~/.config/coingecko/`, never printed) |
| `/rwas/{id}/tickers`, `/derivatives?rwa_ids=`, token trades | all 15 ticker and derivatives calls of this run (12 ticker pages, 3 derivatives pages, 682 derivative rows) returned HTTP 200; the run made 38 CoinGecko calls in total; token trades: the collector's calls from 20:03 to 21:08 UTC were all HTTP 200 (`cg_calls`) |
| `order=last_traded_at_desc` early stop | stopping at the first page whose oldest row is older than 300 s loses **0** eligible rows on NVDA and TSLA, the only two stocks with a second page (the other 8 fit on page 1, so nothing could be lost) |
| `depth=true` | accepted; `cost_to_move_up_usd` on 170 of 181 NVDA rows (47 of them eligible). Recorded, not used yet |
| Jupiter quote with `slippageBps=0` | accepted: `otherAmountThreshold` = `outAmount` = 3,912,616,163 for $5,000 USDC → NVDAx (route GoonFi V2 > BisonFi > Meteora DLMM). The min-out can encode the guard's line to within 1 bp (`slippageBps` is an integer) |
| Jupiter `priceImpactPct` unit | a **fraction**: $25k quote reports 0.00093; the measured effective-price worsening vs $50 is 0.1013 % |
| `/swap-instructions` | HTTP 200 for a throwaway unfunded key (never signed for broadcast) |
| Memo program `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr` | on mainnet: executable, owner `BPFLoader2111111111111111111111111111111111` |
| Swap + memo in ONE transaction | 6 instructions, 3 lookup tables, 147-byte memo `composite:v1|buy|<mint>|<sha256>|FILL|<decision16>` → **860 of 1,232 bytes** (smoke run, a one-hop route: 673). No memo shrink needed on the two routes measured; other stocks, sizes and routes are measured when the transaction builder lands |
| Token-2022 multiplier | every xStock mint is Token-2022 with `scaledUiAmountConfig`. Multipliers in force: NVDAx 1.0028200945 (since 2026-12-02 01:30 UTC), GOOGLx 1.0029181453 (since 2026-12-05 01:30 UTC), AAPLx 1.0038023031, METAx 1.0028515433, MSFTx 1.0072609811; TSLAx, MSTRx, CRCLx, COINx, AMZNx = 1 |
| Non-tokenized NYSE anchor | `/rwas/markets?include_non_tokenized=true` returns only `tokenized_market_data` for NVDA and TSLA, so it is not usable as an anchor |
| Calls | 38 CoinGecko calls for this run. Credits per call are not measured yet: the `/key` counter lags and the key is shared (`docs/DX-LOG.md` #5) |

## 4. What the kill test changed
1. **The multiplier is not cosmetic.** A Jupiter quote priced without the multiplier reads NVDAx about 28 bps dearer than it is.
   A pre-build probe on 2026-12-09 measured four NVDAx buy quotes at one minute (00:56 UTC, $50–$25k) at +24.9 to +35.4 bps over CoinGecko's
   aggregate; most of that
   range is this unit effect (subtracting 28.2 bps leaves −3.3 to +7.2).
   With the multiplier applied, the NVDAx $500 buy quote sat at a median of −6.0 bps vs the reference in the first recorded hour.
   Every effective price in the collector reads the multiplier from the mint account; the guard (being built) will refuse when
   it can't read it.
2. **CoinGecko's trade feed needs re-pricing** before it can be compared with anything: its token amounts skip the multiplier, and its
   USD prices valued USDC at $1.0036 on the checked print (`docs/DX-LOG.md` #1–2).
3. **The tape cannot see every route venue.** Five proprietary AMMs on Jupiter's routes (GoonFi V2, BisonFi, Scorch,
   Deriverse, Denali) are absent from the trade feed, and at least one of them is in about 70 % of the recorded quotes (TSLA 100 %,
   NVDA 97 %, MSTR 86 %, GOOGL 11 %; `docs/DX-LOG.md` #4). The tape (being built) will report this; the guard (being built) will
   not be affected (it will judge the quote itself).
4. **Size is where the premium lives.** First recorded hour, median buy premium vs the reference by size (bps): MSTR $50 +24.6 →
   $25k +154.2; GOOGL +1.2 → +30.7; NVDA −8.0 → +1.9; TSLA −3.0 → +4.6. The premium rises with size, so a size-aware guard can reach a
   different verdict at a different size on the same minute.

## 5. Core stock selection
All ten pass. Selected after this run: **NVDA, TSLA, MSTR, GOOGL**, the four our build plan named as expected candidates. NVDA, TSLA and GOOGL hold three of the four
deepest Solana pools among the ten ($1.3M–$2.35M; CRCL is the other). MSTR's pool is smaller ($0.7M) and is kept for its
behaviour: the steepest size curve and 38 weekend dislocation hours in the backfill (`docs/BACKFILL.md`). Together they span
what is worth showing: MSTR's steep curve, GOOGL's moderate one, and NVDA/TSLA quoting near the reference. AAPL and CRCL were recorded as hedges until this run (last snapshot 21:02 UTC; the collector restarted without them at
21:05 UTC).
