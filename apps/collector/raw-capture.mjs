#!/usr/bin/env node
// Composite raw-capture loop (WP1 step i).
// Records the raw inputs the reference engine is derived from — every page, with its fetch time — so any
// snapshot can be re-derived later from disk (pre-freeze snapshots are re-derived from these pages).
// Zero dependencies: Node >= 20 (global fetch, fs.statfsSync, zlib).
//
//   node apps/collector/raw-capture.mjs --out <dir> [--once]
//
// Env: COINGECKO_API_KEY (or COINGECKO_ENV_FILE pointing at a KEY=VALUE file). The key is sent only as the
// `x-cg-pro-api-key` header and is never written to disk or logs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : dflt;
};
const ONCE = args.includes('--once');
const OUT = path.resolve(arg('--out', './collector-out'));

const CG_BASE = process.env.CAPTURE_CG_BASE || 'https://pro-api.coingecko.com/api/v3'; // override only for fault-injection tests
const JUP_BASE = process.env.JUPITER_BASE || 'https://lite-api.jup.ag/swap/v1';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

// Core candidates every minute; hedges every 5 minutes (the 4 core stocks are selected by the kill test).
const CORE = (process.env.CAPTURE_CORE || 'nvidia,tesla,microstrategy,alphabet-class-a').split(',');
const HEDGE = (process.env.CAPTURE_HEDGE ?? '').split(',').filter(Boolean); // hedges dropped after the 2026-12-11 kill test (core 4 only); CAPTURE_HEDGE=apple,… to add
const QUOTE_SIZES_USD = [50, 500, 5000, 25000];
const TICK_MS = 60_000;
const TRADES_EVERY = 5; // ticks
const META_EVERY = 60; // ticks (token map + /key)
const MAX_TICKER_PAGES = 5;
const CREDIT_CEILING = Number(process.env.CAPTURE_CREDIT_CEILING || 110_000); // own CoinGecko calls (retries included)
// The key is shared with other projects: stop when the key's own monthly remainder (read hourly from /key) falls below this.
const SHARED_RESERVE = Number(process.env.CAPTURE_SHARED_RESERVE || 25_000);
const MIN_FREE_GIB = 5;

function loadKey() {
  if (process.env.COINGECKO_API_KEY) return process.env.COINGECKO_API_KEY.trim();
  const f = process.env.COINGECKO_ENV_FILE;
  if (!f) throw new Error('COINGECKO_API_KEY not set (or COINGECKO_ENV_FILE)');
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?COINGECKO_API_KEY\s*=\s*['"]?([^'"\s]+)['"]?/);
    if (m) return m[1];
  }
  throw new Error('COINGECKO_API_KEY not found in env file');
}
const KEY = loadKey();

