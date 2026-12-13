// Measured latency, nothing assumed. Two parts:
//   CPU (local, deterministic inputs from fixtures/offline): snapshot build from raw pages, and the /verify recompute core.
//   HTTP (the deployed app, sequential, from this machine): guard verdict live (real Jupiter quote), guard verdict replay
//   (stored snapshot, no quote fetch), /api/verify for a receipt.
//   tsx scripts/bench.ts [--base https://composite-sand.vercel.app] [--n 30] [--write]   (--write → docs/bench.json + docs/BENCH.md)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VenueTable } from '@composite/engine';
import { ENGINE_VERSION, loadFrozen } from '@composite/engine';
import { parseMemo, parseTxInstructions, fillOfTx, verifyReceipt } from '@composite/guard';
import { readTick } from '../apps/collector/src/derive.js';
import type { MintMeta } from '../apps/collector/src/mint.js';
import { deriveTickFull } from '../apps/collector/src/window.js';
import { guardCalib } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1]! : d; };
const BASE = opt('--base', 'https://composite-sand.vercel.app');
const N = Number(opt('--n', '30'));
const ROOT = new URL('..', import.meta.url).pathname;
const FX = path.join(ROOT, 'fixtures');
const man = JSON.parse(fs.readFileSync(path.join(FX, 'offline/manifest.json'), 'utf8'));
const venues: VenueTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/venues.json'), 'utf8'));
const receipts: any[] = JSON.parse(fs.readFileSync(path.join(FX, 'receipts.json'), 'utf8'));
const txs: Record<string, any> = JSON.parse(fs.readFileSync(path.join(FX, 'receipt-txs.json'), 'utf8'));
const frozen = loadFrozen();
const mintMeta = new Map<string, MintMeta>(Object.entries(man.mint_meta as Record<string, MintMeta>));

const pct = (xs: number[], p: number) => { const s = [...xs].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!; };
const stat = (xs: number[]) => ({ n: xs.length, p50_ms: +pct(xs, 50).toFixed(2), p95_ms: +pct(xs, 95).toFixed(2), max_ms: +Math.max(...xs).toFixed(2) });

// ── CPU 1: snapshot build (all four stocks from one raw tick, gunzip + parse included) ────────────────────────────────────
const buildMs: number[] = [];
const ticks = man.ticks.map((t: any) => path.join(FX, 'offline', t.file));
for (let rep = 0; rep < 10; rep++) for (const f of ticks) {
  const t0 = performance.now();
  const tick = readTick(f);
  deriveTickFull(tick, { venues, mints: tick.mints ?? man.mints, mintMeta }, new Map());
  buildMs.push(performance.now() - t0);
}
// ── CPU 2: the /verify recompute core (decision re-run + checks) for T1 and T2 ────────────────────────────────────────────
const verifyMs: number[] = [];
for (let rep = 0; rep < 500; rep++) for (const rec of receipts) {
  const fx = man.receipts.find((x: any) => x.signature === rec.signature);
  const tx = txs[rec.signature];
  const t0 = performance.now();
  const ixs = parseTxInstructions(tx.transaction[0]);
  const composite = ixs.memos.filter((m: any) => m.text.startsWith('composite:'));
  const memo = parseMemo(rec.memo ?? '');
  const fill = rec.kind === 'T1' && memo?.mint ? fillOfTx(tx, ixs.fee_payer, memo.mint) : null;
  const s = fx.snapshot;
  const v = verifyReceipt({
    kind: rec.kind, memo_onchain: composite[0]!.text, tx_err: tx.meta?.err ?? null,
    receipt: { memo: rec.memo, snapshot_sha256: rec.snapshot_sha256, decision16: rec.decision16, decision_canon: rec.decision_canon, verdict: rec.verdict },
    stored_snapshot_sha256: s.sha256, rederived_snapshot_sha256: s.sha256,
    recheck: { snapshot: { P: s.P, u_raw_bps: s.u_raw_bps, move_bps: s.move_bps, ts: s.ts }, prev: fx.prev, calib: guardCalib(frozen, rec.stock, rec.size_usd), quote: rec.quote },
    fill, fee_payer: ixs.fee_payer, memo_signers: composite[0]!.signers, wallet: rec.wallet, onchain_route: null,
  });
  verifyMs.push(performance.now() - t0);
  if (!v.checks.length) throw new Error('verifyReceipt returned no checks');
}

