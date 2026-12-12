// Receipt verification (invariant I4): the transaction that was signed carries the memo of the snapshot that justified it.
// Pure: the caller supplies the on-chain memo, the stored receipt, the stored snapshot hash and the hash re-derived from
// the snapshot's raw pages by the frozen engine. Used by /api/verify/{sig} and scripts.
import { finalizeSnapshot, fx } from '@composite/engine';
import { decision16FromCanon, parseMemo, type DecisionCanon } from './verdict.js';

export interface VerifyCheck { name: string; pass: boolean; detail: string }
export interface VerifyInput {
  kind: 'T1' | 'T2';
  memo_onchain: string | null;
  tx_err: unknown;
  receipt: { memo: string | null; snapshot_sha256: string; decision16: string | null; decision_canon: DecisionCanon | null; verdict: string };
  stored_snapshot_sha256: string | null;
  rederived_snapshot_sha256: string | null;
  /** Re-run of the decision (spec: "/verify re-runs the guard from the stored snapshot"): stored snapshot + frozen params. */
  recheck: DecisionRecheckInput | null;
  /** T1 only: the signer's balance changes read from the confirmed transaction (fillOfTx). */
  fill?: { usdc_spent_raw: string; stock_received_raw: string } | null;
  /** From the transaction's instructions (parseTxInstructions / memoOfTx): who paid, who signed the memo. */
  fee_payer?: string | null;
  memo_signers?: string[];
  /** The wallet the receipt says signed (fixtures/receipts.json `wallet`). */
  wallet?: string | null;
  /** T1: route args decoded from the on-chain Jupiter instruction with the receipt's (inAmount, outAmount). */
  onchain_route?: { slippage_bps: number } | null;
}

export interface DecisionRecheckInput {
  /** The stored snapshot the memo's hash names (its P, u_raw and move as stored). */
  snapshot: { P: number | null; u_raw_bps: number | null; move_bps: number | null; ts?: string };
  /** The previous stored snapshot of the stock: move is not in the hash, so it is re-derived from P and this (the deriver's rule). */
  prev?: { P: number | null; ts: string } | null;
  /** Frozen params for this stock and size (same lookup the guard used). */
  calib: { floor_bps: number; structural_bps: number | null };
  /** The judged quote as stored with the receipt. */
  quote: { inAmount: string; outAmount: string };
}

const num = (s: string | null) => (s == null ? null : Number(s));
const BPS_EPS = 0.01; // eff is stored at 6 dp: re-deriving the premium from it moves it by < 0.001 bps at these prices

/**
 * Step 5 re-run from stored inputs: u = max(u_raw, floor), move and structural as stored/frozen, L = u + move +
 * structural + τ, premium = eff/P − 1, and the verdict those imply. Every stored decision string must be what the
 * algebra gives — a receipt whose numbers were edited after the fact fails here even if its decision16 is consistent.
 */
export function recheckDecision(canon: DecisionCanon, verdict: string, x: DecisionRecheckInput): VerifyCheck[] {
  const checks: VerifyCheck[] = [];
  const add = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });
  const { P, u_raw_bps, move_bps } = x.snapshot;
  const structural = x.calib.structural_bps;
  if (P == null || u_raw_bps == null || move_bps == null || structural == null) {
    add('decision re-derives from the stored snapshot', false, 'snapshot or frozen params incomplete');
    return checks;
  }
  const u = Math.max(u_raw_bps, x.calib.floor_bps);
  const tau = num(canon.tau) ?? NaN, cap = num(canon.cap), eff = num(canon.eff) ?? NaN;
  const L0 = u + move_bps + structural, L = L0 + tau;
  const prem = (eff / P - 1) * 1e4;
  const terms = fx(u, 2) === canon.u && fx(move_bps, 2) === canon.move_bps && fx(structural, 2) === canon.structural_bps;
  add('u, move, usual cost re-derive from the stored snapshot + frozen params', terms, `u ${fx(u, 2)} (stored ${canon.u}) · move ${fx(move_bps, 2)} (${canon.move_bps}) · usual ${fx(structural, 2)} (${canon.structural_bps})`);
  if (x.prev !== undefined && x.snapshot.ts) {
    const m = finalizeSnapshot({ P, verdict: 'OK', reasons: [], fill_armed: true, ts: x.snapshot.ts }, x.prev).move_bps;
    add('move re-derives from the previous stored snapshot', m != null && fx(m, 2) === fx(move_bps, 2), `${fx(m, 2) ?? 'no previous ≤ 150 s'} (stored ${fx(move_bps, 2)})`);
  }
  add('line L = u + move + usual + τ', fx(L, 2) === canon.L, `${fx(L, 2)} (stored ${canon.L})`);
  const premOk = Math.abs(prem - (num(canon.premium_bps) ?? NaN)) <= BPS_EPS;
  add('premium re-derives from the effective price and the stored reference', premOk, `${fx(prem, 2)} bps (stored ${canon.premium_bps})`);
  const expected = prem > L && prem > L0 ? 'REFUSE:USUAL' : prem > L ? 'REFUSE:POLICY' : cap != null && prem > cap ? 'REFUSE:POLICY' : 'FILL';
  add('verdict follows from premium vs line', expected === verdict, `expected ${expected}, memo ${verdict}`);
  if (verdict === 'FILL') {
    const line = cap != null ? Math.min(L, cap) : L;
    const minOut = canon.min_out == null ? 0n : BigInt(canon.min_out);
    const worst = minOut > 0n ? ((eff * Number(x.quote.outAmount)) / Number(minOut) / P - 1) * 1e4 : Infinity;
    add('min-out keeps the worst possible fill inside the line', worst <= line + BPS_EPS, `worst ${fx(worst, 2)} bps ≤ line ${fx(line, 2)}`);
  }
  return checks;
}

