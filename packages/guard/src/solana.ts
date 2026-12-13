// Minimal Solana JSON-RPC + transaction assembly. Server-side only: RPC_URL / RPC_TOKEN never reach a browser.
// This module never holds a private key: it builds UNSIGNED transactions and simulates them (sigVerify off).
import {
  AddressLookupTableAccount, ComputeBudgetProgram, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from '@solana/web3.js';

export const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const TX_MAX_BYTES = 1232;
/** Memo v2 with one signer and a ~155 B composite memo measured 69,680 CU on mainnet simulation (2026-12-11); budget 90k. */
export const MEMO_CU = 90_000;
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

export interface Rpc { url: string; headers: Record<string, string> }

export function rpcFromEnv(env: NodeJS.ProcessEnv = process.env): Rpc {
  if (!env.RPC_URL) throw new Error('RPC_URL not set (server-side env)');
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (env.RPC_TOKEN) headers['x-token'] = env.RPC_TOKEN;
  return { url: env.RPC_URL, headers };
}

export async function rpc<T = any>(r: Rpc, method: string, params: unknown[]): Promise<T> {
  const res = await fetch(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(25_000) });
  const j: any = await res.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result as T;
}

export interface JupIx { programId: string; accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string }
export const toIx = (ix: JupIx) => new TransactionInstruction({
  programId: new PublicKey(ix.programId),
  keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
  data: Buffer.from(ix.data, 'base64'),
});

/** Memo instruction signed by the wallet, so the receipt is attributable to the signer. */
export const memoIx = (text: string, signer: PublicKey) => new TransactionInstruction({
  programId: new PublicKey(MEMO_PROGRAM), keys: [{ pubkey: signer, isSigner: true, isWritable: false }], data: Buffer.from(text, 'utf8'),
});

/** All lookup tables in one getMultipleAccounts round trip (was one getAccountInfo each, sequential). */
export async function loadAlts(r: Rpc, addrs: string[]): Promise<AddressLookupTableAccount[]> {
  if (!addrs.length) return [];
  const res: any = await rpc(r, 'getMultipleAccounts', [addrs, { encoding: 'base64' }]);
  const out: AddressLookupTableAccount[] = [];
  (res?.value ?? []).forEach((v: any, i: number) => {
    if (v) out.push(new AddressLookupTableAccount({ key: new PublicKey(addrs[i]!), state: AddressLookupTableAccount.deserialize(Buffer.from(v.data[0], 'base64')) }));
  });
  return out;
}

export interface BuiltTx { tx: VersionedTransaction; bytes: number; base64: string; blockhash: string; lastValidBlockHeight: number; n_ix: number }

export async function buildV0(r: Rpc, payer: PublicKey, ixs: TransactionInstruction[], alts: AddressLookupTableAccount[] = []): Promise<BuiltTx> {
  const bh: any = await rpc(r, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: bh.value.blockhash, instructions: ixs }).compileToV0Message(alts);
  // One signer, always the payer (the user): anything else would ask the wallet for a signature it does not expect.
  if (msg.header.numRequiredSignatures !== 1 || !msg.staticAccountKeys[0]!.equals(payer)) throw new Error(`transaction needs ${msg.header.numRequiredSignatures} signers — only the user's wallet may sign`);
  const tx = new VersionedTransaction(msg); // unsigned: signature slots are zero-filled, so the size equals the signed size
  const raw = tx.serialize();
  if (raw.length > TX_MAX_BYTES) throw new Error(`transaction is ${raw.length} B > ${TX_MAX_BYTES} B — refusing (a route this large cannot carry the memo)`);
  return { tx, bytes: raw.length, base64: Buffer.from(raw).toString('base64'), blockhash: bh.value.blockhash, lastValidBlockHeight: bh.value.lastValidBlockHeight, n_ix: ixs.length };
}

/** Memo-only refusal receipt (T2): a small priority fee + the memo. No transfer, no swap. */
export async function buildMemoOnly(r: Rpc, payer: PublicKey, memo: string, microLamports = 20_000): Promise<BuiltTx> {
  return buildV0(r, payer, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: MEMO_CU + 10_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
    memoIx(memo, payer),
  ]);
}

export interface SimResult { ok: boolean; err: unknown; unitsConsumed: number | null; logs: string[]; preBalanceNote?: string }

/** Read-only simulation against mainnet: no signature verification, recent blockhash replaced. Moves no funds. */
export async function simulate(r: Rpc, base64: string): Promise<SimResult> {
  const res: any = await rpc(r, 'simulateTransaction', [base64, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]);
  const v = res?.value ?? {};
  return { ok: v.err == null, err: v.err ?? null, unitsConsumed: v.unitsConsumed ?? null, logs: v.logs ?? [] };
}

export interface TxFill { usdc_spent_raw: string; stock_received_raw: string }

