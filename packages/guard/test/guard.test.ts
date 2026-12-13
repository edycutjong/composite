// Guard tests: invariant I3 (FILL is impossible without every freshness/quality precondition), the verdict algebra of
// architecture step 5 (USUAL vs POLICY), units from the mint account, the memo/decision16 format, and the on-chain
// min-out arithmetic.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { assertSwapIxs, signTimeCheck, decision16FromCanon, decodeRouteArgs, evaluate, fillOfTx, JUP_PROGRAM, lockLine, MEMO_PROGRAM, memoText, parseMemo, parseTxInstructions, USDC_MINT, verifyReceipt, memoOfTx, type Rpc, type GuardInput, type JupQuote, type SwapIxs } from '../src/index.js';

const NOW = new Date('2026-12-12T03:00:40Z');
const SHA = 'a'.repeat(64);
const MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
// P = 180; $50 in (USDC at 1.0) buys 0.2775… shares at the premium we choose.
function input(premium_bps: number, over: Partial<GuardInput> = {}, snap: Partial<GuardInput['snapshot']> = {}): GuardInput {
  const P = 180, usd = 50;
  const eff = P * (1 + premium_bps / 1e4);
  const outRaw = Math.round((usd / eff) * 1e8);
  return {
    side: 'buy', size_usd: usd, now: NOW, usdc_usd: 1,
    snapshot: { stock_id: 'nvidia', ts: '2026-12-12T03:00:05Z', sha256: SHA, P, u_raw_bps: 3, move_bps: 2, ref_age_s: 150, n_venues: 12, n_classes: 3, n_eff: 7.5, verdict_ref: 'OK', identity_only_excluded: 0, perp_share: 0.33, params_version: 'params-test', ...snap },
    quote: { inputMint: USDC_MINT, outputMint: MINT, inAmount: String(usd * 1e6), outAmount: String(outRaw), routeLabels: ['Meteora DLMM'], fetched_at: '2026-12-12T03:00:39Z' },
    mint: { mint: MINT, dec: 8, mult: '1' },
    calib: { params_version: 'params-test', floor_bps: 5, floor_ok: true, structural_bps: 10, structural_src: 'own' },
    ...over,
  };
}
// Line at τ = 0: u = max(3, 5) = 5, move 2, structural 10 → L0 = 17 bps.

