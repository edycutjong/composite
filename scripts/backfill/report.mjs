// analysis.json + run.json → build/docs/BACKFILL.md (evidence; numbers only from the analysis).
import fs from 'node:fs'; import path from 'node:path';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const A = JSON.parse(fs.readFileSync(path.join(DIR, 'analysis.json'), 'utf8'));
const R = fs.existsSync(path.join(DIR, 'run.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'run.json'), 'utf8')) : {};
const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const n = (x) => (x == null ? '–' : Number(x).toLocaleString('en-US'));
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
const ids = Object.keys(A).sort((a, b) => (CORE.includes(b) - CORE.includes(a)) || a.localeCompare(b));
const coreDis = CORE.reduce((s, id) => s + (A[id]?.dislocation_hours ?? 0), 0);
let md = `# WP-1 backfill — is there a weekend price problem on Solana? (Day-0 test)

**Read-only historical study, run ${R.started_at ?? '2026-12-11'} → ${R.finished_at ?? '(in progress)'} UTC.** Labelled
**aggregate-referenced, coarse** wherever shown: the reference here is CoinGecko's hourly \`/rwas/{id}/market_chart\`
(\`tokenized_prices\`), which *includes* Solana venues, so premiums are understated relative to Composite's leave-Solana-out
reference. The live product uses its own minute-level reference; this file only asks whether the problem exists.

## Method
- Windows: weekend-dark = Sat 01:00 → Mon 09:00 UTC, the four weekends starting 14, 21, 28 Nov and 5 Dec 2026 (56 h each).
- Trades: \`/onchain/networks/solana/tokens/{mint}/trades/range\`, one query per hour, newest first, ≤ 3 pages (300 prints each)
  per hour for the 4 core stocks' xStock mint and 1 page for the other 6. A full last page means the hour's count is a lower
  bound, so **counts below are sampled counts, not totals**.
- Buys only (\`to_token_address\` = the stock mint, never \`kind\`), USDC-paired only, one print per \`tx_hash\`.
- Price per share = USDC amount × CoinGecko USDC/USD (hourly) ÷ (stock amount × Token-2022 scaled-UI multiplier in force at
  the print's time, read from the mint account). Prints > 20 % from the reference are excluded.
- Premium = price ÷ hourly reference (linear between hourly points) − 1, in bps.
- Pre-registered thresholds (build-plan WP-1): **level** = median weekend-dark buy premium; **dislocation hour** = an hour (≥ 5
  sampled buys) whose median premium exceeds the stock's weekend median of hourly medians by ≥ 25 bps. GO = ≥ 5 dislocation
  hours; RE-SCOPE = 1–4, or 0 with level ≥ 20 bps; DROP-CANDIDATE = 0 and level < 20 bps.

## Results
| Stock | Sampled USDC buys | Distinct buyer wallets (sampled) | Level (median, bps) | $ on $5,000 | p10 / p90 (bps) | Buy size p50 / p90 ($) | Hours with ≥ 5 buys | Dislocation hours | Verdict |
|---|---|---|---|---|---|---|---|---|---|
`;
for (const id of ids) {
  const r = A[id];
  md += `| ${id}${CORE.includes(id) ? ' (core)' : ''} | ${n(r.buys_usdc_sampled)} | ${n(r.distinct_buyers_sampled)} | ${f(r.level_bps)} | ${f(r.level_usd_on_5k, 2)} | ${f(r.prem_p10)} / ${f(r.prem_p90)} | ${f(r.size_usd_p50, 0)} / ${f(r.size_usd_p90, 0)} | ${r.hours_with_5plus_buys} | ${r.dislocation_hours} | ${r.verdict} |\n`;
}
md += `\nCore stocks combined: **${coreDis} dislocation hours** → overall verdict **${coreDis >= 5 ? 'GO' : coreDis >= 1 ? 'RE-SCOPE' : 'see per-stock levels'}** (the per-stock rule applied to the sum of the 4 core stocks).\n\n## Worst dislocation hours (core stocks)\n| Stock | Hour (UTC) | Hourly median premium (bps) | Sampled buys |\n|---|---|---|---|\n`;
for (const id of CORE) for (const h of A[id]?.worst_hours ?? []) md += `| ${id} | ${h.h.slice(0, 16).replace('T', ' ')} | ${f(h.med)} | ${h.n} |\n`;
md += `\n## Per-weekend level (median bps)\n| Stock | ${['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05'].join(' | ')} |\n|---|---|---|---|---|\n`;
for (const id of ids) md += `| ${id} | ${['2026-11-14', '2026-11-21', '2026-11-28', '2026-12-05'].map((w) => f(A[id].per_weekend_level?.[w])).join(' | ')} |\n`;
md += `\n## Limits
- The reference is hourly and includes Solana venues: a premium that persists for an hour on Solana partly moves the reference with it.
- Sampling: ≤ 300–900 prints per hour; in busy hours the sample is the newest prints of the hour.
- Prints on proprietary AMMs that CoinGecko's trade feed does not index (see \`docs/DX-LOG.md\` #4) are not in the sample.
- "Distinct buyer wallets" counts \`tx_from_address\`; bots and routers count as wallets.
- Not computed: gap-closure attribution (needs minute data; the live tape does it).

Credits: ${R.calls ?? '–'} calls in the final run (cap ${R.cap ?? '–'}); \`/key\` used ${R.key_before ?? '–'} → ${R.key_after ?? '–'} (shared key, lagging counter).
`;
const outPath = path.resolve(DIR, '../../docs/BACKFILL.md');
fs.writeFileSync(outPath, md);
console.log('wrote', outPath);
