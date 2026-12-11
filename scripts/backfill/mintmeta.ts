// Writes scripts/backfill/mintmeta.json (decimals + Token-2022 scaled-UI multiplier per Solana mint, read on-chain) and the
// CoinGecko USDC/USD hourly chart used by analyze.mjs.   env: COINGECKO_API_KEY, RPC_URL (+RPC_TOKEN)
//   pnpm tsx scripts/backfill/mintmeta.ts
import fs from 'node:fs'; import zlib from 'node:zlib';
import { readMintMeta } from '../../apps/collector/src/mint.js';
const D = new URL('./', import.meta.url).pathname;
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY! };
const STOCKS = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a', 'apple', 'circle-internet-group', 'meta-platforms', 'coinbase', 'amazon', 'microsoft'];
const out: Record<string, unknown> = {};
for (const id of STOCKS) {
  const t: any = await (await fetch(`https://pro-api.coingecko.com/api/v3/rwas/${id}?tokens=true`, { headers: H })).json();
  for (const tok of (t.tokens ?? []).filter((x: any) => x.platforms?.solana)) {
    const m = await readMintMeta(tok.platforms.solana);
    out[m.mint] = { coin_id: tok.id, dec: m.decimals, mult: m.mult, new_mult: m.new_mult, new_mult_effective_ts: m.new_mult_effective_ts, program: m.program };
  }
}
fs.writeFileSync(D + 'mintmeta.json', JSON.stringify(out, null, 1));
fs.mkdirSync(D + 'raw', { recursive: true });
const u = await (await fetch('https://pro-api.coingecko.com/api/v3/coins/usd-coin/market_chart?vs_currency=usd&days=31', { headers: H })).json();
fs.writeFileSync(D + 'raw/chart-usd-coin.json.gz', zlib.gzipSync(JSON.stringify(u)));
console.log('mints', Object.keys(out).length);