describe('verdict algebra (step 5)', () => {
  it('inside the line → FILL with min-out encoding the line', () => {
    const r = evaluate(input(12));
    expect(r.verdict).toBe('FILL');
    expect(r.L0_bps).toBe(17);
    expect(r.premium_bps).toBeCloseTo(12, 1);
    // premium_bps is displayed at 2 dp; the slippage uses the unrounded premium
    expect(r.slippage_bps!).toBeLessThanOrEqual(17 - r.premium_bps! + 0.01);
    expect(r.slippage_bps!).toBeGreaterThan(17 - r.premium_bps! - 1.01);
    const out = BigInt(input(12).quote.outAmount);
    expect(r.min_out).toBe(((out * BigInt(10_000 - r.slippage_bps!)) / 10_000n).toString());
    expect(r.memo).toBe(memoText('buy', MINT, SHA, 'FILL', r.decision16!));
    expect(r.decision16).toMatch(/^[0-9a-f]{16}$/);
  });
  it('beyond the usual line → REFUSE:USUAL with the dollar cost of the gap', () => {
    const r = evaluate(input(40));
    expect(r.verdict).toBe('REFUSE:USUAL');
    expect(r.gap_bps).toBeCloseTo(23, 1);
    // Exact dollars beyond the line: what was paid minus what the shares are worth at the line price.
    expect(Math.abs(r.gap_usd! - (r.usd_in! - r.ui_out! * r.P! * (1 + r.L_bps! / 1e4)))).toBeLessThanOrEqual(0.0051); // cents
    expect(Math.abs(r.premium_usd! - (r.usd_in! - r.ui_out! * r.P!))).toBeLessThanOrEqual(0.0051);
    expect(r.tau_to_pass).toBeCloseTo(23, 1);
    expect(r.slippage_bps).toBeNull();
    expect(r.memo).toContain('|REFUSE:USUAL|');
  });
  it('a strict tolerance refuses an inside-usual quote as REFUSE:POLICY, never REFUSE:USUAL', () => {
    const r = evaluate(input(12, { tau_bps: -10 }));
    expect(r.verdict).toBe('REFUSE:POLICY');
    expect(r.memo).toContain('|REFUSE:POLICY|');
    expect(r.L_bps).toBe(7);
  });
  it('an absolute cap is a second policy: REFUSE:POLICY, and on FILL min-out uses min(L, cap)', () => {
    expect(evaluate(input(12, { cap_bps: 8 })).verdict).toBe('REFUSE:POLICY');
    const r = evaluate(input(6, { cap_bps: 8 }));
    expect(r.verdict).toBe('FILL');
    expect(r.slippage_bps!).toBeLessThanOrEqual(8 - r.premium_bps! + 0.01);
    expect(r.slippage_bps!).toBeGreaterThan(8 - r.premium_bps! - 1.01);
  });
  it('a looser tolerance may accept beyond-usual (user choice) and still reports the gross premium', () => {
    const r = evaluate(input(40, { tau_bps: 30 }));
    expect(r.verdict).toBe('FILL');
    expect(r.premium_usd).toBeCloseTo(0.2, 2);
  });
  it('τ outside [−max(structural,0), +100] is rejected', () => {
    expect(() => evaluate(input(12, { tau_bps: -11 }))).toThrow(RangeError);
    expect(() => evaluate(input(12, { tau_bps: 101 }))).toThrow(RangeError);
  });
  it('better than usual is flagged when premium < structural − u', () => {
    expect(evaluate(input(2)).better_than_usual).toBe(true);
    expect(evaluate(input(8)).better_than_usual).toBe(false);
  });
  it('units come from the mint account: the Token-2022 multiplier lowers eff by its factor', () => {
    const a = evaluate(input(12));
    const b = evaluate(input(12, { mint: { mint: MINT, dec: 8, mult: '1.0028200945446666' } }));
    expect(a.eff! / b.eff!).toBeCloseTo(1.0028200945446666, 10);
    expect(evaluate(input(12, { mint: { mint: MINT, dec: 8.5, mult: '1' } })).verdict).toBe('NO_REFERENCE');
  });
  it('USDC/USD is applied, never assumed 1.0000', () => {
    const a = evaluate(input(12, { usdc_usd: 0.9997 }));
    expect(a.usd_in).toBeCloseTo(49.985, 6);
    expect(a.premium_bps!).toBeLessThan(evaluate(input(12)).premium_bps!);
  });
  it('sell side is out of scope', () => {
    expect(() => evaluate({ ...input(12), side: 'sell' as 'buy' })).toThrow();
  });
});

