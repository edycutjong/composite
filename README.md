<div align="center">
  <img src="docs/assets/icon-animated.svg" alt="Composite icon" width="144">
  <h1>Composite 🧾</h1>
  <p><em>One fair price per tokenized stock while NYSE sleeps — built from CoinGecko's cross-venue RWA tickers with every Solana venue left out — and a Solana swap that refuses to trade through it.</em></p>
  <img src="docs/assets/readme-hero-animated.svg" alt="Composite refuses a Solana swap that would trade through the fair price. The quote's premium bar crosses the line; the slip is stamped REFUSED in oxblood instead of FILL ARMED in verdigris." width="100%">

  <br/>

  [![Live Demo](https://img.shields.io/badge/🚀_Live-Demo-0f766e?style=for-the-badge)](https://composite.edycu.dev)
  [![Demo Video](https://img.shields.io/badge/▶_Demo-Video_(3_min)-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/IlsNm-Flh5c)
  [![Verify a mainnet receipt](https://img.shields.io/badge/⛓️_Verify-Mainnet_receipt-14532d?style=for-the-badge)](https://composite.edycu.dev/verify)
  [![Pitch deck](https://img.shields.io/badge/🎞️_Pitch-12_slides-1b1a17?style=for-the-badge)](https://composite.edycu.dev/pitch)
  [![Judge's guide](https://img.shields.io/badge/🧭_Judge%27s_guide-60--second_path-8e1b1b?style=for-the-badge)](https://composite.edycu.dev/judge)
  [![X Post](https://img.shields.io/badge/𝕏_Launch-Post-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/edycutjong/status/2132405973981749530)
  [![dev.to](https://img.shields.io/badge/DEV-Write--up-0A0A0A?style=for-the-badge&logo=devdotto&logoColor=white)](https://dev.to/edycutjong/a-solana-pool-cant-vouch-for-itself-a-fair-price-guard-for-tokenized-stocks-while-nyse-sleeps-45p8)
  [![Built for Long Tail](https://img.shields.io/badge/Superteam_Earn-Long_Tail_×_CoinGecko-7c2d12?style=for-the-badge)](https://superteam.fun/earn/hackathon/long-tail/)
  [![Track](https://img.shields.io/badge/🏁_Track-Trading_%26_Financial_Markets-b45309?style=for-the-badge)](https://superteam.fun/earn/hackathon/long-tail/)

  <br/>

  ![Next.js](https://img.shields.io/badge/Next.js-black?style=flat&logo=next.js)
  ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
  ![Solana](https://img.shields.io/badge/Solana-mainnet-9945FF?style=flat&logo=solana&logoColor=white)
  ![CoinGecko](https://img.shields.io/badge/CoinGecko_API-8DC63F?style=flat&logo=coingecko&logoColor=white)
  ![Jupiter](https://img.shields.io/badge/Jupiter-swap_API-c7f284?style=flat)
  ![Postgres](https://img.shields.io/badge/Postgres-Neon-4169E1?style=flat&logo=postgresql&logoColor=white)
  [![License](https://img.shields.io/badge/License-MIT-yellow)](LICENSE)
  [![CI](https://github.com/edycutjong/composite/actions/workflows/ci.yml/badge.svg)](https://github.com/edycutjong/composite/actions/workflows/ci.yml)
  [![CodeQL](https://github.com/edycutjong/composite/actions/workflows/codeql.yml/badge.svg)](https://github.com/edycutjong/composite/actions/workflows/codeql.yml)
  [![Release](https://img.shields.io/github/v/release/edycutjong/composite?sort=semver)](https://github.com/edycutjong/composite/releases/latest)

</div>

---

**No wallet is needed to see any of it.** The Guard, the Tape and the Verify page are read-only; a wallet is only used if you choose to sign a swap.

## 📸 See it in Action

<a href="https://composite.edycu.dev"><img src="docs/broll.gif" alt="The live Composite app, 11.7 seconds, looping. NYSE is closed, Solana isn't: the Guard replays a recorded MSTRx $5,000 buy and stamps it REFUSED, $36.82 above fair and 11.19 bps past its line, marked on the app's ruler. A different, smaller refusal already on Solana mainnet re-derives 13 of 13 checks on /verify; a local copy with one memo digit flipped fails 10 of 13. The same size 11.5 hours later, on a cheaper live quote, is FILL ARMED." width="100%"></a>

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

The Tape still is a snapshot of the report through 2026-12-12 07:11 UTC (see [Measured results](#-engineering-rigor)).

## 💡 The Problem & Solution

### The Problem
Tokenized US stocks trade on Solana around the clock, but their reference market has a regular session of 6.5 hours on weekdays.
Outside it, a Solana pool can be a thinner local market, away from the price at which the same stock trades on dozens of other
24/7 venues, and the swap button executes at whatever the pool says. Nobody shows the buyer one fair price, and no wallet refuses to
trade through it. During regular hours US equities have the NBBO and the order-protection rule (Reg NMS Rule 611); neither applies
off-session, and we did not find an onchain-stock swap interface that compares its own route with a cross-venue reference.

### The Solution
Composite builds that reference and enforces it, for four stocks (NVDAx, TSLAx, MSTRx, GOOGLx; chosen by the Day-0 kill test,
[`docs/KILL-TEST-RESULT.md`](docs/KILL-TEST-RESULT.md)):

1. **Fair price.** Every fresh CoinGecko ticker for the stock's tokenized versions (CEX and DEX) plus the published perp indices, with stale,
   anomalous and outlier rows quarantined, **every Solana-hosted venue left out** (a Solana pool must not validate itself), and a
   weighted median with a dispersion band. Each constituent is listed on the Guard page. It is an NBBO-*style* reference (a weighted median of
   last prices and perp indices, not a best bid and offer), and the app says so.
2. **Guard.** Take a real Jupiter quote at your size, convert it to an effective USD price per share, and compute the premium over fair in
   bps. The swap is armed (`FILL`) only if the premium is inside the reference's own uncertainty + its latest move + the route's
   calibrated *usual* cost + your tolerance; otherwise it refuses (`REFUSE:USUAL`, `REFUSE:POLICY`, `STALE`, `NO_REFERENCE`) with the reason and the dollar cost of the gap.
3. **Receipts.** Both outcomes can be written to Solana as a Memo that hashes the decision and the snapshot it came from. `/verify`
   re-derives every check from the chain and the stored snapshot, so a refusal is evidence, not a claim.
4. **Tape.** The same engine replays every Solana buy of the four stocks since NYSE closed Friday and reports what buyers paid, and
   what a guard at the usual line would have flagged.

Everything was built in this hackathon: the first commit in this repository is 2026-12-12 03:06 WIB (2026-12-11 20:06 UTC), after the listing's 1 Dec start, and the raw
capture it is calibrated on started at 2026-12-11 20:03 UTC. There is no pre-existing project underneath.

## 🏗️ Architecture & Tech Stack

<a href="docs/architecture.png"><img src="docs/architecture.png" alt="Anatomy of a refusal: a real Solana mainnet receipt (MSTRx, premium 33.17 bps past a 20.00 bps policy cap, stamped REFUSED) and the code path that produced it, from CoinGecko and Jupiter to the receipt verifier." width="100%"></a>

Drawn from the code in this repository ([`docs/architecture.html`](docs/architecture.html)). In the lower half, dashed boxes
are external services and every other box names a real file, function, table or endpoint; every receipt number on the two
slips at the top comes from [`fixtures/receipts.json`](fixtures/receipts.json). The top slip is the on-chain refusal receipt
T2 ($50 buy), not the recorded $5,000 replay in the hero above. The collector records on a home machine (a Mac), not a cloud
host; the web app runs on Vercel and Postgres on Neon. A text version with a Mermaid data-flow diagram, the data model and the
decision rules is in [`ARCHITECTURE.md`](ARCHITECTURE.md).

| Layer | What | Where |
|---|---|---|
| Collector | the only CoinGecko caller: every minute, all ticker pages + perp indices + RWA aggregate, raw pages stored gzip, then derived into snapshots | `apps/collector/raw-capture.mjs`, `apps/collector/src/` |
| Engine | pure functions: reference, regime, calibration, tape; frozen parameters (`params-v1.0-202612120503`) | `packages/engine/` |
| Guard | Jupiter quote → effective price → verdict → locked min-out; Memo encode/decode; receipt verifier | `packages/guard/` |
| Web app | Next.js: Guard, Tape, Verify and `/api/*`; reads Postgres, never calls CoinGecko | `apps/web/` |
| Store | Postgres (Neon): snapshots, quotes, Solana trades, call and key logs | `apps/collector/sql/001_init.sql` |
| Proof | mainnet receipts, frozen offline fixtures, reports | `fixtures/`, `docs/` |

## 🏆 How Coingecko API is used

CoinGecko is the engine: without its cross-venue tickers there is nothing to guard against, because a swap UI would compare a Solana pool with
itself. Every call below is in this repository; only the collector (and the Day-0 and backfill scripts) call CoinGecko, so the deployed web
app holds no CoinGecko key and the browser never sees one.

| CoinGecko endpoint | What Composite does with it | Code |
|---|---|---|
| `GET /rwas/{id}/tickers` (`order=last_traded_at_desc`, `dex_pair_format=contract_address`, `depth=true`, paged) | the reference: every fresh ticker for every tokenized version of the stock, with CoinGecko's stale and anomaly flags; Solana-hosted venues are identified by mint and excluded | `apps/collector/raw-capture.mjs`, `packages/engine/src/reference.ts` |
| `GET /derivatives?rwa_ids=` | perp-index constituents of the reference, freshness-filtered and class-capped | `raw-capture.mjs`, `packages/engine/src/reference.ts` |
| `GET /rwas/markets` | CoinGecko's own aggregate, shown beside ours so the difference is public | `apps/collector/raw-capture.mjs` (call), `apps/collector/src/main.ts` (stored), `apps/web/lib/server/core.ts` (shown from the database) |
| `GET /rwas/{id}?tokens=true` | stock → token map and the case-correct Solana mint | `scripts/kill_test.ts`, `scripts/backfill/mintmeta.ts` |
| `GET /rwas/{id}/market_chart` | hourly series for the aggregate-referenced backfill study | `scripts/backfill/backfill.mjs` |
| `GET /onchain/networks/solana/tokens/{mint}/trades` (polled by the collector); `…/trades/range` (backfill only) | the Tape: every Solana trade of the stock's mints, replayed against the snapshot of its minute | `apps/collector/raw-capture.mjs` (`/trades`), normalised by `apps/collector/src/trades.ts`; `scripts/backfill/backfill.mjs` (`/trades/range`) |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | pool set and reserves per stock (route context, kill-test liquidity gate) | `scripts/kill_test.ts` |
| `GET /simple/price`, `GET /coins/usd-coin/market_chart` | USDC/USD stored with every tick and used to re-price USDC-paired trades (never assumed to be 1.0000) | `apps/collector/raw-capture.mjs`, `scripts/backfill/mintmeta.ts` |
| `GET /key` | credit accounting; the collector stops itself before it can exhaust the key it shares | `apps/collector/raw-capture.mjs` |

What we found while using it (verified, with the check for each) is in [`docs/DX-REPORT.md`](docs/DX-REPORT.md). Two findings changed the maths:
the trades feed ignores the Token-2022 scaled-UI multiplier (NVDAx reads about 28 bps dear without correcting it), and its USD price
valued USDC at $1.0036 against CoinGecko's own USDC/USD of 0.9997 on the same minute, so the Tape re-prices USDC-paired prints from the amounts.

**CoinGecko's tokenized price is already an aggregate** (`/rwas/markets`). Composite's contribution is the leave-Solana-out reference, the
dispersion band, the refusal and the tape, and the Guard shows CoinGecko's aggregate next to its own.

[Powered by CoinGecko API](https://www.coingecko.com/en/api) — shown on the Guard, Tape and Verify pages and in the reports.

## ⛓️ How Solana is used

Composite uses real Solana mainnet, not a simulation of it. Every transaction is built by `packages/guard`. **No server holds a key or signs.** Browser code only asks the user's own wallet to sign (`apps/web/components/Guard.tsx`). The only code that signs with a key file is `scripts/prepare_receipts.ts --send`, which reads a keypair the human supplies, in a terminal, behind `COMPOSITE_HUMAN_SIGNER=yes`; `scripts/kill_test.ts` also signs one throwaway, unfunded, never-sent key to measure transaction size. Nothing here funds a wallet.

- **Jupiter swap, guarded.** The Guard gets a real Jupiter `/quote` (USDC → the stock's Token-2022 xStocks mint) and `/swap-instructions` and
  judges the quote before anything is signed. On `FILL`, the verdict's own line is written into the transaction as Jupiter's min-out/slippage so the
  chain itself enforces "never worse than the line"; the web app re-quotes and re-judges when it builds the transaction and refuses unless the verdict is still `FILL`, and the command-line signer (`scripts/prepare_receipts.ts --send`) additionally refuses if the re-quote drifted by more than 10 bps from the one shown.
- **Memo receipt.** One Memo-program instruction (`composite:v1|side|mint|snapshot_sha256|verdict|decision16`, about 150 bytes) is added to the same transaction
  as the swap (T1), or sent alone for a refusal (T2). It commits to the snapshot the decision used and to the decision.
- **Token-2022 scaled-UI amounts.** xStocks mints carry a multiplier; the engine reads it from the mint account with `getAccountInfo` and applies it to every price.
- **Verification from the chain.** `/api/verify/{sig}` fetches the transaction with `getTransaction`, parses the swap and memo, loads the stored snapshot,
  re-runs the decision and checks every link (17 checks for a fill, 13 for a refusal). Tampering with one memo digit fails it.
- **Simulation.** Unsigned transactions are checked with `simulateTransaction` before a human is asked to sign.

**Two real mainnet transactions, signed by a human on 2026-12-12 (finalized, no error):**

| | What | Signature | Decision in the memo |
|---|---|---|---|
| T1 | $5 USDC → NVDAx, swap + memo in one transaction, `FILL` | [`9skkRGFE…PbWnL`](https://solscan.io/tx/9skkRGFE8C7ERSMDwg8SGmUZpR1UX2AF3kg7RJAnGERBypkBhzJHqeaR5WyABhFof3BoC19D7TNDppC271PbWnL) | premium −2.40 bps against a 25.17 bps line (snapshot 05:29 UTC); 3,907,532 raw NVDAx received for 5,000,000 raw USDC |
| T2 | memo only, $50 MSTRx buy, `REFUSE:POLICY` | [`4GduwxDK…dg55`](https://solscan.io/tx/4GduwxDKYzH1PJ7Lcj7LBBUqQne9jEPykicr8u4n9oqUHvYWs3nnermorYNUBtarxbSrw6kHforu3se8kfQjdg55) | premium 33.17 bps over a 20.00 bps cap (the usual line was 50.11) |

Full signatures, memo text, hashes and slots are in [`fixtures/receipts.json`](fixtures/receipts.json). Re-check them yourself on the
[`/verify`](https://composite.edycu.dev/verify) page, or offline with `pnpm tsx scripts/verify_fixtures.ts` (below).

**Honest gap:** the in-app wallet button ("Sign & swap", "Publish receipt") is built and simulated server-side, but both mainnet transactions above were
signed by a human with `scripts/prepare_receipts.ts --send` (a local keypair, in a terminal), not through the web wallet button. It has not yet been exercised in the browser by a human signature.

## 📊 Engineering Rigor

All figures are printed by a script in this repository; the script is named beside each one.

| What | Result | Source |
|---|---|---|
| Unit and property tests | 163 vitest tests, all passing | `pnpm test` |
| Day-0 kill test (NYSE closed, 21:00:49 UTC Fri) | decided test 10/10 stocks, binding gate 10/10, swap + memo fits in 860 of 1,232 bytes | [`docs/KILL-TEST-RESULT.md`](docs/KILL-TEST-RESULT.md) |
| Calibration window | 240/240 minutes (Sat 01:00–05:00 UTC), parameters frozen at `params-v1.0-202612120503` before any result was reported | [`docs/CALIBRATION.md`](docs/CALIBRATION.md) |
| Offline verifier, network denied | 16/16 snapshot hashes re-derived; T1 17/17, T2 13/13 | `pnpm tsx scripts/verify_fixtures.ts` |
| Guard latency (live Jupiter quote, 30 calls) | p50 83 ms, p95 147 ms (one machine, one evening) | [`docs/BENCH.md`](docs/BENCH.md) |
| Snapshot build from one raw tick | p50 7.4 ms, p95 10.8 ms | [`docs/BENCH.md`](docs/BENCH.md) |
| `/api/verify` of a mainnet receipt | p50 0.73–0.82 s | [`docs/BENCH.md`](docs/BENCH.md) |

### Measured results — the Tape (a snapshot)

[`docs/TAPE.md`](docs/TAPE.md) was generated at 2026-12-12 07:11 UTC, from data through that minute; the window runs to Mon 14 Dec 14:30 UTC (the NYSE open) and the report is
re-run at the end of it. Out of sample means the calibration window (Sat 01:00–05:00 UTC) is excluded; it is not "strictly later".

- 3,630 Solana buys of the four stocks; 3,419 were quiet (the reference was not moving by more than its own uncertainty), and 3,325 of those had a calibrated usual-cost line.
- **180 of the 3,325 lined quiet buys (5.4 %) were beyond the line**, by **$2.69** in total. Those trades executed; the Tape stamps them WOULD REFUSE, never REFUSED.
- Quiet buyers paid **$192.25 above the composite fair price** gross ($166.14 net of buys below fair) on $250,802.54 of quiet volume; median gross premium +4.48 bps.
- Against our own spot-only median (`P_spot`, perp indices left out) the premium is larger for some stocks, for example TSLAx p50 +7.27 bps versus +4.32 bps against the composite, which also uses perp indices. We do not claim which series is "right"; both are in the report.
- Day-0 backfill (aggregate-referenced, coarse, sampled counts): the four core stocks had 63 dislocation hours over four weekends ([`docs/BACKFILL.md`](docs/BACKFILL.md)).

### Attacks defeated

| Control | Why it is load-bearing | Test |
|---|---|---|
| Quote beyond the usual line → `REFUSE:USUAL` with the dollar gap | the core promise | `packages/guard/test/guard.test.ts:42` |
| Whenever the verdict is `FILL`, every precondition held (1,000 random cases) | a fill can never skip a gate | `guard.test.ts:118` |
| The worst price the locked min-out allows never exceeds the line (1,000 random fills) | the chain enforces the line, not just the UI | `guard.test.ts:334` |
| Quote older than 30 s → `STALE` | a stale quote cannot be armed | `guard.test.ts:213` |
| Snapshot derived under other parameters than the calibration → refuse | no retuning after seeing results | `guard.test.ts:222` |
| Perp share above the 33 % class cap → refuse | perps cannot dominate the reference | `guard.test.ts:217` |
| Token-2022 multiplier applied; USDC/USD never assumed to be 1.0000 | removes the two unit errors found in the DX log | `guard.test.ts:79`, `guard.test.ts:85` |
| Receipt memo / snapshot hash re-derives; tampering fails | a receipt cannot be forged or edited | `guard.test.ts:283` (consistent passes), `:328` (tampered inputs fail), `scripts/verify_fixtures.ts` |
| Pruned RPC history falls back to a history RPC, then to a bundled copy, and says which | `/verify` stays up (found the day it broke) | `guard.test.ts:365` |

### Honest limits (9)

1. Overnight, the reference is made of 24/7 venues only, not NYSE. If all of them drift together, Composite cannot see it.
2. The Tape is a snapshot (07:11 UTC Saturday) until the window closes; its three figures will change and the README numbers are re-checked then.
3. Tape precision is bounded by the trade poll, 60 s snapshots, CoinGecko's own ticker lag and venue timestamps (reference age over the first recorded hour, 20:03–21:03 UTC: p50 160–184 s, [`docs/KILL-TEST-RESULT.md`](docs/KILL-TEST-RESULT.md)); the usual-cost line was calibrated on one four-hour window and may not hold on other nights.
4. Five proprietary-AMM route venues Jupiter uses never appear as pools in CoinGecko's trades feed ([`docs/DX-REPORT.md`](docs/DX-REPORT.md)), so the Tape cannot see trades through them.
5. A perp venue's `index` carries no timestamp, and several perp venues may share an oracle; perps are freshness-filtered, class-capped and never counted as independent beyond their class.
6. Which series is the fair value overnight (spot-only aggregate or the perp-index median) is not known in advance; the Guard shows both.
7. No outside users yet: the usage evidence is the two signed transactions and the recorded data, not adoption.
8. The recorder runs on a home Mac and stopped for 19.7 h on Sunday 2026-12-13, a system restart being the suspected cause ([`docs/RECORDER-GAP.md`](docs/RECORDER-GAP.md)); the calibration window and the Saturday snapshot above lie before the gap, but the final Tape run will have no data for those hours, and its `recorded_hours` figure does not subtract them, so read the gap note beside it.
9. `pnpm audit` (2026-12-14) reports 1 high and 3 critical advisories; all four sit in the dev-only test runner (`vitest` 2.x and its `vite` / `tinypool` dependencies), none in code that runs in the deployed app or the collector. The audit also lists 14 moderate and 1 low advisories; four of the moderate ones are under `@solana/web3.js > jayson`, which does run. The patched versions need a major `vitest` upgrade, which we did not land because the transitive `vite` pin would not move in the time we had; it stays open.

## 🚀 Getting Started

### Prerequisites
Node 20+, pnpm 10, and (for the full stack) a Postgres database, a Solana mainnet RPC URL and a CoinGecko Pro/Analyst API key.
**To check our claims you need none of those** — see "Verify without any keys".

### Setup
```bash
git clone https://github.com/edycutjong/composite && cd composite
pnpm install
cp .env.example .env          # every variable is documented in .env.example; never commit .env
pnpm test                     # runs offline, no keys
```

[`.env.example`](.env.example) lists each variable the code reads (`COINGECKO_API_KEY`, `DATABASE_URL`, `RPC_URL`, `RPC_TOKEN`, `JUPITER_BASE`, …). They are
server-side only; none is `NEXT_PUBLIC_*`.

### Verify without any keys
```bash
pnpm tsx scripts/verify_fixtures.ts   # re-derives 16 frozen snapshots and verifies T1 + T2 from bundled transaction data, offline
pnpm tsx scripts/verify_receipt.ts    # same receipts, against live mainnet (needs RPC_URL)
```

### Run the app against the recorded data
```bash
pnpm --filter ./apps/web dev          # http://localhost:3102 — needs DATABASE_URL (your own Postgres, schema in apps/collector/sql) and RPC_URL
pnpm guard nvidia buy 50 --live       # command-line Guard on a real Jupiter quote (needs DATABASE_URL, RPC_URL)
```
To record your own data: `pnpm capture` (raw CoinGecko pages, needs `COINGECKO_API_KEY`), then `pnpm collector` to derive snapshots into Postgres.
The deployed app is the quickest way to try it: <https://composite.edycu.dev>.

## 🧪 Testing & CI

```bash
pnpm test         # vitest: engine properties, guard decisions, receipt verification, collector parsing
pnpm typecheck    # tsc, zero errors
python3 -I scripts/check_submission_readiness.py   # README sections, secrets scan, .env.example completeness, receipts match
```

```bash
pnpm lint         # eslint
pnpm build        # Next.js production build of apps/web
```

Six GitHub Actions workflows run from `.github/workflows/`, none of them needs the collector or the live database:

| Workflow | What it does |
|---|---|
| `ci.yml` | `pnpm install --frozen-lockfile`, lint, typecheck, the vitest suite on the offline fixtures, web build |
| `codeql.yml` | CodeQL static analysis (JavaScript/TypeScript, `security-extended`), on push, PR and weekly |
| `security.yml` | gitleaks over the full history, `pnpm audit` (high/critical fail the job, the rest is reported), dependency review on PRs |
| `e2e.yml` | smoke test of the live site (`/`, `/verify`, `/tape` answer 200 with their key text) and Lighthouse CI via `@lhci/cli` |
| `release.yml` | release-please opens a release PR from Conventional Commits; merging it tags the version, writes `CHANGELOG.md` and creates the GitHub Release |
| `deploy.yml` | on a published release (or manually): `vercel deploy --prod`, recorded as a GitHub Deployment to `production`, then a post-deploy smoke test |

Dependabot (npm and GitHub Actions, weekly, grouped) is configured in `.github/dependabot.yml`. Versioning rules are in [CONTRIBUTING](.github/CONTRIBUTING.md).

## 📁 Project Structure

```
apps/collector/   raw-capture.mjs (CoinGecko recorder), src/ (deriver → Postgres), sql/
apps/web/         Next.js app: Guard, Tape, Verify, /api/*
packages/engine/  reference, regime, calibration, tape (pure)
packages/guard/   Jupiter, Memo, verdict, receipt verifier
scripts/          kill_test, backfill, tape_report, bench, verify_fixtures, check_submission_readiness
fixtures/         receipts.json (mainnet T1/T2), offline/ (frozen ticks), receipt-txs.json
docs/             KILL-TEST-RESULT, CALIBRATION, BACKFILL, TAPE, BENCH, DX-REPORT, architecture
```

## 🗺️ Roadmap

- [x] Day-0 kill test, raw capture, frozen engine, Guard, Tape, Verify, two mainnet receipts
- [x] Offline verifier, bench, architecture diagram, b-roll
- [ ] Re-run the Tape over the full weekend window (after the Mon 14 Dec NYSE open) and refresh the figures above
- [ ] First in-browser human signature through the wallet button
- [ ] Demo video
- [ ] Not built, cut by the plan: the hold-and-re-evaluate loop (Nightshift), extra stocks beyond the four

## 📽️ Demo Materials

- Live app: <https://composite.edycu.dev> (`/` Guard, `/tape`, `/verify`)
- Walkthrough GIF: [`docs/broll.gif`](docs/broll.gif); screenshots in [`docs/screens/`](docs/screens)
- Mainnet receipts: [T1](https://solscan.io/tx/9skkRGFE8C7ERSMDwg8SGmUZpR1UX2AF3kg7RJAnGERBypkBhzJHqeaR5WyABhFof3BoC19D7TNDppC271PbWnL) · [T2](https://solscan.io/tx/4GduwxDKYzH1PJ7Lcj7LBBUqQne9jEPykicr8u4n9oqUHvYWs3nnermorYNUBtarxbSrw6kHforu3se8kfQjdg55)
- Step-by-step script for a reviewer: [`DEMO.md`](DEMO.md)

## 📄 License

[MIT](LICENSE)

## 🙏 Acknowledgments

Price data: [CoinGecko API](https://www.coingecko.com/en/api). Routing: Jupiter. Tokenized stocks: xStocks (Token-2022) on Solana. Built for Superteam Earn's Long Tail hackathon.
