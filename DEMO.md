# Demo — verify Composite in five minutes

No wallet and no API key are needed for steps 1–4.

1. **Open the live app:** <https://composite-sand.vercel.app>. The **Guard** shows one fair price per stock with its constituents. Pick a stock and a size.
   The header says whether the feed is live; if the collector is paused the app switches to a labelled replay by itself.
2. **See a refusal:** on the Guard, click the chip "Replay MSTRx’s widest recorded gap at $5,000" (a recorded minute, labelled REPLAY on the page; the hero GIF shows the 2026-12-12 05:06 UTC minute, and the chip follows the latest Tape report, so the exact minute can change after the report is re-run). The slip is stamped REFUSED with its dollar gap,
   and the ruler marks the line and the premium. [`docs/screens/guard-refused.png`](docs/screens/guard-refused.png) shows it.
3. **Check a mainnet receipt:** open [`/verify`](https://composite-sand.vercel.app/verify) and click T1 (a $5 NVDAx fill) or T2 (a $50 MSTRx refusal); the result page re-derives
   17/17 and 13/13 checks from the chain and the stored snapshot. Its "Tamper one hex digit" switch shows the check failing on a tampered memo.
   Signatures: see [`fixtures/receipts.json`](fixtures/receipts.json) and the Solscan links in the README.
4. **Read the Tape:** [`/tape`](https://composite-sand.vercel.app/tape) and [`docs/TAPE.md`](docs/TAPE.md): what Solana buyers paid while NYSE was closed. The report in the repo
   is a snapshot through 2026-12-12 07:11 UTC; the live page may show a later run.
5. **Re-run it offline:** `pnpm install && pnpm tsx scripts/verify_fixtures.ts` re-derives 16 frozen snapshots and verifies T1 and T2 with the network denied
   (the exact command is in [`docs/BENCH.md`](docs/BENCH.md)).

A wallet is needed only to sign a real swap or publish a refusal receipt; that path is built and simulated but has not been exercised in the browser by a human signature yet.

[Powered by CoinGecko API](https://www.coingecko.com/en/api).