describe('I3 — FILL is impossible without every precondition', () => {
  const cases: [string, Partial<GuardInput>, Partial<GuardInput['snapshot']>, string][] = [
    ['snapshot older than 150 s', { now: new Date('2026-12-12T03:02:36Z') }, {}, 'STALE'],
    ['fewer than 3 venues', {}, { n_venues: 2 }, 'NO_REFERENCE'],
    ['fewer than 2 classes', {}, { n_classes: 1 }, 'NO_REFERENCE'],
    ['n_eff below 4', {}, { n_eff: 3.99 }, 'NO_REFERENCE'],
    ['u_raw above cap', {}, { u_raw_bps: 50.01 }, 'NO_REFERENCE'],
    ['ref_age above 240 s', {}, { ref_age_s: 241 }, 'STALE'],
    ['reference moving', {}, { move_bps: 50.5 }, 'STALE'],
    ['move unknown', {}, { move_bps: null }, 'STALE'],
    ['identity-gate mismatch', {}, { identity_only_excluded: 1 }, 'NO_REFERENCE'],
    ['no reference', {}, { P: null }, 'NO_REFERENCE'],
    ['stored verdict NO_REFERENCE', {}, { verdict_ref: 'NO_REFERENCE' }, 'NO_REFERENCE'],
    ['stored verdict STALE', {}, { verdict_ref: 'STALE' }, 'STALE'],
    ['unstable estimate (floor > 25 bps)', { calib: { params_version: 'p', floor_bps: 25, floor_ok: false, structural_bps: 10, structural_src: 'own' } }, {}, 'NO_REFERENCE'],
    ['uncalibrated size', { calib: { params_version: 'p', floor_bps: 5, floor_ok: true, structural_bps: null, structural_src: 'none' } }, {}, 'NO_REFERENCE'],
  ];
  it.each(cases)('%s → %s', (_n, over, snap, want) => {
    const r = evaluate(input(1, over, snap));
    expect(r.verdict).toBe(want);
    expect(r.slippage_bps).toBeNull();
    expect(r.memo).toBeNull();
  });
  it('randomised: whenever the verdict is FILL, every precondition held (1,000 cases)', () => {
    let s = 7;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
    let fills = 0;
    for (let i = 0; i < 1000; i++) {
      const snap = {
        n_venues: Math.floor(rnd() * 6), n_classes: Math.floor(rnd() * 4), n_eff: rnd() * 8, u_raw_bps: rnd() * 70,
        ref_age_s: rnd() * 400, move_bps: rnd() < 0.1 ? null : rnd() * 70, identity_only_excluded: rnd() < 0.1 ? 1 : 0,
      };
      const ageS = rnd() * 220;
      const r = evaluate(input(rnd() * 30 - 5, { now: new Date(Date.parse('2026-12-12T03:00:05Z') + ageS * 1000), tau_bps: Math.round(rnd() * 40) }, snap));
      if (r.verdict === 'FILL') {
        fills++;
        expect(ageS).toBeLessThanOrEqual(150);
        expect(snap.n_venues).toBeGreaterThanOrEqual(3);
        expect(snap.n_classes).toBeGreaterThanOrEqual(2);
        expect(snap.n_eff).toBeGreaterThanOrEqual(4);
        expect(snap.u_raw_bps).toBeLessThanOrEqual(50);
        expect(snap.ref_age_s).toBeLessThanOrEqual(240);
        expect(snap.move_bps).not.toBeNull();
        expect(snap.move_bps!).toBeLessThanOrEqual(50);
        expect(snap.identity_only_excluded).toBe(0);
        expect(r.premium_bps!).toBeLessThanOrEqual(r.L_bps! + 0.01);
      }
    }
    expect(fills).toBeGreaterThan(0); // the property is not vacuous
  });
});

describe('memo, decision16, on-chain min-out', () => {
  it('memo round-trips and fits the ≈ 150 B budget', () => {
    const r = evaluate(input(40));
    const m = parseMemo(r.memo!)!;
    expect(m).toEqual({ side: 'buy', mint: MINT, snapshot_sha256: SHA, verdict: 'REFUSE:USUAL', decision16: r.decision16 });
    expect(Buffer.byteLength(r.memo!)).toBeLessThanOrEqual(160);
    expect(parseMemo('composite:v1|buy|x|nothex|FILL|abc')).toBeNull();
  });
  it('decision16 is deterministic and changes with any decision input', () => {
    expect(evaluate(input(12)).decision16).toBe(evaluate(input(12)).decision16);
    expect(evaluate(input(12, { tau_bps: 1 })).decision16).not.toBe(evaluate(input(12)).decision16);
  });
  it('lockLine writes Jupiter\'s own min-out arithmetic into the judged quote', () => {
    const q = { outAmount: '27654321', otherAmountThreshold: '27654321', slippageBps: 0 } as unknown as JupQuote;
    const l = lockLine(q, 4);
    expect(l.slippageBps).toBe(4);
    expect(l.otherAmountThreshold).toBe(((27654321n * 9996n) / 10000n).toString());
    expect(q.slippageBps).toBe(0); // the judged response itself is not mutated
    expect(() => lockLine(q, -1)).toThrow();
  });
  it('decodeRouteArgs finds (in, quoted_out, slippage) in instruction data', () => {
    const b = Buffer.alloc(8 + 5 + 19);
    b.writeBigUInt64LE(50_000_000n, 13); b.writeBigUInt64LE(27654321n, 21); b.writeUInt16LE(4, 29);
    const r = decodeRouteArgs({ programId: 'x', accounts: [], data: b.toString('base64') }, '50000000', '27654321');
    expect(r?.slippage_bps).toBe(4);
    expect(decodeRouteArgs({ programId: 'x', accounts: [], data: b.toString('base64') }, '1', '2')).toBeNull();
  });
});

