// the real-Solana-transaction proof: two mainnet signatures.
//   T1 = a guarded ≤ $5 buy: Jupiter swap with the guard's line locked into min-out + the composite memo, ONE transaction.
//   T2 = a memo-only refusal receipt: the guard refused a real live quote; the memo commits the snapshot + decision.
//
// PREPARE (agents may run this — no key, nothing signed, nothing sent):
//   tsx scripts/prepare_receipts.ts --wallet <PUBKEY> [--stock nvidia] [--usd 5] [--simulate-as auto|<PUBKEY>]
//   → re-runs the guard on a FRESH Jupiter quote against the latest stored snapshot, builds T1 (only on FILL) and T2
//     (only on a REFUSE), simulates both read-only (sigVerify off), prints sizes, decoded min-out and memos.
//
// SEND (HUMAN ONLY — needs a TTY, an explicit env flag and typing the wallet's first 6 characters):
//   COMPOSITE_HUMAN_SIGNER=yes tsx scripts/prepare_receipts.ts --wallet <PUBKEY> --send T1|T2 --keypair <path/to/id.json>
//   → rebuilds from a fresh quote (a blockhash lives ~60 s, so nothing prepared earlier is ever signed), re-runs the
//     whole guard, signs locally, sends, confirms, and appends the receipt to fixtures/receipts.json.
//
// env: DATABASE_URL, RPC_URL/RPC_TOKEN. The memo and the snapshot hash are re-derivable by /api/verify/{sig} (I4).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { Keypair, PublicKey } from '@solana/web3.js';
import { loadFrozen, SIZE_BUCKETS } from '@composite/engine';
import {
  buildGuardedSwap, buildMemoOnly, evaluate, memoOfTx, quoteBuy, routeLabels, rpc, rpcFromEnv, signTimeCheck, simulate, TX_MAX_BYTES, USDC_MINT,
  type GuardResult, type JupQuote,
} from '@composite/guard';
import { db, guardCalib, guardMint, loadSnapshot, mintsState, RAW_DEFAULT } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const WALLET = opt('--wallet');
const STOCK = opt('--stock', 'nvidia')!;
const USD = Number(opt('--usd', '5'));
const SEND = opt('--send') as 'T1' | 'T2' | undefined;
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
const ROOT = new URL('..', import.meta.url).pathname;
if (!WALLET) { console.error('--wallet <PUBKEY>|auto required (the human\'s wallet; no key is read in prepare mode; auto = simulation signer only)'); process.exit(2); }
// --dry-structural N: PREPARE-ONLY test of the transaction path before the freeze (labelled DRY-RUN in the memo's params). Never with --send.
const DRY = opt('--dry-structural');
if (DRY != null && SEND) { console.error('--dry-structural is prepare-only'); process.exit(2); }
if (SEND && !loadFrozen()) { console.error('the calibration is not frozen yet: nothing may be signed before the freeze'); process.exit(2); }
if (!(USD > 0 && USD <= 5)) { console.error('T1 is capped at $5'); process.exit(2); }
if (WALLET !== 'auto') new PublicKey(WALLET); // validates base58

const r = rpcFromEnv();
const frozen = loadFrozen();
const mints = mintsState(RAW_DEFAULT);
const c = db();
await c.connect();

interface Judged { stock: string; usd: number; quote: JupQuote; fetched_at: string; res: GuardResult; snapshot_minute: string; tau: number; cap: number | null }

async function judge(stock: string, usd: number, tau = 0, cap: number | null = null): Promise<Judged> {
  const mint = mints[stock]!.primary!;
  const snap = await loadSnapshot(c, stock);
  if (!snap) throw new Error(`no stored snapshot for ${stock}`);
  const { quote, fetched_at } = await quoteBuy(mint, usd);
  const now = new Date();
  const res = evaluate({
    side: 'buy', size_usd: usd, now, snapshot: snap, mint: await guardMint(mint, now), usdc_usd: snap.usdc_usd ?? NaN,
    quote: { inputMint: quote.inputMint, outputMint: quote.outputMint, inAmount: quote.inAmount, outAmount: quote.outAmount, routeLabels: routeLabels(quote), fetched_at, priceImpactPct: quote.priceImpactPct },
    calib: DRY != null && !frozen ? { params_version: 'DRY-RUN-not-frozen', floor_bps: 5, floor_ok: true, structural_bps: Number(DRY), structural_src: 'dry-run' } : guardCalib(frozen, stock, usd),
    tau_bps: tau, cap_bps: cap,
  });
  return { stock, usd, quote, fetched_at, res, snapshot_minute: snap.ts_minute, tau, cap };
}

