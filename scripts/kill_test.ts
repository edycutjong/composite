// Day-0 kill test (criteria written before the build): 10 tokenized stocks while NYSE is closed — `/rwas/{id}/tickers` shows ≥ 2
// venues priced in the last 5 min; else pools-only fallback or kill. Plus the binding engine gate and the P1a probes.
//
//   pnpm kill-test [--json out.json]        env: COINGECKO_API_KEY, RPC_URL (+RPC_TOKEN), optional DATABASE_URL
//
// Read-only: no transaction is signed or sent. The swap-instructions probe uses a throwaway, unfunded public key.
import fs from 'node:fs';
import { AddressLookupTableAccount, ComputeBudgetProgram, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js';
import { computeReference, PARAMS, type RwaTicker, type VenueTable } from '../packages/engine/src/index.js';
import { readMintMeta, rpcCall, type MintMeta } from '../apps/collector/src/mint.js';

const CG = 'https://pro-api.coingecko.com/api/v3';
const JUP = process.env.JUPITER_BASE || 'https://lite-api.jup.ag/swap/v1';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const STOCKS = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a', 'apple', 'circle-internet-group', 'meta-platforms', 'coinbase', 'amazon', 'microsoft'];
const KEY = process.env.COINGECKO_API_KEY;
if (!KEY) throw new Error('COINGECKO_API_KEY not set');
const venues: VenueTable = JSON.parse(fs.readFileSync(new URL('../config/venues.json', import.meta.url), 'utf8'));
const out: Record<string, any> = { started_at: new Date().toISOString(), engine_params: PARAMS };
let cgCalls = 0;
async function cg(p: string) {
  cgCalls++;
  const r = await fetch(CG + p, { headers: { 'x-cg-pro-api-key': KEY! } });
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
async function jup(p: string, init?: RequestInit) {
  const r = await fetch(JUP + p, init);
  return { status: r.status, body: (await r.json().catch(() => null)) as any };
}
const line = (s: string) => { console.log(s); (out.lines ??= []).push(s); };

// 1. Key identity (no secret printed): plan + counters.
const key0 = (await cg('/key')).body;
out.key_before = key0;
line(`key: plan=${key0?.plan} rpm=${key0?.rate_limit_request_per_minute} monthly=${key0?.monthly_call_credit} used=${key0?.current_total_monthly_calls}`);

// 2. Per stock: all ticker pages (+ depth), mints, pools, engine gate.
const derivs: any[] = [];
for (let page = 1; page <= 6; page++) {
  const r = await cg(`/derivatives?rwa_ids=${STOCKS.join(',')}&per_page=250&page=${page}`);
  if (r.status !== 200 || !Array.isArray(r.body)) { line(`derivatives page ${page}: HTTP ${r.status}`); break; }
  derivs.push(...r.body);
  if (r.body.length < 250) break;
}
const now = new Date();
const nowS = now.getTime() / 1000;
const perpAges = derivs.filter((d) => d.last_traded_at).map((d) => nowS - d.last_traded_at).sort((a, b) => a - b);
line(`derivatives: ${derivs.length} rows; perp last_traded_at age p50=${Math.round(perpAges[perpAges.length >> 1] ?? NaN)}s p90=${Math.round(perpAges[Math.floor(perpAges.length * 0.9)] ?? NaN)}s`);
const rows: any[] = [];
const mintMetas: Record<string, MintMeta | string> = {};
for (const id of STOCKS) {
  const tickers: RwaTicker[] = [];
  let pages = 0;
  for (let page = 1; page <= 6; page++) {
    const r = await cg(`/rwas/${id}/tickers?order=last_traded_at_desc&dex_pair_format=contract_address&depth=true&page=${page}`);
    pages++;
    if (r.status !== 200) { line(`${id} tickers page ${page}: HTTP ${r.status}`); break; }
    tickers.push(...(r.body?.tickers ?? []));
    if ((r.body?.tickers?.length ?? 0) < 100) break;
  }
  const tok = await cg(`/rwas/${id}?tokens=true`);
  const sol = (tok.body?.tokens ?? []).filter((t: any) => t.platforms?.solana).map((t: any) => ({ coin_id: t.id, mint: t.platforms.solana }));
  const primary = sol.find((t: any) => /xstock/.test(t.coin_id)) ?? sol[0] ?? null;
  let poolMax = 0, poolTop: any = null;
  if (primary) {
    const pools = await cg(`/onchain/networks/solana/tokens/${primary.mint}/pools`);
    for (const p of pools.body?.data ?? []) {
      const rv = Number(p.attributes?.reserve_in_usd ?? 0);
      if (rv > poolMax) { poolMax = rv; poolTop = { name: p.attributes?.name, dex: p.relationships?.dex?.data?.id, address: p.attributes?.address, reserve_usd: rv }; }
    }
    try { mintMetas[id] = await readMintMeta(primary.mint); } catch (e) { mintMetas[id] = `ERR ${(e as Error).message}`; }
  }
  const ref = computeReference({ stock_id: id, now, tickers, derivatives: derivs, solanaMints: sol.map((s: any) => s.mint), venues });
  // Decided test: distinct NON-Solana venues with a fresh (≤ 300 s), unflagged price.
  const fresh = ref.constituents.filter((c) => c.status !== 'solana-venue' && c.status !== 'solana-identity' && c.venue_class !== 'PERP_INDEX' && c.age_s != null && c.age_s <= PARAMS.age_max_s && !['flag-stale', 'flag-anomaly', 'no-price'].includes(c.status));
  const freshVenues = new Set(fresh.map((c) => c.venue_id)).size;
  // Early-stop check: with order=last_traded_at_desc, would stopping at the first page whose oldest row is stale lose eligible rows?
  let earlyStopPages = 0;
  for (let i = 0; i < tickers.length; i += 100) {
    earlyStopPages++;
    const pageRows = tickers.slice(i, i + 100);
    const oldest = Math.min(...pageRows.map((t) => (t.last_traded_at ? Date.parse(t.last_traded_at) / 1000 : 0)));
    if (nowS - oldest > PARAMS.age_max_s) break;
  }
  const keptRows = new Set(tickers.slice(0, earlyStopPages * 100));
  const eligibleLost = ref.constituents.filter((c, i) => i < tickers.length && c.status === 'eligible' && !keptRows.has(tickers[i]!)).length;
  const depthRows = tickers.filter((t: any) => t.cost_to_move_up_usd != null).length;
  const depthFreshNonSol = ref.constituents.filter((c, i) => i < tickers.length && c.status === 'eligible' && (tickers[i] as any).cost_to_move_up_usd != null).length;
  const row = {
    id, pages, tickers: tickers.length, fresh_nonsolana_venues: freshVenues, decided_pass: freshVenues >= 2,
    engine: { verdict: ref.verdict, reasons: ref.reasons, P: ref.P, P_spot: ref.P_spot, u_raw_bps: ref.u_raw_bps, n_venues: ref.n_venues, n_classes: ref.n_classes, n_eff: ref.n_eff, ref_age_s: ref.ref_age_s, top_issuer_share: ref.top_issuer_share, counts: ref.counts, identity_only: ref.identity_only_excluded, unclassified: ref.unclassified_venues },
    engine_gate: ref.n_venues >= PARAMS.min_venues && ref.n_classes >= PARAMS.min_classes && (ref.n_eff ?? 0) >= PARAMS.fill_min_n_eff,
    solana_mints: sol, primary: primary?.mint ?? null, pool_top: poolTop, pool_gate: poolMax >= 100_000,
    early_stop_pages: earlyStopPages, early_stop_eligible_lost: eligibleLost, depth_rows: depthRows, depth_eligible_rows: depthFreshNonSol,
  };
  rows.push(row);
  line(`${id.padEnd(22)} fresh non-Solana venues=${String(freshVenues).padStart(3)} ${row.decided_pass ? 'PASS' : 'FAIL'} | engine ${ref.verdict} venues=${ref.n_venues} classes=${ref.n_classes} n_eff=${ref.n_eff?.toFixed(2)} u_raw=${ref.u_raw_bps?.toFixed(1)}bps ref_age=${ref.ref_age_s}s gate=${row.engine_gate ? 'PASS' : 'FAIL'} | top pool $${Math.round(poolMax).toLocaleString('en-US')} ${row.pool_gate ? 'PASS' : 'FAIL'} | early-stop lost=${eligibleLost} depth rows=${depthRows} (eligible ${depthFreshNonSol})`);
}
out.stocks = rows;
out.mint_meta = mintMetas;
const decidedPass = rows.every((r) => r.decided_pass);
const bindingOk = rows.filter((r) => r.engine_gate && r.pool_gate).length;
line(`DECIDED TEST (≥ 2 fresh venues on all 10): ${decidedPass ? 'PASS' : 'FAIL'} (${rows.filter((r) => r.decided_pass).length}/10)`);
line(`BINDING GATE (engine gate + Solana pool ≥ $100k): ${bindingOk} stocks ${bindingOk >= 2 ? 'PASS (≥ 2)' : 'FAIL'}`);

// 3. Jupiter probes on NVDA's primary mint at $5,000.
const nv = rows.find((r) => r.id === 'nvidia');
const nvMeta = mintMetas.nvidia as MintMeta;
const q0 = await jup(`/quote?inputMint=${USDC}&outputMint=${nv.primary}&amount=${5000 * 1e6}&slippageBps=0`);
out.jup_quote_slip0 = { status: q0.status, outAmount: q0.body?.outAmount, otherAmountThreshold: q0.body?.otherAmountThreshold, slippageBps: q0.body?.slippageBps, priceImpactPct: q0.body?.priceImpactPct, route: q0.body?.routePlan?.map((h: any) => h.swapInfo?.label) };
line(`jupiter slippageBps=0: HTTP ${q0.status} outAmount=${q0.body?.outAmount} otherAmountThreshold=${q0.body?.otherAmountThreshold} (equal: ${q0.body?.outAmount === q0.body?.otherAmountThreshold}) route=${out.jup_quote_slip0.route?.join('>')}`);
const q50 = await jup(`/quote?inputMint=${USDC}&outputMint=${nv.primary}&amount=${50 * 1e6}&slippageBps=50`);
const q25k = await jup(`/quote?inputMint=${USDC}&outputMint=${nv.primary}&amount=${25000 * 1e6}&slippageBps=50`);
if (q50.status === 200 && q25k.status === 200) {
  const e50 = 50 / Number(q50.body.outAmount), e25 = 25000 / Number(q25k.body.outAmount);
  line(`priceImpactPct unit: $25k quote priceImpactPct=${q25k.body.priceImpactPct}; measured eff worsening vs $50 = ${((e25 / e50 - 1) * 100).toFixed(4)} % → ${Math.abs(Number(q25k.body.priceImpactPct) * 100 - (e25 / e50 - 1) * 100) < Math.abs(Number(q25k.body.priceImpactPct) - (e25 / e50 - 1) * 100) ? 'fraction (×100 = %)' : 'percent'} (compared, not assumed)`);
}
// swap-instructions with a throwaway public key (no funds, never signed for broadcast), memo appended, size measured.
const user = Keypair.generate();
const si = q0.status === 200 ? await jup('/swap-instructions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: q0.body, userPublicKey: user.publicKey.toBase58(), dynamicSlippage: false, wrapAndUnwrapSol: false }) }) : { status: 0, body: null };
out.swap_instructions = { status: si.status, keys: si.body ? Object.keys(si.body) : null, error: si.body?.error ?? null };
line(`swap-instructions: HTTP ${si.status} keys=${out.swap_instructions.keys?.join(',')}`);
const memoAcct: any = await rpcCall('getAccountInfo', [MEMO, { encoding: 'base64' }]);
out.memo_program = { id: MEMO, executable: memoAcct?.value?.executable ?? null, owner: memoAcct?.value?.owner ?? null };
line(`memo program ${MEMO}: executable=${out.memo_program.executable} owner=${out.memo_program.owner}`);
if (si.status === 200 && si.body?.swapInstruction) {
  const toIx = (ix: any) => new TransactionInstruction({ programId: new PublicKey(ix.programId), keys: ix.accounts.map((a: any) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(ix.data, 'base64') });
  const alts: AddressLookupTableAccount[] = [];
  for (const addr of si.body.addressLookupTableAddresses ?? []) {
    const info: any = await rpcCall('getAccountInfo', [addr, { encoding: 'base64' }]);
    if (info?.value) alts.push(new AddressLookupTableAccount({ key: new PublicKey(addr), state: AddressLookupTableAccount.deserialize(Buffer.from(info.value.data[0], 'base64')) }));
  }
  const memoText = `composite:v1|buy|${nv.primary}|${'a'.repeat(64)}|FILL|${'b'.repeat(16)}`;
  const memoIx = new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: user.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(memoText, 'utf8') });
  const ixs = [
    ...(si.body.computeBudgetInstructions ?? []).map(toIx),
    ...(si.body.setupInstructions ?? []).map(toIx),
    toIx(si.body.swapInstruction),
    ...(si.body.cleanupInstruction ? [toIx(si.body.cleanupInstruction)] : []),
    memoIx,
  ];
  const bh: any = await rpcCall('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  const msg = new TransactionMessage({ payerKey: user.publicKey, recentBlockhash: bh.value.blockhash, instructions: ixs }).compileToV0Message(alts);
  const tx = new VersionedTransaction(msg);
  tx.sign([user]); // local signature only, to measure the real serialized size; never sent
  const size = tx.serialize().length;
  out.tx_size = { bytes: size, limit: 1232, memo_bytes: Buffer.byteLength(memoText), instructions: ixs.length, alts: alts.length, fits: size <= 1232 };
  line(`tx (swap + memo ${Buffer.byteLength(memoText)} B, ${ixs.length} ix, ${alts.length} ALTs) serialized = ${size} B of 1232 → ${size <= 1232 ? 'FITS' : 'TOO BIG'}`);
  void ComputeBudgetProgram;
}

// 4. Token-2022 multiplier on every primary mint.
for (const [id, m] of Object.entries(mintMetas)) {
  if (typeof m === 'string') line(`mint ${id}: ${m}`);
  else line(`mint ${id}: program=${m.program === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' ? 'Token-2022' : m.program} dec=${m.decimals} mult=${m.mult} new_mult=${m.new_mult} effective=${m.new_mult_effective_ts ? new Date(m.new_mult_effective_ts * 1000).toISOString() : '-'}`);
}

// 5. Non-tokenized RWA entry as an NYSE anchor?
const nt = await cg(`/rwas/markets?include_non_tokenized=true&ids=nvidia,tesla`);
out.non_tokenized = nt.body;
line(`/rwas/markets include_non_tokenized=true: ${JSON.stringify((nt.body ?? []).map((x: any) => ({ id: x.id, keys: Object.keys(x).filter((k) => /market_data/.test(k)) })))}`);

const key1 = (await cg('/key')).body;
out.key_after = key1;
out.cg_calls = cgCalls;
line(`credits: this run made ${cgCalls} CoinGecko calls; /key used ${key0?.current_total_monthly_calls} → ${key1?.current_total_monthly_calls} (counter lags; the shared key also serves the collector)`);
void nvMeta;
out.finished_at = new Date().toISOString();
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 1));