describe('a2a arch r01 — the instructions the user signs fail closed', () => {
  const USER = 'Fu11UserWa11et1111111111111111111111111111';
  const data = (inA: bigint, out: bigint, s: number) => { const b = Buffer.alloc(8 + 5 + 19); b.writeBigUInt64LE(inA, 13); b.writeBigUInt64LE(out, 21); b.writeUInt16LE(s, 29); return b.toString('base64'); };
  const swap = (over: Partial<SwapIxs['swapInstruction']> = {}) => ({ programId: JUP_PROGRAM, accounts: [{ pubkey: USER, isSigner: true, isWritable: true }], data: data(50_000_000n, 27654321n, 4), ...over });
  const si = (over: Partial<SwapIxs> = {}): SwapIxs => ({
    computeBudgetInstructions: [{ programId: 'ComputeBudget111111111111111111111111111111', accounts: [], data: 'AwAAAAAAAAA=' }],
    setupInstructions: [{ programId: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', accounts: [{ pubkey: USER, isSigner: true, isWritable: true }], data: 'AQ==' }],
    swapInstruction: swap(), cleanupInstruction: null, ...over,
  });
  const judged = { inAmount: '50000000', outAmount: '27654321' };
  it('a Jupiter reply carrying the judged quote and the verdict slippage passes', () => {
    expect(assertSwapIxs(si(), judged, 4, USER).slippage_bps).toBe(4);
  });
  it.each([
    ['a swap instruction that is not Jupiter v6', si({ swapInstruction: swap({ programId: 'Evi1Program11111111111111111111111111111111' }) }), 4],
    ['an unknown program in the setup instructions', si({ setupInstructions: [{ programId: 'Evi1Program11111111111111111111111111111111', accounts: [], data: '' }] }), 4],
    ['an instruction that asks a second wallet to sign', si({ swapInstruction: swap({ accounts: [{ pubkey: USER, isSigner: true, isWritable: true }, { pubkey: 'Other1111111111111111111111111111111111111', isSigner: true, isWritable: false }] }) }), 4],
    ['route args that are not the judged quote (decode finds nothing — used to pass silently)', si({ swapInstruction: swap({ data: data(50_000_000n, 27000000n, 4) }) }), 4],
    ['a slippage other than the verdict', si(), 5],
    ['otherInstructions the builder would silently drop', si({ otherInstructions: [{ programId: JUP_PROGRAM, accounts: [], data: '' }] }), 4],
  ])('refuses %s', (_n, reply, slip) => expect(() => assertSwapIxs(reply as SwapIxs, judged, slip as number, USER)).toThrow());
});

describe('a2a arch r01 — the guard binds the quote to the order and fails closed', () => {
  const OTHER = 'gEGtLTPNQ7jcg25zTetkbmF7teoDLcrfTnQfmn2ondo';
  const base = input(12);
  it('the baseline is a FILL', () => expect(evaluate(base).verdict).toBe('FILL'));
  it.each([
    ['a quote for another mint of the same stock', { quote: { ...base.quote, outputMint: OTHER } }, 'quote-mismatch'],
    ['a quote paid in something other than USDC', { quote: { ...base.quote, inputMint: 'So11111111111111111111111111111111111111112' } }, 'quote-mismatch'],
    ['a quote for another size than the one judged (wrong structural bucket)', { quote: { ...base.quote, inAmount: String(500 * 1e6) } }, 'size-mismatch'],
    ['a non-finite usual cost (FILL used to arm on premium > NaN = false)', { calib: { ...base.calib, structural_bps: Number.NaN } }, 'non-finite'],
  ])('NO_REFERENCE on %s', (_n, over, reason) => {
    const r = evaluate({ ...base, ...over } as GuardInput);
    expect(r.verdict).toBe('NO_REFERENCE');
    expect(r.reasons).toContain(reason);
  });
  it('a quote older than 30 s is STALE (replays judge at fetch time, so they are unaffected)', () => {
    const r = evaluate(input(12, { now: new Date('2026-12-12T03:01:10Z') }, { ts: '2026-12-12T03:01:00Z' }));
    expect(r.verdict).toBe('STALE'); expect(r.reasons).toContain('quote-age');
  });
  it('a perp share above the 33 % class cap refuses (infeasible caps: 2 spot + 3 perp → 0.50)', () => {
    expect(evaluate(input(12, {}, { perp_share: 0.5 })).reasons).toContain('perp-cap');
    expect(evaluate(input(12, {}, { perp_share: null })).verdict).toBe('NO_REFERENCE');
    expect(evaluate(input(12, {}, { perp_share: 0.33003 })).verdict).toBe('FILL'); // 6-dp storage rounding
  });
  it('a snapshot derived under other params than the calibration refuses', () => {
    expect(evaluate(input(12, {}, { params_version: 'params-v0.1-precal' })).reasons).toContain('params-mismatch');
  });
});

describe('a2a arch r01 — dollar figures are exact, not bps × size', () => {
  it('premium_usd = paid − shares × reference, gap_usd = paid − shares × line price (MSTR $25k-like: 124 bps)', () => {
    const P = 400, usd = 25_000, prem = 124.23, eff = P * (1 + prem / 1e4);
    const r = evaluate({ ...input(0), size_usd: usd, quote: { inputMint: USDC_MINT, outputMint: MINT, inAmount: String(usd * 1e6), outAmount: String(Math.round((usd / eff) * 1e8)), routeLabels: [], fetched_at: NOW.toISOString() }, snapshot: { ...input(0).snapshot, P } });
    expect(Math.abs(r.premium_usd! - (usd - r.ui_out! * P))).toBeLessThanOrEqual(0.01);
    expect(r.premium_usd!).toBeLessThan((prem / 1e4) * usd - 3.5); // the old bps × size figure overstated it by ≈ $3.8
    expect(Math.abs(r.gap_usd! - (usd - r.ui_out! * P * (1 + r.L_bps! / 1e4)))).toBeLessThanOrEqual(0.02);
  });
});

describe('a2a arch r01 — /verify reads instructions, not logs', () => {
  it('parseTxInstructions: memo text + signers from the Memo program only; Jupiter data; fee payer', () => {
    const payer = Keypair.generate().publicKey, spoofer = new PublicKey('Evi1Program11111111111111111111111111111111');
    const jupData = Buffer.alloc(32, 7);
    const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: '11111111111111111111111111111111', instructions: [
      new TransactionInstruction({ programId: spoofer, keys: [], data: Buffer.from('composite:v1|buy|forged') }), // could print a fake "Memo" log line
      new TransactionInstruction({ programId: new PublicKey(JUP_PROGRAM), keys: [{ pubkey: payer, isSigner: true, isWritable: true }], data: jupData }),
      new TransactionInstruction({ programId: new PublicKey(MEMO_PROGRAM), keys: [{ pubkey: payer, isSigner: true, isWritable: false }], data: Buffer.from('composite:v1|buy|real') }),
    ] }).compileToV0Message();
    const b64 = Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
    const t = parseTxInstructions(b64);
    expect(t.fee_payer).toBe(payer.toBase58());
    expect(t.memos).toEqual([{ text: 'composite:v1|buy|real', signers: [payer.toBase58()] }]);
    expect(t.jupiter).toEqual([jupData.toString('base64')]);
  });
});

