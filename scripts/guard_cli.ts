// Guard CLI — the core flow in one command, from STORED data (build-plan WP4 exit):
//   tsx scripts/guard_cli.ts nvidia buy 50 [--at 2026-12-12T03:00Z] [--tau -5] [--cap 20] [--live] [--json]
// Default: the latest stored snapshot and the Jupiter quote recorded in the same minute for this size, judged at the
// moment that quote was fetched (a replay — the verdict as it was then). --live: a fresh Jupiter quote judged against
// the latest stored snapshot now (the snapshot age gate applies). Never signs, never sends.
// env: DATABASE_URL, RPC_URL/RPC_TOKEN (mint account)
import { bucketFor, loadFrozen, SIZE_BUCKETS } from '@composite/engine';
import { evaluate, quoteBuy, routeLabels, USDC_MINT, type GuardInput, type GuardResult } from '@composite/guard';
import { db, guardCalib, guardMint, loadQuotes, loadSnapshot, mintsState, rowToSnapshot } from './lib/store.js';

const a = process.argv.slice(2);
const flag = (n: string) => a.includes(n);
const opt = (n: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : undefined; };
const [stock, side, sizeArg] = a.filter((x, i) => !x.startsWith('--') && !(i > 0 && a[i - 1]!.startsWith('--') && !['--live', '--json'].includes(a[i - 1]!)));
if (!stock || side !== 'buy' || !sizeArg) { console.error('usage: guard_cli.ts <stock> buy <usd> [--at ISO] [--tau bps] [--cap bps] [--live] [--json]   (sell side is out of scope)'); process.exit(2); }
const size = Number(sizeArg);
const tau = Number(opt('--tau') ?? 0);
const cap = opt('--cap') != null ? Number(opt('--cap')) : null;
const frozen = loadFrozen();
const mint = mintsState()[stock]?.primary;
if (!mint) { console.error(`unknown stock ${stock}`); process.exit(2); }

const c = db();
await c.connect();
const at = opt('--at');
const snap = await loadSnapshot(c, stock, at ? new Date(at).toISOString() : undefined);
if (!snap) { console.error(`no stored snapshot for ${stock}${at ? ` at ${at}` : ''}`); process.exit(1); }

let res: GuardResult;
let mode: string;
let quoteInfo: { fetched_at: string; routeLabels: string[] };
const calib = guardCalib(frozen, stock, size);
if (flag('--live')) {
  const { quote, fetched_at } = await quoteBuy(mint, size);
  const now = new Date();
  quoteInfo = { fetched_at, routeLabels: routeLabels(quote) };
  const gm = await guardMint(mint, now);
  res = evaluate({ side: 'buy', size_usd: size, now, snapshot: snap, quote: { inputMint: quote.inputMint, outputMint: quote.outputMint, inAmount: quote.inAmount, outAmount: quote.outAmount, routeLabels: quoteInfo.routeLabels, fetched_at, priceImpactPct: quote.priceImpactPct }, mint: gm, usdc_usd: snap.usdc_usd ?? NaN, calib, tau_bps: tau, cap_bps: cap });
  mode = `LIVE quote ${fetched_at} vs stored snapshot ${snap.ts_minute}`;
} else {
  if (!(SIZE_BUCKETS as readonly number[]).includes(size)) { console.error(`stored quotes exist for $${SIZE_BUCKETS.join('/$')} only; use --live for $${size}`); process.exit(2); }
  const qs = await loadQuotes(c, stock, snap.ts_minute);
  const q = qs.find((x) => x.size_usd === size && x.mint === mint);
  if (!q) { console.error(`no stored $${size} quote for ${stock} at ${snap.ts_minute}`); process.exit(1); }
  quoteInfo = q;
  const now = new Date(q.fetched_at);
  const gm = await guardMint(mint, now);
  res = evaluate({ side: 'buy', size_usd: size, now, snapshot: snap, quote: q, mint: gm, usdc_usd: snap.usdc_usd ?? NaN, calib, tau_bps: tau, cap_bps: cap });
  mode = `REPLAY of the stored minute ${snap.ts_minute} (quote fetched ${q.fetched_at})`;
}

