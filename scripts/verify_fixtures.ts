// OFFLINE verifier — no network, no database, no keys. From the frozen set in fixtures/offline/ it
//   1. re-derives every stored snapshot hash from the raw CoinGecko pages with the frozen engine (byte-for-byte), and
//   2. re-runs both human-signed mainnet receipts (decision, line, premium, memo, on-chain fill) from the bundled
//      confirmed transactions (fixtures/receipt-txs.json).
//   tsx scripts/verify_fixtures.ts      (proof it needs no network: run it under a network-deny sandbox, see docs/BENCH.md)
import fs from 'node:fs';
import path from 'node:path';
import type { VenueTable } from '@composite/engine';
import { ENGINE_VERSION, loadFrozen } from '@composite/engine';
import { decodeRouteArgs, parseMemo, parseTxInstructions, fillOfTx, verifyReceipt, type VerifyCheck } from '@composite/guard';
import { readTick } from '../apps/collector/src/derive.js';
import type { MintMeta } from '../apps/collector/src/mint.js';
import { deriveTickFull } from '../apps/collector/src/window.js';
import { guardCalib } from './lib/store.js';

const ROOT = new URL('..', import.meta.url).pathname;
const FX = path.join(ROOT, 'fixtures');
const man = JSON.parse(fs.readFileSync(path.join(FX, 'offline/manifest.json'), 'utf8'));
const venues: VenueTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/venues.json'), 'utf8'));
const receipts: any[] = JSON.parse(fs.readFileSync(path.join(FX, 'receipts.json'), 'utf8'));
const txs: Record<string, any> = JSON.parse(fs.readFileSync(path.join(FX, 'receipt-txs.json'), 'utf8'));
const frozen = loadFrozen();
const mintMeta = new Map<string, MintMeta>(Object.entries(man.mint_meta as Record<string, MintMeta>));
const t0 = performance.now();

let match = 0, mismatch = 0;
const rederived = new Map<string, string>(); // `${stock}@${ts_minute}` → hash
for (const t of man.ticks) {
  const tick = readTick(path.join(FX, 'offline', t.file));
  const { snaps } = deriveTickFull(tick, { venues, mints: tick.mints ?? man.mints, mintMeta }, new Map());
  for (const s of t.stored) {
    const got = snaps.find((x) => x.stock_id === s.stock_id)?.sha256 ?? null;
    if (got) rederived.set(`${s.stock_id}@${t.ts_minute}`, got);
    if (got === s.sha256) match++; else { mismatch++; console.log(`  MISMATCH ${s.stock_id} ${t.ts_minute} stored ${s.sha256.slice(0, 12)} re-derived ${got?.slice(0, 12) ?? 'none'}`); }
  }
}
console.log(`snapshots: ${match + mismatch} stored hashes re-derived from raw pages with ${man.engine_version} (running ${ENGINE_VERSION}): ${match} match, ${mismatch} mismatch`);

let allPass = mismatch === 0 && match > 0;
for (const rec of receipts) {
  const fx = man.receipts.find((x: any) => x.signature === rec.signature);
  const tx = txs[rec.signature];
  const ixs = tx ? parseTxInstructions(tx.transaction[0]) : null;
  const composite = ixs?.memos.filter((m: any) => m.text.startsWith('composite:')) ?? [];
  const memo = parseMemo(rec.memo ?? '');
  const fill = tx && ixs && rec.kind === 'T1' && memo?.mint ? fillOfTx(tx, ixs.fee_payer, memo.mint) : null;
  const route = ixs?.jupiter.map((d: string) => decodeRouteArgs({ programId: '', accounts: [], data: d }, rec.quote.inAmount, rec.quote.outAmount)).find(Boolean) ?? null;
  const snap = fx.snapshot;
  const v = verifyReceipt({
    kind: rec.kind, memo_onchain: composite.length === 1 ? composite[0]!.text : null, tx_err: tx ? (tx.meta?.err ?? null) : 'transaction not bundled',
    receipt: { memo: rec.memo, snapshot_sha256: rec.snapshot_sha256, decision16: rec.decision16, decision_canon: rec.decision_canon, verdict: rec.verdict },
    stored_snapshot_sha256: snap.sha256, rederived_snapshot_sha256: rederived.get(`${rec.stock}@${rec.snapshot_minute}`) ?? null,
    recheck: { snapshot: { P: snap.P, u_raw_bps: snap.u_raw_bps, move_bps: snap.move_bps, ts: snap.ts }, prev: fx.prev, calib: guardCalib(frozen, rec.stock, rec.size_usd), quote: rec.quote },
    fill, fee_payer: ixs?.fee_payer ?? null, memo_signers: composite[0]?.signers ?? [], wallet: rec.wallet,
    onchain_route: route ? { slippage_bps: route.slippage_bps } : null,
  });
  allPass &&= v.pass;
  const n = v.checks.filter((x: VerifyCheck) => x.pass).length;
  console.log(`${rec.kind} ${rec.verdict} ${rec.stock} $${rec.size_usd} ${rec.signature.slice(0, 12)}…: ${v.pass ? 'PASS' : 'FAIL'} (${n}/${v.checks.length})`);
  for (const ch of v.checks.filter((x: VerifyCheck) => !x.pass)) console.log(`  ✗ ${ch.name} — ${ch.detail}`);
}
console.log(`verify_fixtures: ${allPass ? 'ALL PASS' : 'FAIL'} · ${(performance.now() - t0).toFixed(0)} ms · no network, no database · Powered by CoinGecko API`);
process.exit(allPass ? 0 : 1);
