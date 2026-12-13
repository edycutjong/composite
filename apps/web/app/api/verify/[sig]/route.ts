import { NextResponse } from 'next/server';
import { decodeRouteArgs, historyRpcFromEnv, memoOfTx, parseMemo, rpcFromEnv, verifyReceipt } from '@composite/guard';
import receiptsJson from '../../../../../../fixtures/receipts.json';
import receiptTxs from '../../../../../../fixtures/receipt-txs.json';
import { STOCKS } from '@/lib/stocks';
import { calibFor, pool, rowToSnapshot } from '@/lib/server/core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const RECEIPTS = receiptsJson as any[];
const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/**
 * Re-checks a composite transaction from the chain: reads its INSTRUCTIONS (memo from the Memo program's data, route args
 * from the Jupiter instruction), loads the stored snapshot the memo names, compares the hash the frozen engine
 * re-derived from the raw pages (scripts/verify_offline.ts --store, run where the pages live), re-runs the decision
 * from snapshot + frozen params, and for a fill checks what the chain actually delivered against min-out.
 * ?tamper=1 flips one hex digit of the on-chain memo's hash before checking — a labelled demonstration that FAIL fires.
 */
export async function GET(req: Request, ctx: { params: Promise<{ sig: string }> }) {
  const { sig } = await ctx.params;
  if (!SIG.test(sig)) return NextResponse.json({ error: 'not a Solana signature' }, { status: 400 });
  const tamper = new URL(req.url).searchParams.get('tamper') === '1';
  let rec: any = RECEIPTS.find((x) => x.signature === sig) ?? null;
  let source = rec ? 'one of the two builder receipts, signed by a human on mainnet on 12 Dec 2026 (listed in the repo at fixtures/receipts.json)' : null;
  if (!rec) {
    const d = (await pool().query("select * from decisions where tx_sig = $1 and kind in ('fill', 'receipt')", [sig])).rows[0];
    if (d) {
      rec = { kind: d.kind === 'receipt' ? 'T2' : 'T1', stock: d.stock_id, size_usd: Number(d.size_usd), verdict: d.verdict, memo: d.memo, snapshot_sha256: d.snapshot_sha256, snapshot_minute: new Date(d.snapshot_minute).toISOString(), decision16: d.decision16, decision_canon: d.decision_canon, quote: d.quote, wallet: d.wallet };
      source = d.kind === 'receipt' ? 'a refusal receipt published from this app (decisions table)' : 'a guarded swap signed in this app (decisions table)';
    }
  }
  const r = rpcFromEnv();
  const memoGuess = rec ? parseMemo(rec.memo ?? '') : null;
  const tx = await memoOfTx(r, sig, rec?.kind === 'T1' ? memoGuess?.mint : undefined, { history: historyRpcFromEnv(), bundled: receiptTxs as Record<string, any> });
  if (!tx) return NextResponse.json({ error: 'transaction not found on mainnet (or not a v0/legacy transaction)' }, { status: 404 });
  let memoOnchain = tx.memo;
  if (tamper && memoOnchain) {
    // flip the LAST hex digit of the snapshot hash field (composite:v1|side|mint|sha256|verdict|d16)
    const p = memoOnchain.split('|');
    if (p.length === 6) { const h = p[3]!; p[3] = h.slice(0, -1) + (h.at(-1) === '0' ? '1' : '0'); memoOnchain = p.join('|'); }
  }
  const m = memoOnchain ? parseMemo(memoOnchain) : null;
  const stockId = rec?.stock ?? STOCKS.find((s) => s.mint === m?.mint)?.id ?? null;
  // the stored snapshot: the receipt's minute, else the one whose hash the memo names
  const row = rec
    ? (await pool().query('select * from snapshots where stock_id = $1 and ts_minute = $2', [rec.stock, rec.snapshot_minute])).rows[0]
    : m ? (await pool().query('select * from snapshots where sha256 = $1 limit 1', [m.snapshot_sha256])).rows[0] : null;
  const red = row ? (await pool().query('select rederived_sha256, checked_at, engine_version from rederivations where stock_id = $1 and ts_minute = $2', [row.stock_id, row.ts_minute])).rows[0] : null;
  const snap = row ? rowToSnapshot(row) : null;
  const header = { signature: sig, solscan: `https://solscan.io/tx/${sig}`, tx_source: tx.source, slot: tx.slot, block_time: tx.blockTime, memo: memoOnchain, memo_untampered: tamper ? tx.memo : undefined, tampered: tamper, fee_payer: tx.signer, source, stock: stockId,
    snapshot: snap ? { ts_minute: snap.ts_minute, sha256: snap.sha256, P: snap.P, u_raw_bps: snap.u_raw_bps, move_bps: snap.move_bps, n_venues: snap.n_venues, n_eff: snap.n_eff, regime: snap.regime, engine_version: snap.engine_version, params_version: snap.params_version } : null,
    rederivation: red ? { sha256: red.rederived_sha256, checked_at: new Date(red.checked_at).toISOString(), engine_version: red.engine_version } : null };
  if (!rec) {
    // No stored decision for this signature: memo-level checks only (the decision itself cannot be re-run).
    const checks = [
      { name: 'transaction succeeded', pass: tx.err == null, detail: tx.err == null ? 'meta.err = null' : JSON.stringify(tx.err) },
      { name: 'exactly one composite memo', pass: m != null && tx.memos === 1, detail: memoOnchain ?? `${tx.memos} composite memos` },
      { name: 'snapshot hash is stored', pass: !!snap && snap.sha256 === m?.snapshot_sha256, detail: snap?.sha256 ?? 'no stored snapshot with this hash' },
      { name: 'stored raw pages re-derive the same hash (frozen engine)', pass: !!red && red.rederived_sha256 === m?.snapshot_sha256, detail: red?.rederived_sha256 ?? 'not re-derived' },
      { name: 'memo signed by the fee payer', pass: tx.signer != null && tx.memo_signers.includes(tx.signer), detail: `payer ${tx.signer ?? '–'}` },
    ];
    return NextResponse.json({ ...header, kind: m?.verdict === 'FILL' ? 'T1' : 'T2', verdict: m?.verdict ?? null, decision_rechecked: false, pass: checks.every((c) => c.pass), checks });
  }
  const pr = row ? (await pool().query('select ref_price, ts from snapshots where stock_id = $1 and ts_minute < $2 order by ts_minute desc limit 1', [rec.stock, rec.snapshot_minute])).rows[0] : null;
  const prev = pr ? { P: pr.ref_price == null ? null : Number(pr.ref_price), ts: new Date(pr.ts).toISOString() } : null;
  const calib = calibFor(rec.stock, Number(rec.size_usd));
  const route = tx.jupiter.map((d) => decodeRouteArgs({ programId: '', accounts: [], data: d }, rec.quote.inAmount, rec.quote.outAmount)).find(Boolean) ?? null;
  const v = verifyReceipt({
    kind: rec.kind, memo_onchain: memoOnchain, tx_err: tx.err,
    receipt: { memo: rec.memo, snapshot_sha256: rec.snapshot_sha256, decision16: rec.decision16, decision_canon: rec.decision_canon, verdict: rec.verdict },
    stored_snapshot_sha256: row?.sha256 ?? null, rederived_snapshot_sha256: red?.rederived_sha256 ?? null,
    recheck: snap ? { snapshot: { P: snap.P, u_raw_bps: snap.u_raw_bps, move_bps: snap.move_bps, ts: snap.ts }, prev, calib, quote: rec.quote } : null,
    fill: tx.fill ?? null, fee_payer: tx.signer ?? null, memo_signers: tx.memo_signers ?? [], wallet: rec.wallet,
    onchain_route: route ? { slippage_bps: route.slippage_bps } : null,
  });
  return NextResponse.json({ ...header, kind: rec.kind, verdict: rec.verdict, size_usd: Number(rec.size_usd), decision16: rec.decision16, decision_canon: rec.decision_canon, fill: tx.fill ?? null, decision_rechecked: true, pass: v.pass, checks: v.checks }, { headers: { 'cache-control': 'no-store' } });
}
