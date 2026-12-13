// /verify in one command (the core /api/verify/{sig} will call): fetch the transaction, read its INSTRUCTIONS (memo
// from the Memo program's data, route args from the Jupiter instruction), load the stored snapshot the memo names,
// re-derive its hash from the raw pages with the frozen engine, re-run the decision from snapshot + frozen params,
// and (T1) check what the chain actually filled against min-out. Read-only; never signs.
//   tsx scripts/verify_receipt.ts [--sig <signature>] [--raw ../logs/collector] [--json]
// env: DATABASE_URL, RPC_URL/RPC_TOKEN
import fs from 'node:fs';
import path from 'node:path';
import type { VenueTable } from '@composite/engine';
import { decodeRouteArgs, historyRpcFromEnv, memoOfTx, parseMemo, rpcFromEnv, verifyReceipt, type VerifyCheck } from '@composite/guard';
import { readTick } from '../apps/collector/src/derive.js';
import { readMintMeta, type MintMeta } from '../apps/collector/src/mint.js';
import { deriveTickFull } from '../apps/collector/src/window.js';
import { db, guardCalib, loadFrozen, mintsState, rowToSnapshot } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const RAW = path.resolve(opt('--raw', '../logs/collector')!);
const ROOT = new URL('..', import.meta.url).pathname;
const receipts: any[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/receipts.json'), 'utf8'));
const only = opt('--sig');
const venues: VenueTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/venues.json'), 'utf8'));
const frozen = loadFrozen();
const r = rpcFromEnv();
const c = db();
await c.connect();
let allPass = true;
const out: unknown[] = [];
for (const rec of receipts.filter((x) => !only || x.signature === only)) {
  const memo = parseMemo(rec.memo ?? '');
  const tx = await memoOfTx(r, rec.signature, rec.kind === 'T1' ? memo?.mint : undefined, { history: historyRpcFromEnv(), bundled: JSON.parse(fs.readFileSync(new URL('../fixtures/receipt-txs.json', import.meta.url), 'utf8')) });
  const row = (await c.query('select * from snapshots where stock_id = $1 and ts_minute = $2', [rec.stock, rec.snapshot_minute])).rows[0];
  let rederived: string | null = null;
  if (row?.raw_file && fs.existsSync(path.join(RAW, row.raw_file))) {
    const tick = readTick(path.join(RAW, row.raw_file));
    const mints = tick.mints ?? mintsState(RAW);
    const mintMeta = new Map<string, MintMeta>();
    const primary = mints[rec.stock]?.primary;
    if (primary) mintMeta.set(primary, await readMintMeta(primary));
    rederived = deriveTickFull(tick, { venues, mints, mintMeta }, new Map()).snaps.find((s) => s.stock_id === rec.stock)?.sha256 ?? null;
  }
  const snap = row ? rowToSnapshot(row) : null;
  const pr = row ? (await c.query('select ref_price, ts from snapshots where stock_id = $1 and ts_minute < $2 order by ts_minute desc limit 1', [rec.stock, rec.snapshot_minute])).rows[0] : null;
  const prev = pr ? { P: pr.ref_price == null ? null : Number(pr.ref_price), ts: new Date(pr.ts).toISOString() } : null;
  const calib = guardCalib(frozen, rec.stock, rec.size_usd);
  const route = tx?.jupiter.map((d) => decodeRouteArgs({ programId: '', accounts: [], data: d }, rec.quote.inAmount, rec.quote.outAmount)).find(Boolean) ?? null;
  const v = verifyReceipt({
    kind: rec.kind, memo_onchain: tx?.memo ?? null, tx_err: tx ? tx.err : 'transaction not found',
    receipt: { memo: rec.memo, snapshot_sha256: rec.snapshot_sha256, decision16: rec.decision16, decision_canon: rec.decision_canon, verdict: rec.verdict },
    stored_snapshot_sha256: row?.sha256 ?? null, rederived_snapshot_sha256: rederived,
    recheck: snap ? { snapshot: { P: snap.P, u_raw_bps: snap.u_raw_bps, move_bps: snap.move_bps, ts: snap.ts }, prev, calib, quote: rec.quote } : null,
    fill: tx?.fill ?? null, fee_payer: tx?.signer ?? null, memo_signers: tx?.memo_signers ?? [], wallet: rec.wallet,
    onchain_route: route ? { slippage_bps: route.slippage_bps } : null,
  });
  allPass &&= v.pass;
  out.push({ kind: rec.kind, signature: rec.signature, pass: v.pass, checks: v.checks });
  if (!a.includes('--json')) {
    console.log(`\n${rec.kind} ${rec.verdict} · ${rec.stock} $${rec.size_usd} · ${rec.solscan}\n  slot ${tx?.slot ?? '–'} · ${v.pass ? 'PASS' : 'FAIL'} (${v.checks.filter((x: VerifyCheck) => x.pass).length}/${v.checks.length})`);
    for (const ch of v.checks) console.log(`  ${ch.pass ? '✓' : '✗'} ${ch.name} — ${ch.detail}`);
  }
}
await c.end();
if (a.includes('--json')) console.log(JSON.stringify(out, null, 1));
console.log(`\nverify_receipt: ${out.length} receipt(s) · ${allPass ? 'ALL PASS' : 'FAIL'} · Powered by CoinGecko API`);
process.exit(allPass && out.length ? 0 : 1);
