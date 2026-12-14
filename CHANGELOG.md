# Changelog

## [1.1.0](https://github.com/edycutjong/composite/compare/v1.0.0...v1.1.0) (2026-12-14)


### Features

* **web:** pitch deck and judge guide pages ([1f7a244](https://github.com/edycutjong/composite/commit/1f7a2448d0fef689d069a1633434cbef13a38dce))


### Bug Fixes

* **security:** pin patched stream-json and uuid; read receipts without a check-then-use race ([d7b69ae](https://github.com/edycutjong/composite/commit/d7b69ae6261b1870c677837a193d2ce208231e00))
* **web:** clamp /api/tape limit instead of a 500 below the flags window; 163 tests ([46e6feb](https://github.com/edycutjong/composite/commit/46e6feb43a20f62de39afa1ecb436d8c44594b1a))
* **web:** show the pitch cover's typed lines by default, type them as an enhancement ([c7415a0](https://github.com/edycutjong/composite/commit/c7415a055176beaa8a52b0cd74a273b0439813a7))
* **web:** steady the pitch cover while fonts load ([985a0b0](https://github.com/edycutjong/composite/commit/985a0b04949e3c230edad2734e821aa7d5660cb9))

## [1.0.0](https://github.com/edycutjong/composite/compare/v0.1.0...v1.0.0) (2026-12-14)


### Features

* **collector:** deriver — raw ticks → Postgres snapshots, Jupiter quotes priced with the on-chain Token-2022 multiplier, Solana trades priced from USDC amounts ([19916c3](https://github.com/edycutjong/composite/commit/19916c309d3cdc271a285dd778cf817fffa67ff8))
* **engine:** leave-Solana-out reference v0 — venue table, identity gate, capped weighted median, u, n_eff, snapshot hash (11 tests) ([ecac4c9](https://github.com/edycutjong/composite/commit/ecac4c9ee28502f2b49783926b6ad7fcf59d1633))
* **kill-test:** 10-stock venue test, engine + pool gates, depth/early-stop probes, Jupiter slippage-0 + swap-instructions + memo size, Token-2022 multiplier ([38d02e2](https://github.com/edycutjong/composite/commit/38d02e2f98b12ec8ec578a099dac2ceaf4987b29))
* **kill-test:** re-run on recorded snapshots (reference availability, n_eff, u, ref_age, premium distribution per size) ([0145283](https://github.com/edycutjong/composite/commit/01452830f8a6f2f9ce5056f58c7a8dc32430ace4))
* **web:** app icon, apple-icon and 1200x630 social card from the hero refusal ([fa38a2a](https://github.com/edycutjong/composite/commit/fa38a2a14eea69d005ccfcdf44773bce857e9446))

## Changelog

All notable changes to this project are documented here. This file is maintained
automatically by [release-please](https://github.com/googleapis/release-please)
from [Conventional Commits](https://www.conventionalcommits.org); do not edit it by hand.