describe('a2a arch r01 — sign-time re-quote (requote_drift_bps was defined, never used)', () => {
  const shown = evaluate(input(5));
  it('a fresh FILL within 10 bps signs', () => expect(signTimeCheck(shown, evaluate(input(12))).ok).toBe(true));
  it.each([
    ['drift beyond 10 bps (cheaper too: the user signs what they saw)', evaluate(input(-6))],
    ['a re-quote that is no longer a FILL', evaluate(input(40))],
    ['a stale reference at sign time', evaluate(input(5, { now: new Date('2026-12-12T03:10:00Z') }))],
    ['a different size', evaluate(input(5, { size_usd: 500 }))],
  ])('refuses %s', (_n, fresh) => expect(signTimeCheck(shown, fresh).ok).toBe(false));
});

describe('I4 — receipt verification', () => {
  const PAYER = 'Fu11UserWa11et1111111111111111111111111111';
  const inp = input(12);
  const ok = evaluate(inp);
  const recheck = { snapshot: { P: 180, u_raw_bps: 3, move_bps: 2 }, calib: { floor_bps: 5, structural_bps: 10 }, quote: { inAmount: inp.quote.inAmount, outAmount: inp.quote.outAmount } };
  const base = {
    kind: 'T1' as const, memo_onchain: ok.memo, tx_err: null,
    receipt: { memo: ok.memo, snapshot_sha256: SHA, decision16: ok.decision16, decision_canon: ok.decision_canon, verdict: ok.verdict },
    stored_snapshot_sha256: SHA, rederived_snapshot_sha256: SHA, recheck,
    fill: { usdc_spent_raw: inp.quote.inAmount, stock_received_raw: inp.quote.outAmount },
    fee_payer: PAYER, memo_signers: [PAYER], wallet: PAYER, onchain_route: { slippage_bps: ok.slippage_bps! },
  };
  // A forger who edits the stored decision AND rewrites memo + decision16 to match passes the hash checks — not the re-run.
  const forged = (edit: Partial<NonNullable<typeof ok.decision_canon>>) => {
    const canon = { ...ok.decision_canon!, ...edit };
    const memo = memoText('buy', MINT, SHA, 'FILL', decision16FromCanon(canon));
    return { memo_onchain: memo, receipt: { ...base.receipt, memo, decision16: decision16FromCanon(canon), decision_canon: canon } };
  };
  it('a consistent receipt passes every check', () => {
    const v = verifyReceipt(base);
    expect(v.pass).toBe(true);
    expect(v.checks).toHaveLength(16); // 7 hash/memo + memo signer + 5 decision re-run + on-chain route + 2 on-chain fill
  });
  it('move re-derives from the previous stored snapshot (|180 − 179.964| / 180 = 2.00 bps)', () => {
    const v = verifyReceipt({ ...base, recheck: { ...recheck, snapshot: { ...recheck.snapshot, ts: '2026-12-12T03:00:05Z' }, prev: { P: 179.964, ts: '2026-12-12T02:59:05Z' } } });
    expect(v.checks.find((c) => c.name.startsWith('move re-derives'))?.pass).toBe(true);
    expect(v.pass).toBe(true);
  });
  it('a consistent refusal receipt (T2) passes without a fill', () => {
    const inp2 = input(40); const r = evaluate(inp2);
    const v = verifyReceipt({ kind: 'T2', memo_onchain: r.memo, tx_err: null, receipt: { memo: r.memo, snapshot_sha256: SHA, decision16: r.decision16, decision_canon: r.decision_canon, verdict: r.verdict }, stored_snapshot_sha256: SHA, rederived_snapshot_sha256: SHA, recheck: { ...recheck, quote: { inAmount: inp2.quote.inAmount, outAmount: inp2.quote.outAmount } }, fee_payer: PAYER, memo_signers: [PAYER] });
    expect(v.pass).toBe(true);
    expect(v.checks.find((c) => c.name.startsWith('verdict follows'))?.detail).toContain('REFUSE:USUAL');
  });
  it.each([
    ['a forged line (memo + decision16 rewritten to match)', forged({ L: '99.00' })],
    ['a forged usual cost', forged({ structural_bps: '30.00' })],
    ['a forged premium', forged({ premium_bps: '1.00' })],
    ['a stored snapshot whose u does not give the stored u', { recheck: { ...recheck, snapshot: { ...recheck.snapshot, u_raw_bps: 6 } } }],
    ['a stored move that the previous snapshot does not give (move is not in the hash)', { recheck: { ...recheck, snapshot: { ...recheck.snapshot, ts: '2026-12-12T03:00:05Z' }, prev: { P: 180, ts: '2026-12-12T02:59:05Z' } } }],
    ['no stored snapshot / frozen params', { recheck: null }],
    ['a fill below min-out', { fill: { usdc_spent_raw: inp.quote.inAmount, stock_received_raw: (BigInt(ok.min_out!) - 1n).toString() } }],
    ['more USDC spent than judged', { fill: { usdc_spent_raw: (BigInt(inp.quote.inAmount) + 1n).toString(), stock_received_raw: inp.quote.outAmount } }],
    ['a T1 whose fill cannot be read', { fill: null }],
    ['a memo signed by someone other than the fee payer', { memo_signers: ['Other1111111111111111111111111111111111111'] }],
    ['a receipt filed under another wallet', { wallet: 'Other1111111111111111111111111111111111111' }],
    ['a swap whose on-chain slippage is looser than the line (memo says one thing, Jupiter enforced another)', { onchain_route: { slippage_bps: 500 } }],
    ['a T1 whose Jupiter instruction does not carry the judged quote', { onchain_route: null }],
  ])('the re-run fails on %s', (_n, over) => expect(verifyReceipt({ ...base, ...over } as typeof base).pass).toBe(false));
  it('fillOfTx reads the signer\'s own deltas (stock ATA created in the tx → no pre balance)', () => {
    const W = 'Fu11UserWa11et1111111111111111111111111111', other = 'Other1111111111111111111111111111111111111';
    const tx = { meta: {
      preTokenBalances: [{ owner: W, mint: USDC_MINT, uiTokenAmount: { amount: '9000000' } }, { owner: other, mint: MINT, uiTokenAmount: { amount: '5' } }],
      postTokenBalances: [{ owner: W, mint: USDC_MINT, uiTokenAmount: { amount: '4000000' } }, { owner: W, mint: MINT, uiTokenAmount: { amount: '2775000' } }, { owner: other, mint: MINT, uiTokenAmount: { amount: '0' } }],
    } };
    expect(fillOfTx(tx, W, MINT)).toEqual({ usdc_spent_raw: '5000000', stock_received_raw: '2775000' });
    expect(fillOfTx({}, W, MINT)).toBeNull();
  });
  it.each([
    ['a different on-chain memo', { memo_onchain: ok.memo!.replace('|FILL|', '|REFUSE:USUAL|') }],
    ['a failed transaction', { tx_err: { InstructionError: [2, 'Custom(6001)'] } }],
    ['a snapshot that is not stored', { stored_snapshot_sha256: null }],
    ['raw pages that re-derive a different hash', { rederived_snapshot_sha256: 'b'.repeat(64) }],
    ['tampered decision inputs', { receipt: { ...base.receipt, decision_canon: { ...ok.decision_canon!, tau: '5.00' } } }],
    ['a FILL memo filed as a refusal receipt', { kind: 'T2' as const }],
  ])('fails on %s', (_n, over) => expect(verifyReceipt({ ...base, ...over } as typeof base).pass).toBe(false));
});

