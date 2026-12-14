# Architecture

How Composite is put together, drawn from the code as it stands. The illustrated version is [`docs/architecture.png`](docs/architecture.png)
([source](docs/architecture.html)); this file is the text form, with the data model and the decision rules. Every box names a real file.

## Data flow

```mermaid
flowchart LR
  CG[("CoinGecko API<br/>/rwas tickers · /derivatives · /rwas/markets<br/>/onchain trades · /key")]
  JUP[("Jupiter<br/>/quote · /swap-instructions")]
  RPC[("Solana RPC<br/>getAccountInfo · simulateTransaction · getTransaction")]

  subgraph Mac["Collector (a home Mac)"]
    RC["apps/collector/raw-capture.mjs<br/>once a minute, gzip raw pages"]
    DV["apps/collector/src/main.ts + derive.ts<br/>raw page → snapshot (frozen engine)"]
    TR["apps/collector/src/trades.ts<br/>pure normaliser (multiplier, USDC re-price), used by main.ts"]
  end

  PG[("Postgres (Neon)<br/>raw_ticks · snapshots · jup_quotes<br/>solana_trades · cg_calls · key_reads")]

  subgraph Pkgs["Pure packages"]
    EN["packages/engine<br/>reference.ts · regime.ts · calibrate.ts · tape.ts"]
    GD["packages/guard<br/>verdict.ts · jupiter.ts · solana.ts · verify.ts"]
  end

  subgraph Web["apps/web (Next.js on Vercel)"]
    G["/ Guard"]
    T["/tape"]
    V["/verify"]
    API["/api/guard · swap-tx · receipt-tx · send<br/>/api/verify/[sig] · /api/tape · /api/snapshot"]
  end

  W["User's wallet<br/>(signs; the server holds no key)"]
  CHAIN[("Solana mainnet<br/>swap + Memo receipt")]

  CG --> RC --> DV --> PG
  JUP --> RC
  DV -. normalises trades .-> TR
  DV -. uses .-> EN
  PG --> API
  JUP --> GD
  RPC --> GD
  API -. uses .-> GD
  API -. uses .-> EN
  G --> API
  T --> API
  V --> API
  API -- "unsigned tx" --> W -- "signed tx" --> API --> CHAIN
  CHAIN --> RPC
```

The web app never calls CoinGecko. It reads the snapshots the collector derived, so the deployed app holds no CoinGecko key.

## The decision, step by step

1. **Reference** (`packages/engine/src/reference.ts`). From one minute's raw CoinGecko pages: keep tickers that are fresh (`age_max_s` 300), not flagged stale or
   anomalous, above a volume floor, with a bid–ask spread under 1 %; drop outliers more than 5 % from the median; **drop every Solana-hosted venue**
   (identified by mint, case-normalised); cap one venue at max(25 %, 1/(n−1)) of the weight and the perp class at 33 %; take the weighted median (`P`) and a
   dispersion band (`u`). A spot-only median (`P_spot`) is computed alongside. The reference needs at least 3 venues, 2 classes and an effective venue count of 4 to arm a fill.
2. **Regime** (`regime.ts`). The minute is labelled after-hours, weekend-dark, pre-open (or regular), and the reference's own latest move is measured.
3. **Quote** (`packages/guard/src/jupiter.ts`). A Jupiter quote for USDC → the stock's xStocks mint at the user's size. The effective USD price per share is the
   USDC paid (re-priced with CoinGecko's USDC/USD, never 1.0000) over the shares received (multiplied by the Token-2022 multiplier read from the mint account).
4. **Verdict** (`packages/guard/src/verdict.ts`). Premium = effective ÷ `P` − 1, in bps. The line `L` = the reference's uncertainty `u` (at least a calibrated floor) + the reference's own latest move + the route's calibrated *usual* cost at that size (`structural`) + the user's tolerance τ.
   Outcomes: `FILL`; `REFUSE:USUAL` (beyond `L`); `REFUSE:POLICY` (the user's tolerance or absolute cap is stricter than `L`); `STALE` (reference, snapshot or quote too old);
   `NO_REFERENCE` (the gate above is not met). Parameters are frozen in `config/params.json` (`params-v1.0-202612120503`, loaded by `packages/engine/src/frozen.ts`; `params.ts` holds the pre-calibration defaults).
5. **Transaction** (`jupiter.ts`, `solana.ts`). On `FILL`, Jupiter's own min-out/slippage is set so the worst price the chain accepts cannot exceed `L`, and one
   Memo instruction `composite:v1|side|mint|snapshot_sha256|verdict|decision16` is added to the same v0 transaction. The server simulates it and returns it unsigned.
   The web route re-quotes and re-judges at build time and returns a conflict unless the verdict is still `FILL`; the command-line signer also refuses a re-quote that drifted by more than 10 bps (`signTimeCheck`).
6. **Receipt verification** (`packages/guard/src/verify.ts`, `apps/web/app/api/verify/[sig]/route.ts`). From a signature: read the transaction (primary RPC, then a history
   RPC, then a bundled copy — and the response says which), parse the memo and the swap, load the stored snapshot the memo names, check its hash, re-run the decision and compare.
   17 checks for a fill, 13 for a refusal.

## Data model (`apps/collector/sql/`)

| Table | One row is | Written by |
|---|---|---|
| `raw_ticks` | one raw capture file (name, tick start, record count, non-200 count) the deriver has processed | deriver |
| `snapshots` | one stock × one minute: reference `P` and `P_spot`, uncertainty, venue counts, reference age, move, CoinGecko's aggregate, USDC/USD, constituents, and a sha256 of the snapshot | deriver |
| `jup_quotes` | one recorded Jupiter quote (stock × size × minute) with its effective price and its premium over `P`, `P_spot` and CoinGecko's aggregate | deriver |
| `solana_trades` | one Solana print of a stock mint, with the multiplier and USDC re-pricing applied | deriver (`main.ts`, normalised by `trades.ts`) |
| `cg_calls` | one CoinGecko call the recorder made (endpoint, HTTP status, latency), read from the call records in each raw capture file | deriver (`main.ts`) |
| `key_reads` | one read of `/key` (used, remaining, monthly), from the raw capture file | deriver (`main.ts`) |

Later migrations add `params_log` (002), `tape_lines`, `tape_reports`, `rederivations` (003) and `decisions` (004).

## Where the raw data lives

`apps/collector/raw-capture.mjs` writes gzip pages to a directory outside this repository (it is recorded on a home Mac, not a cloud host) and the deriver
ingests them; the frozen offline subset used by `scripts/verify_fixtures.ts` is committed under [`fixtures/offline/`](fixtures/offline).

## Trust boundaries

- No server holds a private key or signs. Browser code only asks the user's own wallet to sign. The only code that signs with a key file is the command-line `scripts/prepare_receipts.ts --send` (a keypair the human supplies); `scripts/kill_test.ts` signs one throwaway, unfunded, never-sent key to measure transaction size.
- CoinGecko key, database URL and RPC credentials are server-side environment variables only (never `NEXT_PUBLIC_*`).
- The browser talks only to this app's own `/api/*`.

[Powered by CoinGecko API](https://www.coingecko.com/en/api).
