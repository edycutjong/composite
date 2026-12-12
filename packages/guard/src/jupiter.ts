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

export type RouteArgs = NonNullable<ReturnType<typeof decodeRouteArgs>>;

/** Programs a guarded swap may contain. Jupiter's API is a remote service: anything else in its reply is refused. */
export const SWAP_PROGRAMS: ReadonlySet<string> = new Set([
  JUP_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL', // associated token account (setup: create the stock's ATA)
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', // SPL Token (USDC)
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', // Token-2022 (xStocks)
  '11111111111111111111111111111111', // System (ATA rent)
]);

/**
 * Fail closed before anything is put in front of the signer: every instruction from Jupiter's reply runs an allowed
 * program and asks no one but the user to sign; the swap instruction is Jupiter v6's; and it carries the judged
 * (in_amount, quoted_out_amount) with exactly the verdict's slippage — so the on-chain min-out is the line the user saw.
 */
export function assertSwapIxs(si: SwapIxs, judged: Pick<JupQuote, 'inAmount' | 'outAmount'>, slippageBps: number, user: string): RouteArgs {
  // Instructions we would silently drop could be ones the route needs: refuse rather than build a different transaction.
  if ((si.otherInstructions ?? []).length) throw new Error(`Jupiter returned ${si.otherInstructions!.length} otherInstructions — refusing to build without them`);
  if (si.swapInstruction.programId !== JUP_PROGRAM) throw new Error(`swap instruction runs ${si.swapInstruction.programId}, not Jupiter v6 — refusing to build`);
  const all = [...(si.computeBudgetInstructions ?? []), ...(si.setupInstructions ?? []), si.swapInstruction, ...(si.cleanupInstruction ? [si.cleanupInstruction] : [])];
  for (const ix of all) {
    if (!SWAP_PROGRAMS.has(ix.programId)) throw new Error(`unexpected program ${ix.programId} in Jupiter's instructions — refusing to build`);
    for (const a of ix.accounts) if (a.isSigner && a.pubkey !== user) throw new Error(`an instruction asks ${a.pubkey} to sign — only the user's wallet may sign`);
  }
  const ra = decodeRouteArgs(si.swapInstruction, judged.inAmount, judged.outAmount);
  if (!ra) throw new Error('the judged (in_amount, quoted_out_amount) is not in the swap instruction — refusing to build');
  if (ra.slippage_bps !== slippageBps) throw new Error(`swap instruction slippage ${ra.slippage_bps} ≠ verdict ${slippageBps}`);
  return ra;
}

export interface GuardedSwapTx extends BuiltTx { memo_bytes: number; route_args: RouteArgs; alts: number; quote: JupQuote }

/** T1 shape: Jupiter swap (line locked into min-out) + memo, ONE transaction, unsigned. */
export async function buildGuardedSwap(r: Rpc, user: string, judged: JupQuote, slippageBps: number, memo: string): Promise<GuardedSwapTx> {
  const q = lockLine(judged, slippageBps);
  const si = await swapInstructions(q, user);
  // Checked before any RPC work: a reply that fails here never becomes a transaction.
  const route_args = assertSwapIxs(si, q, slippageBps, user);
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
  return { ...built, memo_bytes: Buffer.byteLength(memo, 'utf8'), route_args, alts: alts.length, quote: q };
}
