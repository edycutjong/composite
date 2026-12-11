// Seeds config/venues.json from captured raw pages. Rules (conservative; the table is reviewed and committed):
//  spot: any row with a 0x base/target → DEX_EVM; any row with a Solana-address-like base/target or a known Solana DEX
//  identifier → DEX_SOLANA; symbol-only rows on a known centralized/orderbook venue list → CEX_SPOT;
//  known non-Solana on-chain order books → DEX_EVM; anything else stays out of the table (= UNCLASSIFIED, excluded).
//  perps: explicit lists only; anything not positively known to be non-Solana-hosted is left out (= excluded).
// usage: node scripts/seed_venues.mjs <raw-dir> [existing venues.json]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const [rawDir, existingPath] = process.argv.slice(2);
const existing = existingPath && fs.existsSync(existingPath) ? JSON.parse(fs.readFileSync(existingPath, 'utf8')) : { tickers: {}, perps: {} };
const SOLANA_DEX = new Set(['orca', 'raydium', 'raydium2', 'raydium-clmm', 'raydium-cpmm', 'raydium-launchlab', 'meteora', 'meteora-damm-v2', 'meteora-dlmm-pro', 'meteora-dbc', 'manifest', 'byreal', 'hadron', 'zerofi', 'phoenix', 'lifinity', 'lifinity-v2', 'goonfi', 'goonfi-v2', 'humidifi', 'tessera-v', 'solfi', 'obric-v2', 'pumpswap', 'openbook', 'openbook-v2', 'saber', 'stabble', 'invariant', 'crema', 'fluxbeam', 'whirlpool', 'alphaq', 'jupiter']);
const ONCHAIN_NON_SOLANA = new Set(['hyperliquid-spot', 'robinhood-chain-lighter-spot', 'nado-spot', 'gate-dex']);
const SOL_ADDR = /^[A-Za-z0-9]{32,44}$/;
const isEvm = (s) => /^0x[0-9a-f]{40}$/i.test(s || '');
const isSol = (s) => SOL_ADDR.test(s || '') && !/^0x/i.test(s || '');
const seen = new Map(); const perps = new Set();
function* files(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) yield* files(p); else if (p.endsWith('.json.gz')) yield p; } }
for (const f of files(rawDir)) {
  const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)));
  for (const r of j.records || []) {
    if (r.kind === 'tickers' && r.body?.tickers) for (const t of r.body.tickers) {
      const k = t.market.identifier; const e = seen.get(k) || { name: t.market.name, evm: 0, sol: 0, sym: 0 };
      if (isEvm(t.base) || isEvm(t.target)) e.evm++; else if (isSol(t.base) || isSol(t.target)) e.sol++; else e.sym++;
      seen.set(k, e);
    }
    if (r.kind === 'derivatives' && Array.isArray(r.body)) for (const d of r.body) perps.add(d.market);
  }
}
const tickers = { ...existing.tickers };
for (const [k, e] of [...seen].sort()) {
  if (tickers[k]) continue;
  let cls = null, note;
  if (SOLANA_DEX.has(k) || e.sol > 0) { cls = 'DEX_SOLANA'; note = e.sol ? 'Solana-address pairs observed' : 'known Solana DEX'; }
  else if (e.evm > 0 && e.sym === 0) { cls = 'DEX_EVM'; note = 'EVM contract-address pairs observed'; }
  else if (ONCHAIN_NON_SOLANA.has(k)) { cls = 'DEX_EVM'; note = 'non-Solana on-chain order book'; }
  else if (e.evm === 0 && e.sol === 0) { cls = 'CEX_SPOT'; note = 'symbol pairs only (centralized / issuer venue)'; }
  if (cls) tickers[k] = { class: cls, name: e.name, note }; else console.error('UNCLASSIFIED spot', k, e);
}
// Perps: Solana-hosted (excluded from the reference) and unknown-chain (excluded until positively classified).
const PERP_SOLANA = new Set(['GMX Perpetuals V2 (Solana)', 'Phoenix', 'Pacifica', 'Drift Protocol', 'Jupiter Perpetual Exchange', 'Zeta Markets', 'Flash Trade', 'Adrena', 'BULK']);
const PERP_UNKNOWN = new Set(['Antarctic ', 'Antarctic', 'XOX', 'QFEX', 'SoDEX (Futures)', 'TurboFlow', 'Strike Finance', 'Kalshi', 'Polymarket Perps', 'Niza.fun (Futures)', 'BBX']);
const perpTable = { ...existing.perps };
for (const m of [...perps].sort()) {
  if (perpTable[m]) continue;
  if (PERP_SOLANA.has(m) || /solana/i.test(m)) perpTable[m] = { class: 'PERP_SOLANA', note: 'Solana-hosted perp venue' };
  else if (PERP_UNKNOWN.has(m)) console.error('perp left unclassified (chain/instrument not positively known):', m);
  else perpTable[m] = { class: 'PERP_INDEX', note: 'non-Solana perp venue; uses its published index' };
}
const out = { version: new Date().toISOString().slice(0, 10) + '-seed', rules: 'scripts/seed_venues.mjs', tickers, perps: perpTable };
process.stdout.write(JSON.stringify(out, null, 1) + '\n');
