<p align="center">
  <img src="docs/assets/readme-hero-animated.svg" alt="Composite — refuses a Solana swap that would trade through the fair price. The quote's premium bar crosses the line; the slip is stamped REFUSED in oxblood instead of FILL ARMED in verdigris." width="100%">
</p>

# Composite

One fair price per tokenized stock while NYSE sleeps — built from CoinGecko's cross-venue RWA tickers with every
Solana venue left out — and a Solana swap that refuses to trade through it.

Work in progress (build started 2026-12-11 20:00 UTC). Setup, the CoinGecko and Solana sections and measured results land as they
are produced; nothing here is claimed before it is measured.

## 🎬 See it run

<a href="https://composite-sand.vercel.app"><img src="docs/broll.gif" alt="The live Composite app. A recorded MSTRx $5,000 buy is stamped REFUSED: $36.82 above fair, $5.56 of it beyond the line, marked on the app's ruler. The Solana mainnet refusal receipt re-derives 13 of 13 checks on /verify; flipping one hex digit of its memo fails 10 of 13. The same order live is FILL ARMED." width="100%"></a>

Screenshots of the deployed app taken on 2026-12-12 at 16:35 UTC. Nothing is sped up; the two network waits (0.38 s and 0.27 s) are cut.
It opens on the recorded 05:06 UTC minute (replay) of a $5,000 MSTRx buy: refused, $36.82 above fair, $5.56 of it beyond the
line. The oxblood span on the app's ruler marks that overshoot. Next, the mainnet refusal receipt T2 (a $50 buy refused at a 20 bps cap, signed
05:30 UTC) re-derives 13/13 on `/verify`, and flipping one hex digit of its memo fails 10/13. Last comes the same $5,000 order live at 16:35
UTC, stamped FILL ARMED. Every number on screen and its source is listed in [`docs/broll.json`](docs/broll.json).

| Guard — the refusal | Tape — the night's overpay | Verify — a mainnet receipt |
|---|---|---|
| <a href="docs/screens/guard-refused.png"><img src="docs/screens/guard-refused.png" alt="Guard: replay of MSTRx at 05:06 UTC, fair price $62.32 from 55 eligible venues; the $5,000 quote is stamped REFUSED, $36.82 above fair."></a> | <a href="docs/screens/tape.png"><img src="docs/screens/tape.png" alt="Tape: what Solana buyers paid while NYSE was closed — 180 trades flagged beyond the tape line, $2.69 beyond the line, $192.25 above the fair price; a strip of GOOGLx buys stamped WOULD REFUSE."></a> | <a href="docs/screens/verify-pass.png"><img src="docs/screens/verify-pass.png" alt="Verify: the refusal receipt T2 read from Solana mainnet, stamped PASS, 13 of 13 checks; every line re-derives."></a> |

## 🏗️ Architecture

<a href="docs/architecture.png"><img src="docs/architecture.png" alt="Anatomy of a refusal: a real Solana mainnet receipt (MSTRx, premium 33.17 bps past a 20.00 bps policy cap, stamped REFUSED) and the code path that produced it, from CoinGecko and Jupiter to the receipt verifier." width="100%"></a>

Drawn from the code in this repository ([`docs/architecture.html`](docs/architecture.html)). In the lower half, dashed boxes
are external services and every other box names a real file, function, table or endpoint; every receipt number on the two
slips at the top comes from [`fixtures/receipts.json`](fixtures/receipts.json). The top slip is the on-chain refusal receipt
T2 ($50 buy), not the recorded $5,000 replay in the hero above. The collector records on a home machine (a Mac), not a cloud
host; the web app runs on Vercel and Postgres on Neon.

Powered by [CoinGecko API](https://www.coingecko.com/en/api).