fs.mkdirSync(OUT, { recursive: true });
const STATE_FILE = path.join(OUT, 'state.json');
const LOG_FILE = path.join(OUT, 'capture.log');
const HEARTBEAT = path.join(OUT, 'heartbeat.json');
const state = fs.existsSync(STATE_FILE)
  ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  : { cg_calls: 0, jup_calls: 0, ticks: 0, started_at: new Date().toISOString(), mints: {}, depth_ok: null };

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}\n`;
  fs.appendFileSync(LOG_FILE, line);
  if (ONCE) process.stdout.write(line);
}
function saveState() {
  fs.writeFileSync(STATE_FILE + '.tmp', JSON.stringify(state, null, 1));
  fs.renameSync(STATE_FILE + '.tmp', STATE_FILE);
}
function freeGiB() {
  const s = fs.statfsSync(OUT);
  return (s.bavail * s.bsize) / 2 ** 30;
}

async function get(source, url, headers = {}) {
  const t0 = Date.now();
  const rec = { source, url, fetched_at: new Date(t0).toISOString() };
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(25_000) });
    rec.status = res.status;
    const ra = res.headers.get('retry-after');
    if (ra) rec.retry_after = ra;
    const text = await res.text();
    rec.ms = Date.now() - t0;
    rec.received_at = new Date().toISOString();
    try { rec.body = JSON.parse(text); } catch { rec.body_text = text.slice(0, 2000); }
  } catch (e) {
    rec.status = 0;
    rec.ms = Date.now() - t0;
    rec.error = String(e?.message || e);
  }
  return rec;
}
// 429 / 5xx / network error → up to 2 retries inside the minute: Retry-After honoured (≤ 10 s), else 1.5 s·2^n + jitter.
// One shared cooldown so a 429 on one page pauses the parallel calls too. Every attempt counts against the ceiling; the
// failed attempts are kept on the record (`retries`) so the archive shows what happened.
let cooldownUntil = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cg(pathq) {
  const url = CG_BASE + pathq;
  const retries = [];
  for (let attempt = 0; ; attempt++) {
    if (state.cg_calls >= CREDIT_CEILING) return { source: 'coingecko', url, skipped: 'credit-ceiling', retries };
    if (cooldownUntil > Date.now()) await sleep(cooldownUntil - Date.now());
    state.cg_calls++;
    const r = await get('coingecko', url, { 'x-cg-pro-api-key': KEY });
    const transient = r.status === 429 || r.status === 0 || r.status >= 500;
    if (!transient || attempt === 2) { if (retries.length) r.retries = retries; return r; }
    retries.push({ status: r.status, ms: r.ms, at: r.fetched_at, ...(r.retry_after ? { retry_after: r.retry_after } : {}) });
    const wait = Math.min(10_000, Number(r.retry_after) > 0 ? Number(r.retry_after) * 1000 : 1500 * 2 ** attempt + Math.floor(Math.random() * 500));
    if (r.status === 429) cooldownUntil = Math.max(cooldownUntil, Date.now() + wait);
    await sleep(wait);
  }
}
async function jup(pathq) {
  state.jup_calls++;
  return get('jupiter', JUP_BASE + pathq);
}

async function refreshMints(stocks, recs) {
  for (const id of stocks) {
    const r = await cg(`/rwas/${id}?tokens=true`);
    r.kind = 'rwa_tokens'; r.stock = id; recs.push(r);
    const toks = r.body?.tokens;
    if (r.status === 200 && Array.isArray(toks)) {
      const sol = toks
        .filter((t) => t.platforms && t.platforms.solana)
        .map((t) => ({ coin_id: t.id, symbol: t.symbol, mint: t.platforms.solana, issuer: t.issuer_details?.id || null }));
      // Primary quote mint: the xStock if present (deepest Solana liquidity in the 12-09 probe), else the first.
      const primary = sol.find((t) => /xstock/i.test(t.coin_id)) || sol[0] || null;
      state.mints[id] = { solana: sol, primary: primary?.mint || null, refreshed_at: new Date().toISOString() };
    }
  }
}

async function tickers(id, recs) {
  for (let page = 1; page <= MAX_TICKER_PAGES; page++) {
    const depth = state.depth_ok === false ? '' : '&depth=true';
    let r = await cg(`/rwas/${id}/tickers?order=last_traded_at_desc&dex_pair_format=contract_address${depth}&page=${page}`);
    if (depth && r.status >= 400 && r.status < 500 && r.status !== 429) {
      state.depth_ok = false;
      log(`depth=true rejected (${r.status}) on ${id}; dropping it`);
      recs.push({ ...r, kind: 'tickers_depth_probe', stock: id, page });
      r = await cg(`/rwas/${id}/tickers?order=last_traded_at_desc&dex_pair_format=contract_address&page=${page}`);
    } else if (depth && r.status === 200 && state.depth_ok === null) state.depth_ok = true;
    r.kind = 'tickers'; r.stock = id; r.page = page; recs.push(r);
    const n = r.body?.tickers?.length ?? 0;
    if (r.status !== 200 || n < 100) break;
  }
}

async function derivatives(ids, recs) {
  for (let page = 1; page <= 4; page++) {
    const r = await cg(`/derivatives?rwa_ids=${ids.join(',')}&per_page=250&page=${page}`);
    r.kind = 'derivatives'; r.stocks = ids; r.page = page; recs.push(r);
    const n = Array.isArray(r.body) ? r.body.length : 0;
    if (r.status !== 200 || n < 250) break;
  }
}

async function quotes(id, recs) {
  const mint = state.mints[id]?.primary;
  if (!mint) return;
  for (const usd of QUOTE_SIZES_USD) {
    const r = await jup(`/quote?inputMint=${USDC}&outputMint=${mint}&amount=${usd * 1_000_000}&slippageBps=50`);
    r.kind = 'jup_quote'; r.stock = id; r.mint = mint; r.size_usd = usd; recs.push(r);
  }
}

async function trades(id, recs) {
  for (const t of state.mints[id]?.solana || []) {
    const r = await cg(`/onchain/networks/solana/tokens/${t.mint}/trades?include_anomalous=true`);
    r.kind = 'token_trades'; r.stock = id; r.mint = t.mint; r.coin_id = t.coin_id; recs.push(r);
  }
}

function writeTick(tickStart, recs) {
  const d = new Date(tickStart);
  const iso = d.toISOString();
  const dir = path.join(OUT, 'raw', iso.slice(0, 10), iso.slice(11, 13));
  fs.mkdirSync(dir, { recursive: true });
  // Never overwrite: a restart inside the same minute writes a second file for that minute.
  let file = path.join(dir, `${iso.slice(0, 16).replace(/[:]/g, '')}Z.json.gz`);
  if (fs.existsSync(file)) file = file.replace(/\.json\.gz$/, `-t${state.ticks}.json.gz`);
  // v1.1: the token map in force is archived with every tick (state.json is overwritten hourly), so a re-derivation
  // never depends on today's CoinGecko token list. Zero extra calls.
  const payload = { schema: 'composite.raw.v1.1', tick_start: iso, tick: state.ticks, mints: state.mints, records: recs };
  fs.writeFileSync(file + '.tmp', zlib.gzipSync(JSON.stringify(payload)));
  fs.renameSync(file + '.tmp', file);
  return file;
}

let stopping = false;
process.on('SIGTERM', () => { stopping = true; log('SIGTERM — stopping after this tick'); });
process.on('SIGINT', () => { stopping = true; log('SIGINT — stopping after this tick'); });

async function runTick(tickStart) {
  const recs = [];
  const n = state.ticks;
  const hedgeTick = n % TRADES_EVERY === 0;
  const stocks = hedgeTick ? [...CORE, ...HEDGE] : CORE;
  if (n % META_EVERY === 0 || Object.keys(state.mints).length < CORE.length + HEDGE.length) {
    const k = await cg('/key'); k.kind = 'key'; recs.push(k);
    const remaining = Number(k.body?.current_remaining_monthly_calls);
    if (k.status === 200 && Number.isFinite(remaining) && remaining < SHARED_RESERVE) {
      log(`SHARED RESERVE: key has ${remaining} monthly calls left < ${SHARED_RESERVE} — stopping after this tick (other projects share it)`);
      stopping = true;
    }
    await refreshMints([...CORE, ...HEDGE].filter((id) => n % META_EVERY === 0 || !state.mints[id]), recs);
  }
  const cgJobs = [
    ...stocks.map((id) => tickers(id, recs)),
    derivatives(stocks, recs),
    cg(`/rwas/markets?ids=${stocks.join(',')}&per_page=250`).then((r) => recs.push({ ...r, kind: 'rwa_markets' })),
    cg('/simple/price?ids=usd-coin&vs_currencies=usd&include_last_updated_at=true').then((r) => recs.push({ ...r, kind: 'usdc_usd' })),
  ];
  if (n % TRADES_EVERY === 0) cgJobs.push(...stocks.map((id) => trades(id, recs)));
  await Promise.all(cgJobs);
  // Jupiter keyless: sequential to stay polite.
  for (const id of stocks) await quotes(id, recs);
  const file = writeTick(tickStart, recs);
  const bad = recs.filter((r) => r.status !== 200).map((r) => `${r.kind}:${r.stock || ''}:${r.status}${r.skipped ? ':' + r.skipped : ''}`);
  state.ticks++;
  saveState();
  const free = freeGiB();
  fs.writeFileSync(HEARTBEAT, JSON.stringify({
    ts: new Date().toISOString(), tick: n, tick_start: new Date(tickStart).toISOString(), file: path.relative(OUT, file),
    records: recs.length, non200: bad, cg_calls_total: state.cg_calls, jup_calls_total: state.jup_calls,
    free_gib: Number(free.toFixed(2)), pid: process.pid,
  }, null, 1));
  log(`tick ${n} records=${recs.length} non200=${bad.length}${bad.length ? ' [' + bad.slice(0, 8).join(' ') + ']' : ''} cg_total=${state.cg_calls} free=${free.toFixed(1)}GiB -> ${path.relative(OUT, file)}`);
  if (free < MIN_FREE_GIB) { log(`DISK GUARD: ${free.toFixed(2)} GiB free < ${MIN_FREE_GIB} — stopping`); stopping = true; }
  if (state.cg_calls >= CREDIT_CEILING) { log(`CREDIT CEILING ${CREDIT_CEILING} reached — stopping`); stopping = true; }
}

log(`start pid=${process.pid} out=${OUT} core=${CORE.join(',')} hedge=${HEDGE.join(',')} once=${ONCE}`);
for (;;) {
  const tickStart = Math.floor(Date.now() / TICK_MS) * TICK_MS;
  try { await runTick(tickStart); } catch (e) { log(`tick error: ${e?.stack || e}`); }
  if (ONCE || stopping) break;
  const next = tickStart + TICK_MS + 5_000; // 5 s past the minute
  await new Promise((r) => setTimeout(r, Math.max(1_000, next - Date.now())));
  if (stopping) break;
}
log('exit');
