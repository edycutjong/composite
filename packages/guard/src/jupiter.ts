// Jupiter: the quote the guard judges is the SAME response the transaction is built from (architecture step 6).
// The quote is fetched with slippageBps = 0 (accepted, P1a kill test: otherAmountThreshold = outAmount); after the
// verdict, slippageBps = floor(min(L, cap) − premium) is written into that response so Jupiter's on-chain min-out
// encodes the line and the swap reverts rather than fill above it. A sign-time re-quote re-runs the whole guard.
import { ComputeBudgetProgram, PublicKey } from '@solana/web3.js';
import { buildV0, COMPUTE_BUDGET_PROGRAM, loadAlts, MEMO_CU, memoIx, toIx, USDC_MINT, type BuiltTx, type JupIx, type Rpc } from './solana.js';

export const JUP_BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag/swap/v1';
export const JUP_PROGRAM = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4';

export interface JupQuote {
  inputMint: string; outputMint: string; inAmount: string; outAmount: string; otherAmountThreshold: string; slippageBps: number;
  swapMode: string; priceImpactPct: string; routePlan: { swapInfo: { label?: string; ammKey?: string }; percent?: number; bps?: number }[];
  [k: string]: unknown;
}

async function jup(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await fetch(JUP_BASE + path, { ...init, signal: AbortSignal.timeout(20_000) });
  let body: any = null;
  try { body = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, body };
}

/** Buy quote: USDC → stock, exact-in, slippage 0 (the line is applied after the verdict). */
export async function quoteBuy(outputMint: string, usd: number): Promise<{ quote: JupQuote; fetched_at: string }> {
  const amount = Math.round(usd * 1e6);
  const fetched_at = new Date().toISOString();
  const r = await jup(`/quote?inputMint=${USDC_MINT}&outputMint=${outputMint}&amount=${amount}&slippageBps=0&swapMode=ExactIn`);
  if (r.status !== 200 || !r.body?.outAmount) throw new Error(`jupiter quote HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 200)}`);
  return { quote: r.body as JupQuote, fetched_at };
}

export const routeLabels = (q: Pick<JupQuote, 'routePlan'>) => (q.routePlan ?? []).map((h) => h.swapInfo?.label ?? '?');

/** The judged quote with the line written in: min-out = outAmount·(10000 − s)/10000 (Jupiter's own arithmetic). */
export function lockLine(q: JupQuote, slippageBps: number): JupQuote {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000) throw new RangeError(`slippageBps ${slippageBps}`);
  const min = (BigInt(q.outAmount) * BigInt(10_000 - slippageBps)) / 10_000n;
  return { ...q, slippageBps, otherAmountThreshold: min.toString() };
}

export interface SwapIxs {
  computeBudgetInstructions?: JupIx[]; setupInstructions?: JupIx[]; swapInstruction: JupIx; cleanupInstruction?: JupIx | null;
  otherInstructions?: JupIx[]; addressLookupTableAddresses?: string[]; computeUnitLimit?: number;
}

export async function swapInstructions(q: JupQuote, user: string): Promise<SwapIxs> {
  const r = await jup('/swap-instructions', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quoteResponse: q, userPublicKey: user, dynamicSlippage: false, wrapAndUnwrapSol: false, dynamicComputeUnitLimit: true }),
  });
  if (r.status !== 200 || !r.body?.swapInstruction) throw new Error(`swap-instructions HTTP ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body as SwapIxs;
}

/**
 * Read the route arguments back out of the swap instruction data: find (in_amount u64 LE, quoted_out_amount u64 LE)
 * and the slippage_bps u16 that follows — the values the Jupiter program checks on-chain. Layout-agnostic scan so it
 * holds for route / shared_accounts_route and their v2 forms; returns null if the pattern is absent.
 */
export function decodeRouteArgs(ix: JupIx, inAmount: string, quotedOut: string): { in_amount: string; quoted_out_amount: string; slippage_bps: number; offset: number } | null {
  const d = Buffer.from(ix.data, 'base64');
  const a = BigInt(inAmount), b = BigInt(quotedOut);
  for (let i = 8; i + 18 <= d.length; i++) {
    if (d.readBigUInt64LE(i) === a && d.readBigUInt64LE(i + 8) === b) return { in_amount: inAmount, quoted_out_amount: quotedOut, slippage_bps: d.readUInt16LE(i + 16), offset: i };
  }
  return null;
}

export interface GuardedSwapTx extends BuiltTx { memo_bytes: number; route_args: ReturnType<typeof decodeRouteArgs>; alts: number; quote: JupQuote }

/** T1 shape: Jupiter swap (line locked into min-out) + memo, ONE transaction, unsigned. */
export async function buildGuardedSwap(r: Rpc, user: string, judged: JupQuote, slippageBps: number, memo: string): Promise<GuardedSwapTx> {
  const q = lockLine(judged, slippageBps);
  const si = await swapInstructions(q, user);
  const payer = new PublicKey(user);
  // Jupiter's dynamic CU limit covers the swap only; the memo needs its own budget, so the limit is replaced (ix tag 2 =
  // SetComputeUnitLimit) by the swap's measured limit + MEMO_CU. Jupiter's price instruction is kept as is.
  const cb = (si.computeBudgetInstructions ?? []).filter((ix) => !(ix.programId === COMPUTE_BUDGET_PROGRAM && Buffer.from(ix.data, 'base64')[0] === 2));
  const swapCu = si.computeUnitLimit ?? 300_000;
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: Math.min(1_400_000, swapCu + MEMO_CU) }),
    ...cb.map(toIx),
    ...(si.setupInstructions ?? []).map(toIx),
    toIx(si.swapInstruction),
    ...(si.cleanupInstruction ? [toIx(si.cleanupInstruction)] : []),
    memoIx(memo, payer),
  ];
  const alts = await loadAlts(r, si.addressLookupTableAddresses ?? []);
  const built = await buildV0(r, payer, ixs, alts);
  const route_args = decodeRouteArgs(si.swapInstruction, q.inAmount, q.outAmount);
  // The instruction must carry exactly the judged quote and the verdict's slippage; anything else is refused.
  if (route_args && route_args.slippage_bps !== slippageBps) throw new Error(`swap instruction slippage ${route_args.slippage_bps} ≠ verdict ${slippageBps}`);
  return { ...built, memo_bytes: Buffer.byteLength(memo, 'utf8'), route_args, alts: alts.length, quote: q };
}
