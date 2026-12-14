# DX report — building on the CoinGecko API

What it was like to build a product that depends on CoinGecko's tokenized-stock (RWA) and onchain endpoints, written for the CoinGecko team and for the next
builder. Everything here was observed while building Composite on 2026-12-11 (the dates in the log) and in the backfill study that followed; each row says how it was checked. The raw running log
(with exact timestamps) is [`DX-LOG.md`](DX-LOG.md). Nothing here is a benchmark of CoinGecko's service: it is what one integration saw on one key.

[Powered by CoinGecko API](https://www.coingecko.com/en/api).

## What made it possible

- **One endpoint gives the cross-venue picture.** `/rwas/{id}/tickers` returned dozens of fresh venues per stock overnight (the Day-0 kill test counted 18–42 fresh non-Solana
  venues across ten stocks, [`KILL-TEST-RESULT.md`](KILL-TEST-RESULT.md)), with stale and anomaly flags and per-share USD prices. Without it the reference in Composite would need a
  separate integration per exchange.
- **Solana and the rest of the market in the same vocabulary.** The same tickers carry Solana DEX rows, which is what lets Composite *exclude* Solana from the reference by mint.
- **The onchain trades feed made the Tape possible.** `/onchain/networks/solana/tokens/{mint}/trades` and `…/trades/range` returned every print of a stock mint across pools
  (all three paging styles worked on the Analyst-gated key, DX-LOG #9) — otherwise the Tape would need our own Solana indexer.
- **`depth=true`, `dex_pair_format=contract_address`, `include_non_tokenized` are accepted** on the endpoints we called (DX-LOG #6–#8).

## What cost us time (each one verified)

| # | Endpoint | Finding | Checked by | What we did |
|---|---|---|---|---|
| 1 | trades feed | `from_token_amount` / `to_token_amount` for xStocks ignore the Token-2022 scaled-UI **multiplier**; a price derived from them is per raw token, about 28 bps above per-share for NVDAx | one print compared with `getTransaction` token balances (raw delta 11,695,914 = 0.11695914 × 10^8) | read the multiplier from the mint account and apply it |
| 2 | trades feed | `price_from_in_usd` valued USDC at $1.00357 on a print while `/simple/price?ids=usd-coin` said 0.9997 the same minute: about 39 bps too high on that print, and it drifts | same print, USDC/USD stored with every tick | re-price USDC-paired prints from the amounts × CoinGecko's USDC/USD |
| 3 | trades feed | `kind` disagrees with the direction implied by `from/to_token_address` on 4.1–31.9 % of prints (by stock and side) | counted in `solana_trades.kind_agrees` | direction taken from the addresses; the disagreement is published |
| 4 | trades feed | five proprietary-AMM venues that Jupiter routes through (GoonFi V2, BisonFi, Scorch, Deriverse, Denali) never appear as a `pool_address`; at least one sat in about 70 % of recorded quotes | every `routePlan[].swapInfo.ammKey` joined against recorded pool addresses | listed as a limit of the Tape |
| 5 | `/key` | `current_total_monthly_calls` did not move across 10 calls made between two reads one second apart | 10 × `/simple/price` between two reads | credit cost per call is not measured; the collector tracks its own call log and a self-imposed ceiling instead |
| 6 | `/rwas/{id}/tickers` | Solana DEX rows carry the mint **upper-cased** in `base`/`target` even with `dex_pair_format=contract_address`; base58 is case-sensitive | captured pages | identity gate compares case-normalised addresses |
| 7 | `/rwas/{id}/tickers?depth=true` | accepted; `cost_to_move_up_usd` present on most rows (NVDA 170 of 181, TSLA 96 of 102, MSTR 75 of 81) | kill-test smoke run | recorded, not used |
| 8 | `/rwas/markets?include_non_tokenized=true` | for `nvidia,tesla` only `tokenized_market_data` came back, no exchange price | kill-test smoke run | not used as an NYSE anchor |
| 9 | trades feed with `trading_period=30d&per_page=300` | works, but NVDAx alone printed at least 900 trades in 107 of 112 sampled weekend-dark hours, so paging 30 days is tens of thousands of calls | backfill | sample by hour with `/trades/range` |

Also seen, not logged as separate tests: `/rwas/{id}/tickers` is paged (NVDA's 181 rows came on 2 pages at the Day-0 kill test), so a recorder has to page; and the reference ages over the first recorded hour (20:03–21:03 UTC, four core stocks, `scripts/kill_rerun.ts`, [`KILL-TEST-RESULT.md`](KILL-TEST-RESULT.md)) were p50 160–184 s, so "fresh" means fresh to CoinGecko, not to the second.

## Suggestions (ours, from the above)

1. State in the trades-feed docs that amounts for Token-2022 scaled-UI mints are raw ÷ 10^decimals and do not include the multiplier, or add a `ui_amount` field (finding 1).
2. Document which USDC/USD `price_*_in_usd` fields use, or expose the rate they used (finding 2).
3. Return the mint with its original case for DEX tickers, or document that it is upper-cased (finding 6).
4. Say in the docs when a venue's trades are not indexed (finding 4), so builders know what a "complete" tape is.
5. Make the `/key` counters update within the minute, or document their lag (finding 5).

## What we did not measure

Credits per call, rate-limit behaviour under load, and data freshness beyond the batches noted above. The collector kept a call log (`cg_calls`) and `/key` reads
(`key_reads`) for that, but this report makes no claim from them.