// ── HTTP: the deployed app ────────────────────────────────────────────────────────────────────────────────────────────────
async function timed(fn: () => Promise<Response>): Promise<{ ms: number; ok: boolean }> {
  const t0 = performance.now();
  try { const r = await fn(); await r.text(); return { ms: performance.now() - t0, ok: r.ok }; } catch { return { ms: performance.now() - t0, ok: false }; }
}
const post = (body: unknown) => () => fetch(`${BASE}/api/guard`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function run(label: string, fn: () => Promise<Response>) {
  const ms: number[] = []; let bad = 0;
  await fn().catch(() => null); // one warm-up (cold lambda) — reported separately
  for (let i = 0; i < N; i++) { await new Promise((r) => setTimeout(r, 700)); const r = await timed(fn); if (r.ok) ms.push(r.ms); else bad++; } // paced under the app's own 2 req/s per-IP limit
  return { label, ...(ms.length ? stat(ms) : { n: 0 }), failed: bad };
}
const http = [
  await run('guard verdict, live (real Jupiter quote, NVDAx $500)', post({ stock: 'nvidia', size_usd: 500, mode: 'live' })),
  await run('guard verdict, replay (stored snapshot, MSTRx $5,000 @ 05:06 UTC)', post({ stock: 'microstrategy', size_usd: 5000, tau_bps: 0, cap_bps: null, strict: false, mode: 'replay', at: '2026-12-12T05:06:00.000Z' })),
  await run('/api/verify (T1, chain read + stored snapshot + recompute)', () => fetch(`${BASE}/api/verify/${receipts[0].signature}`)),
  await run('/api/verify (T2)', () => fetch(`${BASE}/api/verify/${receipts[1].signature}`)),
];

const out = {
  measured_at: new Date().toISOString(), engine_version: ENGINE_VERSION, params_version: frozen?.params_version, machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores, node ${process.version}`,
  base_url: BASE, http_n_per_endpoint: N,
  cpu: { snapshot_build_from_raw_page: { ...stat(buildMs), note: `${ticks.length} frozen ticks × 10 repeats, 4 stocks per tick, includes gunzip + JSON parse` }, verify_recompute_core: { ...stat(verifyMs), note: 'T1 and T2, 500 repeats each: instruction parse + decision re-run + every check, no I/O' } },
  http,
};
console.log(JSON.stringify(out, null, 1));
if (a.includes('--write')) {
  fs.writeFileSync(path.join(ROOT, 'docs/bench.json'), JSON.stringify(out, null, 1) + '\n');
  const row = (l: string, s: any) => `| ${l} | ${s.n} | ${s.p50_ms} | ${s.p95_ms} | ${s.max_ms}${s.failed ? ` (${s.failed} failed)` : ''} |`;
  const md = `# Bench — measured, not assumed

Re-run: \`pnpm tsx scripts/bench.ts --write\` (HTTP part needs the deployed app; CPU part needs only \`fixtures/offline/\`).
Measured ${out.measured_at} on ${out.machine}; engine \`${out.engine_version}\`, params \`${out.params_version}\`.

## CPU (local, no network)

| What | n | p50 ms | p95 ms | max ms |
|---|---|---|---|---|
${row('Snapshot build from one raw tick (4 stocks; gunzip + parse + derive)', out.cpu.snapshot_build_from_raw_page)}
${row('/verify recompute core (T1 + T2: parse tx, re-run the decision, every check)', out.cpu.verify_recompute_core)}

## HTTP (deployed app ${BASE}, sequential and paced at ≈ 1.4 req/s because the app rate-limits /api/guard at 2 req/s per IP; one warm-up call excluded)

| Endpoint | n | p50 ms | p95 ms | max ms |
|---|---|---|---|---|
${http.map((h: any) => row(h.label, h)).join('\n')}

These include network round trips from this machine to Vercel (sin1) and, for the live guard, a real Jupiter quote fetch and
a database read; the replay row has no quote fetch. The numbers describe one machine on one evening, not a service level.
Snapshot build cost per minute in production = the CPU row (the collector derives all four stocks once a minute).

Powered by CoinGecko API.
`;
  fs.writeFileSync(path.join(ROOT, 'docs/BENCH.md'), md);
  console.log('wrote docs/bench.json + docs/BENCH.md');
}