describe('review fixes (pre-freeze QA r1)', () => {
  it('the worst price min-out allows never exceeds the line (1,000 random FILLs)', () => {
    let s = 11;
    const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
    let n = 0;
    for (let i = 0; i < 1000; i++) {
      const r = evaluate(input(rnd() * 30 - 15, { tau_bps: Math.round(rnd() * 100), cap_bps: rnd() < 0.3 ? 5 + rnd() * 60 : null }));
      if (r.verdict !== 'FILL') continue;
      n++;
      const line = r.cap_bps != null ? Math.min(r.L_bps!, r.cap_bps) : r.L_bps!;
      expect(r.worst_premium_bps!).toBeLessThanOrEqual(line + 0.01);
    }
    expect(n).toBeGreaterThan(100);
  });
  it('slippage is the largest integer keeping the worst fill inside the line (p=30, L=50 → 19, not 20)', () => {
    const r = evaluate(input(30, { tau_bps: 33 })); // L = 17 + 33 = 50
    expect(r.L_bps).toBe(50);
    expect(r.slippage_bps).toBe(19);
  });
  it('a negative τ on an uncalibrated size returns NO_REFERENCE instead of throwing', () => {
    const r = evaluate(input(5, { tau_bps: -5, calib: { params_version: 'p', floor_bps: 5, floor_ok: true, structural_bps: null, structural_src: 'none' } }));
    expect(r.verdict).toBe('NO_REFERENCE');
  });
  it('better-than-usual is only ever flagged on a FILL', () => {
    expect(evaluate(input(2, { cap_bps: 1 })).better_than_usual).toBe(false);
  });
});

