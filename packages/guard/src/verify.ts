// Receipt verification (invariant I4): the transaction that was signed carries the memo of the snapshot that justified it.
// Pure: the caller supplies the on-chain memo, the stored receipt, the stored snapshot hash and the hash re-derived from
// the snapshot's raw pages by the frozen engine. Used by /api/verify/{sig} and scripts.
import { decision16FromCanon, parseMemo, type DecisionCanon } from './verdict.js';

export interface VerifyCheck { name: string; pass: boolean; detail: string }
export interface VerifyInput {
  kind: 'T1' | 'T2';
  memo_onchain: string | null;
  tx_err: unknown;
  receipt: { memo: string | null; snapshot_sha256: string; decision16: string | null; decision_canon: DecisionCanon | null; verdict: string };
  stored_snapshot_sha256: string | null;
  rederived_snapshot_sha256: string | null;
}

export function verifyReceipt(v: VerifyInput): { pass: boolean; checks: VerifyCheck[] } {
  const checks: VerifyCheck[] = [];
  const add = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });
  const m = v.memo_onchain ? parseMemo(v.memo_onchain) : null;
  add('transaction succeeded', v.tx_err == null, v.tx_err == null ? 'meta.err = null' : JSON.stringify(v.tx_err));
  add('memo present and well-formed', m != null, v.memo_onchain ?? 'no memo in the transaction logs');
  add('on-chain memo = receipt memo', v.memo_onchain != null && v.memo_onchain === v.receipt.memo, v.receipt.memo ?? '');
  add('verdict matches the receipt kind', m != null && (v.kind === 'T1' ? m.verdict === 'FILL' : m.verdict.startsWith('REFUSE')), m?.verdict ?? '–');
  add('snapshot hash is stored', m != null && v.stored_snapshot_sha256 === m.snapshot_sha256, v.stored_snapshot_sha256 ?? 'not found');
  add('stored raw pages re-derive the same hash (frozen engine)', m != null && v.rederived_snapshot_sha256 === m.snapshot_sha256, v.rederived_snapshot_sha256 ?? 'not re-derived');
  const d = v.receipt.decision_canon ? decision16FromCanon(v.receipt.decision_canon) : null;
  add('decision16 recomputes from the stored decision inputs', m != null && d === m.decision16, d ?? 'no decision inputs');
  return { pass: checks.every((c) => c.pass), checks };
}
