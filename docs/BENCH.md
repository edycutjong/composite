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

## Offline verifier with the network denied

Run on macOS under `sandbox-exec` with outbound network denied; the same profile makes a `fetch` to Solana RPC fail with `EPERM` (shown first as proof):

```bash
P='(version 1)(allow default)(deny network-outbound (remote ip))(deny network-outbound (remote tcp))(deny network-outbound (remote udp))'
sandbox-exec -p "$P" node -e "fetch('https://api.mainnet-beta.solana.com').then(()=>console.log('REACHED')).catch(e=>console.log('fetch failed:',e.cause?.code||e.message))"   # fetch failed: EPERM
sandbox-exec -p "$P" npx tsx scripts/verify_fixtures.ts
# (abridged output; timing varies with machine load: 1.1 s and 5.1 s were both observed)
# snapshots: 16 stored hashes re-derived from raw pages with engine-v1.0 (running engine-v1.0): 16 match, 0 mismatch
# T1 FILL nvidia $5 9skkRGFE8C7E…: PASS (17/17)
# T2 REFUSE:POLICY microstrategy $50 4GduwxDKYzH1…: PASS (13/13)
# verify_fixtures: ALL PASS · 1125 ms · no network, no database · Powered by CoinGecko API
```

Measured 2026-12-14 on the same machine (under heavy load from other jobs; the 1.1 s is the verifier's own timer).

Powered by CoinGecko API.