/** T1: what the chain actually did — the exact USDC judged went in, and at least min-out came back (Jupiter's check). */
export function fillChecks(canon: DecisionCanon, quote: { inAmount: string; outAmount: string }, fill: { usdc_spent_raw: string; stock_received_raw: string } | null | undefined, P: number | null): VerifyCheck[] {
  if (!fill) return [{ name: 'on-chain fill read from the transaction', pass: false, detail: 'no balance changes for the signer' }];
  const got = BigInt(fill.stock_received_raw), min = canon.min_out == null ? null : BigInt(canon.min_out);
  const eff = num(canon.eff);
  // Realised price = judged eff scaled by quoted/received units (same mint, same multiplier, same USDC in).
  const realised = eff != null && P != null && got > 0n ? ((eff * Number(quote.outAmount)) / Number(got) / P - 1) * 1e4 : null;
  return [
    { name: 'spent exactly the judged USDC amount', pass: fill.usdc_spent_raw === quote.inAmount, detail: `${fill.usdc_spent_raw} (judged ${quote.inAmount})` },
    { name: 'received at least min-out (the line, enforced on-chain)', pass: min != null && got >= min, detail: `${got} ≥ ${min ?? '–'}${realised != null ? ` · realised premium ${fx(realised, 2)} bps` : ''}` },
  ];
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
  const payer = v.fee_payer ?? null;
  add('memo signed by the fee payer = the receipt wallet', payer != null && (v.memo_signers ?? []).includes(payer) && (v.wallet == null || v.wallet === payer), `payer ${payer ?? '–'} · memo signers ${(v.memo_signers ?? []).join(',') || '–'}`);
  const canon = v.receipt.decision_canon;
  if (!canon || !v.recheck) add('decision re-derives from the stored snapshot', false, 'no stored snapshot / frozen params supplied');
  else {
    checks.push(...recheckDecision(canon, m?.verdict ?? v.receipt.verdict, v.recheck));
    if (v.kind === 'T1') {
      // The on-chain instruction, not the memo, is what Jupiter enforced: its quoted_out and slippage must give the
      // min-out the decision stored (a memo saying L = 11 bps over a swap allowing 500 bps fails here).
      const ra = v.onchain_route ?? null;
      const minOut = ra ? ((BigInt(v.recheck.quote.outAmount) * BigInt(10_000 - ra.slippage_bps)) / 10_000n).toString() : null;
      add('the on-chain swap instruction carries the judged quote and the line\'s min-out', ra != null && minOut === canon.min_out, ra ? `slippage ${ra.slippage_bps} bps → min-out ${minOut} (stored ${canon.min_out})` : 'judged (in, quoted_out) not found in a Jupiter instruction');
      checks.push(...fillChecks(canon, v.recheck.quote, v.fill, v.recheck.snapshot.P));
    }
  }
  return { pass: checks.every((c) => c.pass), checks };
}