/** A system-owned mainnet account holding ≥ 0.05 SOL and ≥ $25 USDC — used ONLY as the simulation signer (sigVerify off). */
async function findSimSigner(): Promise<string> {
  const largest: any = await rpc(r, 'getTokenLargestAccounts', [USDC_MINT, { commitment: 'confirmed' }]);
  for (const acc of largest.value ?? []) {
    const ta: any = await rpc(r, 'getAccountInfo', [acc.address, { encoding: 'jsonParsed' }]);
    const owner = ta?.value?.data?.parsed?.info?.owner;
    if (!owner) continue;
    const oa: any = await rpc(r, 'getAccountInfo', [owner, { encoding: 'base64' }]);
    if (oa?.value?.owner === '11111111111111111111111111111111' && oa.value.lamports >= 50_000_000 && PublicKey.isOnCurve(new PublicKey(owner).toBytes())) return owner;
  }
  throw new Error('no system-owned USDC holder found for simulation');
}

const line = (j: Judged) => `${j.stock} $${j.usd} · premium ${j.res.premium_bps} bps · line ${j.res.L_bps} (u ${j.res.u_bps} + move ${j.res.move_bps} + usual ${j.res.structural_bps} + τ ${j.tau}${j.cap != null ? `, cap ${j.cap}` : ''}) · ${j.res.verdict}${j.res.reasons.length ? ` (${j.res.reasons.join(', ')})` : ''}`;

// T2 policy cap (bps) for the labelled fallback — the spec's own example policy ("REFUSE:POLICY, cap 20 bps").
const T2_CAP = Number(opt('--t2-cap', '20'));

async function pickRefusal(): Promise<Judged | null> {
  // 1) a natural REFUSE:USUAL on a live quote (core stocks × recorded sizes, τ = 0)
  const scan: Judged[] = [];
  for (const s of CORE) for (const z of SIZE_BUCKETS) {
    const j = await judge(s, z);
    scan.push(j);
    console.log(`  T2 scan: ${line(j)}`);
    if (j.res.verdict === 'REFUSE:USUAL') return j;
  }
  const armed = scan.filter((j) => j.res.verdict === 'FILL' && j.res.premium_bps != null && j.res.L0_bps != null && j.res.structural_bps != null);
  // 2) the labelled Strict preset (τ = −usual) where it actually tightens the line enough to refuse
  const strict = armed.find((j) => j.res.structural_bps! > 0 && j.res.premium_bps! > j.res.L0_bps! - j.res.structural_bps!);
  if (strict) {
    const j = await judge(strict.stock, strict.usd, -strict.res.structural_bps!);
    console.log(`  T2 Strict preset: ${line(j)}`);
    if (j.res.verdict === 'REFUSE:POLICY') return j;
  }
  // 3) the labelled absolute-cap policy (default 20 bps): a real user policy, stamped REFUSE:POLICY, never REFUSE:USUAL
  const capped = armed.filter((j) => j.res.premium_bps! > T2_CAP).sort((x, y) => x.usd - y.usd)[0];
  if (capped) {
    const j = await judge(capped.stock, capped.usd, 0, T2_CAP);
    console.log(`  T2 cap ${T2_CAP} bps policy: ${line(j)}`);
    if (j.res.verdict === 'REFUSE:POLICY') return j;
  }
  return null;
}

const receiptJson = (kind: 'T1' | 'T2', j: Judged) => ({
  kind, stock: j.stock, size_usd: j.usd, verdict: j.res.verdict, memo: j.res.memo, snapshot_sha256: j.res.snapshot_sha256, snapshot_minute: j.snapshot_minute,
  decision16: j.res.decision16, decision_canon: j.res.decision_canon, params_version: DRY != null && !frozen ? 'DRY-RUN-not-frozen' : frozen?.params_version ?? 'uncalibrated', decision_inputs: {
    side: 'buy', size_usd: j.usd, u: j.res.u_bps, move_bps: j.res.move_bps, structural_bps: j.res.structural_bps, tau: j.tau, cap: j.cap, L: j.res.L_bps,
    eff: j.res.eff, premium_bps: j.res.premium_bps, min_out: j.res.min_out,
  }, quote: { inAmount: j.quote.inAmount, outAmount: j.quote.outAmount, fetched_at: j.fetched_at, route: routeLabels(j.quote) }, slippage_bps: j.res.slippage_bps,
});

