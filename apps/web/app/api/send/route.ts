import { NextResponse } from 'next/server';
import { VersionedTransaction } from '@solana/web3.js';
import { parseTxInstructions } from '@composite/guard';
import { allow, ipOf, pool, rpcCall } from '@/lib/server/core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST {decision_id, signed} → relays a transaction the USER's wallet signed (this server holds no key) after checking
 * it carries exactly the memo of the decision it built, then waits for confirmation and records the signature.
 */
export async function POST(req: Request) {
  if (!allow(ipOf(req), 0.2, 3)) return NextResponse.json({ error: 'slow down' }, { status: 429 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  const d = (await pool().query("select * from decisions where id = $1 and kind in ('swap-built', 'receipt-built') and tx_sig is null", [Number(b.decision_id)])).rows[0];
  if (!d) return NextResponse.json({ error: 'unknown or already-sent decision' }, { status: 404 });
  let tx: VersionedTransaction;
  try { tx = VersionedTransaction.deserialize(Buffer.from(String(b.signed), 'base64')); } catch { return NextResponse.json({ error: 'not a transaction' }, { status: 400 }); }
  const ixs = parseTxInstructions(Buffer.from(tx.serialize()).toString('base64'));
  const memos = ixs.memos.filter((m) => m.text.startsWith('composite:'));
  if (memos.length !== 1 || memos[0]!.text !== d.memo || ixs.fee_payer !== d.wallet) return NextResponse.json({ error: 'signed transaction does not match the guarded build' }, { status: 409 });
  try {
    const sig: string = await rpcCall('sendTransaction', [Buffer.from(tx.serialize()).toString('base64'), { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3 }]);
    let status: any = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      status = (await rpcCall('getSignatureStatuses', [[sig]])).value?.[0];
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized' || status?.err) break;
    }
    const ok = status && !status.err && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized');
    if (ok) await pool().query('update decisions set kind = $3, tx_sig = $2 where id = $1', [d.id, sig, d.kind === 'receipt-built' ? 'receipt' : 'fill']);
    return NextResponse.json({ signature: sig, confirmed: !!ok, err: status?.err ?? null, status: status?.confirmationStatus ?? 'unknown' });
  } catch (e) {
    return NextResponse.json({ error: `send failed: ${String((e as Error).message ?? e).slice(0, 240)}` }, { status: 502 });
  }
}