// Actions available on Solana, from recorded data: the other recorded sizes this minute, and the last 60 minutes.
const others: { size: number; premium: number | null; verdict: string }[] = [];
const gmNow = await guardMint(mint, new Date(snap.ts));
for (const q of (await loadQuotes(c, stock, snap.ts_minute)).filter((x) => x.mint === mint && x.size_usd !== size)) {
  const r = evaluate({ side: 'buy', size_usd: q.size_usd, now: new Date(q.fetched_at), snapshot: snap, quote: q, mint: gmNow, usdc_usd: snap.usdc_usd ?? NaN, calib: guardCalib(frozen, stock, q.size_usd), tau_bps: 0 });
  others.push({ size: q.size_usd, premium: r.premium_bps, verdict: r.verdict });
}
const bucket = bucketFor(size);
let inside = 0, judged = 0;
if (bucket) {
  const hist = await c.query(
    `select s.*, q.in_amount, q.out_amount, q.ts qts from snapshots s join jup_quotes q on q.stock_id = s.stock_id and q.ts_minute = s.ts_minute
     where s.stock_id = $1 and q.size_usd = $2 and q.mint = $3 and s.ts_minute > $4::timestamptz - interval '60 minutes' and s.ts_minute <= $4 and q.status = 200`,
    [stock, bucket, mint, snap.ts_minute]);
  for (const h of hist.rows) {
    const s2 = rowToSnapshot(h); // the join already selected s.* — no per-row query
    const r = evaluate({ side: 'buy', size_usd: bucket, now: new Date(h.qts), snapshot: s2, quote: { inputMint: USDC_MINT, outputMint: mint, inAmount: String(h.in_amount), outAmount: String(h.out_amount), routeLabels: [], fetched_at: new Date(h.qts).toISOString() }, mint: gmNow, usdc_usd: s2.usdc_usd ?? NaN, calib: guardCalib(frozen, stock, bucket), tau_bps: 0 });
    if (r.verdict === 'FILL' || r.verdict.startsWith('REFUSE')) { judged++; if (r.verdict === 'FILL') inside++; }
  }
}
await c.end();

if (flag('--json')) { console.log(JSON.stringify({ mode, snapshot: snap, result: res, others, last60: { inside, judged } }, null, 1)); process.exit(0); }

const f = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? '–' : x.toFixed(d));
const sg = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? '–' : `${x >= 0 ? '+' : ''}${x.toFixed(d)}`);
const usd = (x: number | null | undefined) => (x == null ? '–' : `${x < 0 ? '−' : ''}$${Math.abs(x).toFixed(2)}`);
const L = [
  `composite guard · ${stock} · buy $${size} · ${mode}`,
  `params ${calib.params_version} · engine ${snap.engine_version} · regime ${snap.regime ?? '?'}`,
  '',
  `  reference P      ${f(snap.P, 4)} USD  (spot-only ${f(snap.P_spot, 4)}, gap ${sg(snap.P && snap.P_spot ? (snap.P / snap.P_spot - 1) * 1e4 : null)} bps; CoinGecko aggregate ${f(snap.cg_aggregate, 4)})`,
  `  venues           ${snap.n_venues} non-Solana · ${snap.n_classes} classes · n_eff ${f(snap.n_eff)} · ref_age ${f(snap.ref_age_s, 0)} s · snapshot age ${res.snapshot_age_s} s`,
  `  route            ${quoteInfo.routeLabels.join(' → ') || '?'}  ·  eff ${f(res.eff, 4)} USD/share (mint-account units)`,
  `  premium          ${sg(res.premium_bps, 2)} bps  = ${usd(res.premium_usd)} on $${size}`,
  `  line L           ${f(res.L_bps)} bps = u ${f(res.u_bps)} + move ${f(res.move_bps)} + usual ${f(res.structural_bps)} [${res.structural_src}] + τ ${sg(res.tau_bps, 0)}${res.cap_bps != null ? ` · cap ${res.cap_bps}` : ''}`,
  '',
  `  VERDICT          ${res.verdict}${res.reasons.length ? `  (${res.reasons.join(', ')})` : ''}`,
];
if (res.verdict.startsWith('REFUSE')) {
  L.push(`  gap beyond line  ${sg(res.gap_bps, 2)} bps = ${usd(res.gap_usd)} on $${size}`);
  if (res.verdict === 'REFUSE:USUAL') L.push(`  would pass at    τ ${res.tau_to_pass != null ? sg(res.tau_to_pass, 0) : '> +100'} bps (accepting the dollar cost shown)`);
}
if (res.verdict === 'FILL') L.push(`  min-out          ${res.min_out} raw (slippageBps ${res.slippage_bps} written into the judged quote → reverts on-chain above the line)${res.better_than_usual ? ' · better than usual' : ''}`);
if (res.memo) L.push(`  memo             ${res.memo}`);
L.push('', '  on Solana now:');
for (const o of others) L.push(`    at $${o.size}: ${sg(o.premium, 1)} bps → ${o.verdict}`);
if (bucket) L.push(`    wait: inside the line ${inside} of the last ${judged} judged minutes ($${bucket} bucket)`);
L.push('', `  snapshot ${snap.sha256}`, '  Powered by CoinGecko API — https://www.coingecko.com/en/api');
console.log(L.join('\n'));