describe('P1d — memoOfTx survives a pruning RPC (the primary forgot the two receipts within two days)', () => {
  const bundled = JSON.parse(readFileSync(new URL('../../../fixtures/receipt-txs.json', import.meta.url), 'utf8')) as Record<string, any>;
  const T2 = '4GduwxDKYzH1PJ7Lcj7LBBUqQne9jEPykicr8u4n9oqUHvYWs3nnermorYNUBtarxbSrw6kHforu3se8kfQjdg55';
  const rpcNull = (): Rpc => ({ url: 'http://127.0.0.1:9/never', headers: {} });
  it('falls back to the history RPC, then to the bundled copy, and says which', async () => {
    const realFetch = globalThis.fetch;
    const calls: string[] = [];
    globalThis.fetch = (async (url: any) => { calls.push(String(url)); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: String(url).includes('history') ? bundled[T2] : null }), { status: 200 }); }) as any;
    try {
      const viaHistory = await memoOfTx({ url: 'http://primary', headers: {} }, T2, undefined, { history: { url: 'http://history', headers: {} }, bundled: {} });
      expect(viaHistory?.source).toBe('rpc-history');
      expect(viaHistory?.memo?.startsWith('composite:v1|')).toBe(true);
      const viaBundle = await memoOfTx({ url: 'http://primary', headers: {} }, T2, undefined, { history: { url: 'http://primary2', headers: {} }, bundled });
      expect(viaBundle?.source).toBe('bundled-copy');
      expect(viaBundle?.slot).toBe(480488116);
      expect(viaBundle?.err).toBeNull();
      expect(await memoOfTx({ url: 'http://primary', headers: {} }, 'x'.repeat(88), undefined, { history: { url: 'http://primary2', headers: {} }, bundled })).toBeNull();
    } finally { globalThis.fetch = realFetch; }
    expect(calls.length).toBeGreaterThan(0);
    void rpcNull;
  });
});
