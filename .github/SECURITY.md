# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| latest release / `main` | yes |
| older releases | no |

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities. Report them privately:

- use GitHub's [private vulnerability reporting](https://github.com/edycutjong/composite/security/advisories/new) (Security, then Report a vulnerability), or
- email **edy.cu@live.com**.

You will get an acknowledgment within 48 hours and a resolution timeline after triage.
Please allow a reasonable window to patch before public disclosure.

## Scope notes

- A swap is signed in the user's own wallet.
- Dependencies are scanned on every push and weekly (CodeQL, `pnpm audit`, dependency review, gitleaks over the full history).
- Known, accepted advisories: four moderate-severity findings remain in `pnpm audit`, all transitive dependencies of `@solana/web3.js` 1.x (`jayson` pulls in older `uuid` and `stream-json`). They sit inside the JSON-RPC client internals of the SDK and are only fixable by forcing a major-version override across the SDK, which would risk breaking the RPC client the live app depends on, so they are documented rather than overridden. The CI gate fails on any high or critical advisory.