// ------------------------------------------------------------------ SEND (human only)
if (SEND) {
  if (process.env.COMPOSITE_HUMAN_SIGNER !== 'yes' || !process.stdin.isTTY) { console.error('--send is human-only: run it yourself in a terminal with COMPOSITE_HUMAN_SIGNER=yes'); process.exit(4); }
  const kpPath = opt('--keypair');
  if (!kpPath) { console.error('--keypair <path> required'); process.exit(2); }
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(kpPath, 'utf8'))));
  if (kp.publicKey.toBase58() !== WALLET) { console.error('keypair does not match --wallet'); process.exit(2); }
  const j = SEND === 'T1' ? await judge(STOCK, USD) : await pickRefusal();
  if (!j) { console.error('no refusal available right now — try again in a few minutes'); process.exit(5); }
  console.log(line(j));
  if (SEND === 'T1' && j.res.verdict !== 'FILL') { console.error('the guard did not arm a FILL on this quote — nothing to sign. Wait for a quiet minute and re-run.'); process.exit(5); }
  const built = SEND === 'T1' ? await buildGuardedSwap(r, WALLET, j.quote, j.res.slippage_bps!, j.res.memo!) : await buildMemoOnly(r, new PublicKey(WALLET), j.res.memo!);
  const builtAt = Date.now();
  const sim = await simulate(r, built.base64);
  console.log(`simulation: ${sim.ok ? 'OK' : `FAILED ${JSON.stringify(sim.err)}`} · ${built.bytes} B · ${sim.unitsConsumed} CU`);
  if (!sim.ok) process.exit(6);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ans = await rl.question(`Sign and send ${SEND} from ${WALLET}? Type the first 6 characters of the wallet to confirm: `);
  rl.close();
  if (ans.trim() !== WALLET.slice(0, 6)) { console.error('not confirmed'); process.exit(7); }
  // Sign-time gates (spec): the market may have moved while the human read the numbers, and a blockhash lives ~60–90 s.
  if (SEND === 'T1') {
    const fresh = await judge(STOCK, USD);
    const chk = signTimeCheck(j.res, fresh.res);
    console.log(`sign-time re-quote: ${line(fresh)} → ${chk.reason}`);
    if (!chk.ok) { console.error('the numbers moved since you confirmed — nothing signed; re-run'); process.exit(8); }
  }
  if (Date.now() - builtAt > 60_000) { console.error('the transaction was built more than 60 s ago (blockhash expiry) — nothing signed; re-run'); process.exit(8); }
  built.tx.sign([kp]);
  const sig: string = await rpc(r, 'sendTransaction', [Buffer.from(built.tx.serialize()).toString('base64'), { encoding: 'base64', skipPreflight: false, maxRetries: 3 }]);
  console.log(`sent ${sig}`);
  // Poll until confirmed, or until the blockhash can no longer land (block height past lastValidBlockHeight).
  let st: any = null;
  for (;;) {
    st = (await rpc<any>(r, 'getSignatureStatuses', [[sig], { searchTransactionHistory: true }])).value?.[0];
    if (st?.confirmationStatus === 'confirmed' || st?.confirmationStatus === 'finalized') break;
    if ((await rpc<number>(r, 'getBlockHeight', [{ commitment: 'confirmed' }])) > built.lastValidBlockHeight) break;
    await new Promise((res) => setTimeout(res, 1500));
  }
  if (st?.confirmationStatus !== 'confirmed' && st?.confirmationStatus !== 'finalized') {
    // Never write an unlanded transaction into the judge-facing receipts file.
    console.error(`${sig} did not confirm before its blockhash expired — nothing appended; re-run (check ${`https://solscan.io/tx/${sig}`} first)`);
    await c.end();
    process.exit(9);
  }
  const onchain = await memoOfTx(r, sig, SEND === 'T1' ? j.quote.outputMint : undefined);
  const rec = { ...receiptJson(SEND, j), signature: sig, solscan: `https://solscan.io/tx/${sig}`, wallet: WALLET, status: st?.confirmationStatus ?? 'unknown', tx_err: onchain?.err ?? st?.err ?? null, slot: onchain?.slot ?? null, block_time: onchain?.blockTime ?? null, memo_onchain: onchain?.memo ?? null, fill: onchain?.fill ?? null, bytes: built.bytes };
  const fx = path.join(ROOT, 'fixtures/receipts.json');
  let all: any[] = [];
  try { all = JSON.parse(fs.readFileSync(fx, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  all.push(rec);
  fs.mkdirSync(path.dirname(fx), { recursive: true });
  fs.writeFileSync(fx, JSON.stringify(all, null, 2) + '\n');
  console.log(`${SEND} ${rec.status}${rec.tx_err ? ` ERR ${JSON.stringify(rec.tx_err)}` : ''} → ${rec.solscan}\nappended to fixtures/receipts.json`);
  await c.end();
  process.exit(0);
}

// ------------------------------------------------------------------ PREPARE (agent-safe)
const simAs = opt('--simulate-as', 'auto')!;
const simSigner = simAs === 'auto' ? await findSimSigner() : simAs;
console.log(`prepare receipts · wallet ${WALLET} · params ${frozen?.params_version ?? (DRY != null ? `NOT FROZEN — DRY RUN with structural ${DRY} bps` : 'NOT FROZEN')} · ${new Date().toISOString()}`);
console.log(`simulation signer (read-only, sigVerify off, public funded mainnet account — never the human's wallet, nothing moves): ${simSigner}`);
const report: Record<string, unknown> = { at: new Date().toISOString(), wallet: WALLET, sim_signer: simSigner, params_version: frozen?.params_version ?? null };

const t1 = await judge(STOCK, USD);
console.log(`T1 guard: ${line(t1)}`);
if (t1.res.verdict === 'FILL') {
  for (const who of WALLET === 'auto' ? [simSigner] : [WALLET, simSigner]) {
    const b = await buildGuardedSwap(r, who, t1.quote, t1.res.slippage_bps!, t1.res.memo!);
    const sim = await simulate(r, b.base64);
    const ra = b.route_args;
    const out = { signer: who, bytes: b.bytes, fits: b.bytes <= TX_MAX_BYTES, n_ix: b.n_ix, alts: b.alts, memo_bytes: b.memo_bytes, route_args: ra, min_out: b.quote.otherAmountThreshold, sim_ok: sim.ok, sim_err: sim.err, units: sim.unitsConsumed, memo_logged: sim.logs.some((l) => l.includes('Memo (len')), base64: b.base64 };
    console.log(`T1 unsigned (${who === WALLET ? 'your wallet' : 'sim signer'}): ${b.bytes}/${TX_MAX_BYTES} B · ${b.n_ix} ix · ${b.alts} ALTs · memo ${b.memo_bytes} B · route args ${ra ? `in ${ra.in_amount} quoted_out ${ra.quoted_out_amount} slippage_bps ${ra.slippage_bps}` : 'not decoded'} · simulate ${sim.ok ? 'OK' : `ERR ${JSON.stringify(sim.err)}`} (${sim.unitsConsumed} CU)${out.memo_logged ? ' · memo in logs' : ''}`);
    report[who === WALLET ? 'T1_wallet' : 'T1_sim'] = out;
  }
  report.T1 = receiptJson('T1', t1);
} else console.log('T1: the guard did not arm a FILL on this quote — no T1 built (it is only ever built from a FILL).');

const t2 = await pickRefusal();
if (t2) {
  for (const who of WALLET === 'auto' ? [simSigner] : [WALLET, simSigner]) {
    const b = await buildMemoOnly(r, new PublicKey(who), t2.res.memo!);
    const sim = await simulate(r, b.base64);
    console.log(`T2 unsigned (${who === WALLET ? 'your wallet' : 'sim signer'}): ${b.bytes} B · simulate ${sim.ok ? 'OK' : `ERR ${JSON.stringify(sim.err)}`} (${sim.unitsConsumed} CU)`);
    report[who === WALLET ? 'T2_wallet' : 'T2_sim'] = { bytes: b.bytes, sim_ok: sim.ok, sim_err: sim.err, units: sim.unitsConsumed, base64: b.base64 };
  }
  report.T2 = receiptJson('T2', t2);
} else console.log('T2: no refusal on live quotes right now.');

const dir = path.resolve(ROOT, '..', 'logs', 'receipts');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `prepared-${new Date().toISOString().replace(/[:.]/g, '')}.json`);
fs.writeFileSync(file, JSON.stringify(report, null, 1));
console.log(`report → ${file}`);
const W = WALLET === 'auto' ? '<YOUR_WALLET_PUBKEY>' : WALLET;
console.log(`\nHuman, to sign (each rebuilds from a fresh quote and re-runs the guard; ~60 s blockhash):\n  COMPOSITE_HUMAN_SIGNER=yes pnpm tsx scripts/prepare_receipts.ts --wallet ${W} --stock ${STOCK} --usd ${USD} --send T1 --keypair <path-to-your-keypair.json>\n  COMPOSITE_HUMAN_SIGNER=yes pnpm tsx scripts/prepare_receipts.ts --wallet ${W} --send T2 --keypair <path-to-your-keypair.json>`);
await c.end();
