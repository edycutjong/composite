// analysis.json + run.json → docs/BACKFILL.md (evidence; numbers only from the analysis).
import fs from 'node:fs'; import path from 'node:path';
const DIR = path.dirname(new URL(import.meta.url).pathname);
const A = JSON.parse(fs.readFileSync(path.join(DIR, 'analysis.json'), 'utf8'));
const R = fs.existsSync(path.join(DIR, 'run.json')) ? JSON.parse(fs.readFileSync(path.join(DIR, 'run.json'), 'utf8')) : {};
const f = (x, d = 1) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const n = (x) => (x == null ? '–' : Number(x).toLocaleString('en-US'));
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
const ids = Object.keys(A).sort((a, b) => (CORE.includes(b) - CORE.includes(a)) || a.localeCompare(b));
const coreDis = CORE.reduce((s, id) => s + (A[id]?.dislocation_hours ?? 0), 0);
let md = `# Historical backfill — is there a weekend price problem on Solana? (Day-0 test)

**Read-only historical study, run ${R.started_at ?? '2026-12-11'} → ${R.finished_at ?? '(in progress)'} UTC.** Labelled
**aggregate-referenced, coarse** wherever shown: the reference here is CoinGecko's hourly \`/rwas/{id}/market_chart\`
(\`tokenized_prices\`). We assume it includes Solana venues (it aggregates the tickers CoinGecko tracks for the RWA, and Solana
pools are among them; the docs don't state the composition), so premiums are likely understated relative to Composite's
leave-Solana-out reference. The live product uses its own minute-level reference; this file only asks whether the problem exists.

## Method
- Windows: weekend-dark = Sat 01:00 → Mon 09:00 UTC, the four weekends starting 14, 21, 28 Nov and 5 Dec 2026 (56 h each).
- Trades: \`/onchain/networks/solana/tokens/{mint}/trades/range\`, one query per hour, newest first, ≤ 3 pages (300 prints each)
  per hour for the 4 core stocks' xStock mint and 1 page for the other 6. A full last page means the hour's count is a lower
  bound, so **counts below are sampled counts, not totals**.
- Buys only (\`to_token_address\` = the stock mint, never \`kind\`), USDC-paired only, one print per \`tx_hash\`.
- Price per share = USDC amount × CoinGecko USDC/USD (hourly) ÷ (stock amount × Token-2022 scaled-UI multiplier). The multiplier
  is read from the mint account: the pending value after its effective timestamp, otherwise the mint's current value. Earlier
  multiplier history is not on the mint, so weekends before a stock's last change assume the current value (NVDAx's 2 Dec change
  was +11 bps; MSFTx changed 19 Nov). Prints > 20 % from the reference are excluded.
- Premium = price ÷ hourly reference (linear between hourly points) − 1, in bps.
- Thresholds fixed before the data was read: **level** = median weekend-dark buy premium; **dislocation hour** = an hour whose
  median buy premium exceeds the stock's weekend median by ≥ 25 bps; GO = ≥ 5 dislocation hours, RE-SCOPE = 1–4 or 0 with
  level ≥ 20 bps, DROP-CANDIDATE = 0 and level < 20 bps. Fixed at implementation: only hours with ≥ 5 sampled
  buys count; the weekend median is the median of hourly medians pooled over the four weekends; the overall verdict applies the
  rule to the sum of the 4 core stocks. Sensitivity: with the baseline = the level instead, the core stocks have
  ${CORE.reduce((t, id) => t + (A[id]?.dislocation_hours_baseline_level ?? 0), 0)} dislocation hours.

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
- The reference is hourly and (we assume) includes Solana venues: a premium that persists for an hour on Solana partly moves the reference with it.
- Sampling: ≤ 300–900 prints per hour, newest first. NVDAx printed 45,000 times in the last 4.5 h of the 14 Nov window alone (Mon 16 Nov 04:31–09:00 UTC:
  about 3–4k an hour, 26k in the 08:00 hour; a discarded run), so in busy hours the sample is the hour's last minutes, close to
  the next hourly reference point.
- Non-USDC-paired buys (SOL and other pairs) are excluded: ${Math.round(Math.min(...Object.values(A).map((r) => r.other_pair_buy_share)) * 1000) / 10}–${Math.round(Math.max(...Object.values(A).map((r) => r.other_pair_buy_share)) * 1000) / 10} % of buy prints per stock (MSTR ${Math.round(A['microstrategy'].other_pair_buy_share * 1000) / 10} %; its deepest pool is MSTRx/SOL).
- Prints on proprietary AMMs that CoinGecko's trade feed does not index (see \`docs/DX-LOG.md\` #4) are not in the sample.
- "Distinct buyer wallets" counts \`tx_from_address\`; bots and routers count as wallets.
- Not computed: gap-closure attribution (needs minute data; planned for the live tape).

Calls: ${R.calls ?? '–'} CoinGecko calls in the final run (cap ${R.cap ?? '–'}); \`/key\` used ${R.key_before ?? '–'} → ${R.key_after ?? '–'} over the run
(the key is shared and the counter lags, so this is not a credits-per-call measurement).
Earlier attempts on the same day: one with backward paging over the whole window (171 calls; discarded because a 150-page cap
covered only the window's last 4.5 hours, a biased sample) and one sequential stratified run (357 logged calls plus one job killed
mid-way; its two finished NVDA jobs are reused above). Backfill total ≈ 3.6k logged calls (3,066 + 171 + 357) plus that unlogged
killed job, under the 11k-call backfill cap (the final run's cap, 10,264, was 11k minus the earlier spend).

Reproduce: needs a CoinGecko key with Analyst-plan access (\`/trades/range\`). Run \`pnpm tsx scripts/backfill/mintmeta.ts\` (mint
decimals + multipliers read on-chain, USDC/USD chart), then \`COINGECKO_API_KEY=… PRIMARY_ONLY=1 node scripts/backfill/backfill.mjs\`
(≈ 3.4k calls from a clean checkout), \`node scripts/backfill/analyze.mjs\` and \`node scripts/backfill/report.mjs\`. Raw pages go to
\`scripts/backfill/raw/\` (git-ignored, ~150 MB). \`market_chart?days=31\` is relative to the run time, so after 15 Dec 01:00 UTC
it no longer covers the 14 Nov weekend. The analysis output this file was generated from is committed as
\`docs/backfill-analysis.json\`.
`;
const outPath = path.resolve(DIR, '../../docs/BACKFILL.md');
fs.writeFileSync(outPath, md);
console.log('wrote', outPath);
