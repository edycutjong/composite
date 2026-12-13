# Bench — measured, not assumed

Re-run: `pnpm tsx scripts/bench.ts --write` (HTTP part needs the deployed app; CPU part needs only `fixtures/offline/`).
Measured 2026-12-13T22:11:29.438Z on Apple M1 Max, 10 cores, node v22.22.0; engine `engine-v1.0`, params `params-v1.0-202612120503`.

## CPU (local, no network)

| What | n | p50 ms | p95 ms | max ms |
|---|---|---|---|---|
| Snapshot build from one raw tick (4 stocks; gunzip + parse + derive) | 40 | 7.41 | 10.84 | 15.06 |
| /verify recompute core (T1 + T2: parse tx, re-run the decision, every check) | 1000 | 0.08 | 0.13 | 1.6 |

## HTTP (deployed app https://composite-sand.vercel.app, sequential and paced at ≈ 1.4 req/s because the app rate-limits /api/guard at 2 req/s per IP; one warm-up call excluded)

| Endpoint | n | p50 ms | p95 ms | max ms |
|---|---|---|---|---|
| guard verdict, live (real Jupiter quote, NVDAx $500) | 30 | 83.21 | 146.69 | 885.32 |
| guard verdict, replay (stored snapshot, MSTRx $5,000 @ 05:06 UTC) | 30 | 84.89 | 109.64 | 111 |
| /api/verify (T1, chain read + stored snapshot + recompute) | 30 | 821.03 | 2202.29 | 3251.99 |
| /api/verify (T2) | 30 | 733.88 | 915.8 | 2165.05 |

These include network round trips from this machine to Vercel (sin1) and, for the live guard, a real Jupiter quote fetch and
a database read; the replay row has no quote fetch. The numbers describe one machine on one evening, not a service level.
Snapshot build cost per minute in production = the CPU row (the collector derives all four stocks once a minute).

Powered by CoinGecko API.
