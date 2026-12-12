<p align="center">
  <img src="docs/assets/readme-hero-animated.svg" alt="Composite — refuses a Solana swap that would trade through the fair price. The quote's premium bar crosses the line; the slip is stamped REFUSED in oxblood instead of FILL ARMED in verdigris." width="100%">
</p>

# Composite

One fair price per tokenized stock while NYSE sleeps — built from CoinGecko's cross-venue RWA tickers with every
Solana venue left out — and a Solana swap that refuses to trade through it.

Work in progress (build started 2026-12-11 20:00 UTC). Setup, the CoinGecko and Solana sections and measured results land as they
are produced; nothing here is claimed before it is measured.

## 🏗️ Architecture

<a href="docs/architecture.png"><img src="docs/architecture.png" alt="Anatomy of a refusal: a real Solana mainnet receipt (MSTRx, premium 33.17 bps past a 20.00 bps policy cap, stamped REFUSED) and the code path that produced it, from CoinGecko and Jupiter to the receipt verifier." width="100%"></a>

Drawn from the code in this repository ([`docs/architecture.html`](docs/architecture.html)). In the lower half, dashed boxes
are external services and every other box names a real file, function, table or endpoint; every receipt number on the two
slips at the top comes from [`fixtures/receipts.json`](fixtures/receipts.json). The top slip is the on-chain refusal receipt
T2 ($50 buy), not the recorded $5,000 replay in the hero above. The collector records on a home machine (a Mac), not a cloud
host; the web app runs on Vercel and Postgres on Neon.

Powered by [CoinGecko API](https://www.coingecko.com/en/api).
