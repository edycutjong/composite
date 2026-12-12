<p align="center">
  <img src="docs/assets/readme-hero-animated.svg" alt="Composite — refuses a Solana swap that would trade through the fair price. The quote's premium bar crosses the line; the slip is stamped REFUSED in oxblood instead of FILL ARMED in verdigris." width="100%">
</p>

# Composite

One fair price per tokenized stock while NYSE sleeps — built from CoinGecko's cross-venue RWA tickers with every
Solana venue left out — and a Solana swap that refuses to trade through it.

Work in progress (build started 2026-12-11 20:00 UTC). Setup, the CoinGecko and Solana sections and measured results land as they
are produced; nothing here is claimed before it is measured.

## 🎬 See it run

<a href="https://composite-sand.vercel.app"><img src="docs/broll.gif" alt="The live Composite app, 11.7 seconds, looping. NYSE is closed, Solana isn't: the Guard replays a recorded MSTRx $5,000 buy and stamps it REFUSED, $36.82 above fair and 11.19 bps past its line, marked on the app's ruler. A different, smaller refusal already on Solana mainnet re-derives 13 of 13 checks on /verify; a local copy with one memo digit flipped fails 10 of 13. The same size 11.5 hours later, on a cheaper live quote, is FILL ARMED." width="100%"></a>

These are real screenshots of the deployed app, joined by camera moves. It is not a continuous screen recording. The GIF was captured
on 2026-12-12 at 16:35 UTC and the three stills at 16:54 UTC. Nothing is sped up; the two network waits after the clicks (0.38 s and
0.27 s) are cut. It opens on the Guard replaying the recorded 05:06 UTC minute of a $5,000 buy of MSTRx (tokenized Strategy stock):
refused, $36.82 above fair, 11.19 bps ($5.56) past the line. Next is a different, smaller refusal that is already on Solana mainnet:
a $50 buy refused at a 20 bps cap and signed at 05:30 UTC (receipt T2 in `fixtures/receipts.json`) re-derives 13/13 on `/verify`. A local copy with one hex
digit of its memo flipped fails 10/13; the chain itself is unchanged. Last, the same token and size 11.5 h later, on a new and cheaper
live quote at 16:35 UTC: FILL ARMED, +34.16 bps = $17.02 above fair against a 75.36 bps line. The bottom band, the pointer, the
oxblood span on the ruler (from line L to the premium) and the ring on the flipped digit are drawn over the screenshots. Every number
on screen, with its source, is in [`docs/broll.json`](docs/broll.json). The header's "FEED LIVE" is the app's live feed status;
the slip under the black REPLAY banner is the recorded minute.

| Guard — the refusal | Tape — the night's overpay | Verify — a mainnet receipt |
|---|---|---|
| <a href="docs/screens/guard-refused.png"><img src="docs/screens/guard-refused.png" alt="Guard: replay of MSTRx at 05:06 UTC, fair price $62.32 from 55 eligible venues; the $5,000 quote is stamped REFUSED, $36.82 above fair; the ruler shows the premium (+74.2 bps) past the line (63.0)."></a> | <a href="docs/screens/tape.png"><img src="docs/screens/tape.png" alt="Tape: what Solana buyers paid while NYSE was closed — 180 trades flagged beyond the tape line, $2.69 beyond the line, $192.25 above the fair price; a strip of GOOGLx buys stamped WOULD REFUSE."></a> | <a href="docs/screens/verify-pass.png"><img src="docs/screens/verify-pass.png" alt="Verify: the refusal receipt T2 read from Solana mainnet, stamped PASS, with all 13 checks listed and passing."></a> |

## 🏗️ Architecture

<a href="docs/architecture.png"><img src="docs/architecture.png" alt="Anatomy of a refusal: a real Solana mainnet receipt (MSTRx, premium 33.17 bps past a 20.00 bps policy cap, stamped REFUSED) and the code path that produced it, from CoinGecko and Jupiter to the receipt verifier." width="100%"></a>

Drawn from the code in this repository ([`docs/architecture.html`](docs/architecture.html)). In the lower half, dashed boxes
are external services and every other box names a real file, function, table or endpoint; every receipt number on the two
slips at the top comes from [`fixtures/receipts.json`](fixtures/receipts.json). The top slip is the on-chain refusal receipt
T2 ($50 buy), not the recorded $5,000 replay in the hero above. The collector records on a home machine (a Mac), not a cloud
host; the web app runs on Vercel and Postgres on Neon.

Powered by [CoinGecko API](https://www.coingecko.com/en/api).