/** The owner's own token balance changes in a confirmed transaction (getTransaction, json): USDC out, stock in. Pure. */
export function fillOfTx(tx: any, owner: string, stockMint: string): TxFill | null {
  if (!tx?.meta) return null;
  const sum = (arr: any[] | undefined, mint: string) =>
    (arr ?? []).filter((b) => b.owner === owner && b.mint === mint).reduce((s, b) => s + BigInt(b.uiTokenAmount?.amount ?? '0'), 0n);
  const pre = tx.meta.preTokenBalances, post = tx.meta.postTokenBalances;
  return { usdc_spent_raw: (sum(pre, USDC_MINT) - sum(post, USDC_MINT)).toString(), stock_received_raw: (sum(post, stockMint) - sum(pre, stockMint)).toString() };
}

export interface TxInstructions {
  fee_payer: string;
  /** Every Memo-program instruction: its UTF-8 data and the accounts it names as signers. */
  memos: { text: string; signers: string[] }[];
  /** Data (base64) of every instruction that runs Jupiter v6. */
  jupiter: string[];
}

/**
 * Read a serialized transaction's own instructions (pure). /verify trusts these bytes, never a log line: any program
 * in a transaction can print "Program log: Memo (len …)", but only the Memo program's instruction data is the memo.
 * Program ids and signers are always static keys in a v0 message, so lookup tables are not needed here.
 */
export function parseTxInstructions(base64: string, jupProgram = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'): TxInstructions {
  const msg = VersionedTransaction.deserialize(Buffer.from(base64, 'base64')).message;
  const keys = msg.staticAccountKeys.map((k) => k.toBase58());
  const nSigners = msg.header.numRequiredSignatures;
  const out: TxInstructions = { fee_payer: keys[0]!, memos: [], jupiter: [] };
  for (const ix of msg.compiledInstructions) {
    const program = keys[ix.programIdIndex];
    if (program === MEMO_PROGRAM) out.memos.push({ text: Buffer.from(ix.data).toString('utf8'), signers: ix.accountKeyIndexes.filter((i) => i < nSigners).map((i) => keys[i]!) });
    else if (program === jupProgram) out.jupiter.push(Buffer.from(ix.data).toString('base64'));
  }
  return out;
}

/** Where /verify got the transaction: the primary RPC, a history-capable fallback RPC, or the immutable copy bundled in the repo. */
export type TxSource = 'rpc' | 'rpc-history' | 'bundled-copy';

/** RPC providers prune old transactions (the primary pruned the two receipts within two days). RPC_HISTORY_URL, else the public endpoint (read-only, no secret sent). */
export function historyRpcFromEnv(env: NodeJS.ProcessEnv = process.env): Rpc {
  return { url: env.RPC_HISTORY_URL || 'https://api.mainnet-beta.solana.com', headers: { 'content-type': 'application/json' } };
}

async function getTx(r: Rpc, sig: string): Promise<any | null> {
  try {
    return await rpc(r, 'getTransaction', [sig, { encoding: 'base64', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]);
  } catch (e) {
    // Composite builds v0 transactions; a newer version (-32015) cannot be one of its receipts → "not found", not a crash.
    if (String(e).includes('-32015')) return null;
    throw e;
  }
}

/** A confirmed transaction for /verify: its instructions (memo from the instruction data), status, and the fee payer's fill. `bundled` = confirmed txs saved in the repo (fixtures/receipt-txs.json), used only when no RPC has the signature. */
export async function memoOfTx(r: Rpc, sig: string, stockMint?: string, opts: { history?: Rpc; bundled?: Record<string, any> } = {}): Promise<{ memo: string | null; memos: number; memo_signers: string[]; jupiter: string[]; slot: number | null; blockTime: number | null; err: unknown; signer: string | null; fill: TxFill | null; source: TxSource } | null> {
  let source: TxSource = 'rpc';
  let tx: any = await getTx(r, sig);
  if (!tx && opts.history) { try { tx = await getTx(opts.history, sig); source = 'rpc-history'; } catch { /* fall through to the bundled copy */ } }
  if (!tx && opts.bundled?.[sig]) { tx = opts.bundled[sig]; source = 'bundled-copy'; }
  if (!tx) return null;
  const ixs = parseTxInstructions(tx.transaction[0]);
  const composite = ixs.memos.filter((m) => m.text.startsWith('composite:'));
  const signer = ixs.fee_payer;
  return {
    memo: composite.length === 1 ? composite[0]!.text : null, memos: composite.length, memo_signers: composite[0]?.signers ?? [], jupiter: ixs.jupiter,
    slot: tx.slot ?? null, blockTime: tx.blockTime ?? null, err: tx.meta?.err ?? null, signer, fill: stockMint ? fillOfTx(tx, signer, stockMint) : null, source,
  };
}
