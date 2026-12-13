// Freezes the OFFLINE verification set: a handful of recorded raw ticks + the stored snapshot rows + the mint metadata
// they were derived with, so `verify_fixtures.ts` can re-derive every hash and re-run both mainnet receipts with the
// network OFF. Run once, here, where the raw pages live (needs DATABASE_URL + RPC for the mint accounts).
//   tsx scripts/freeze_fixtures.ts [--raw ../logs/collector] [--minutes ISO,ISO,…]
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE_VERSION } from '@composite/engine';
import { readMintMeta } from '../apps/collector/src/mint.js';
import { readTick } from '../apps/collector/src/derive.js';
import { db, mintsState, rowToSnapshot } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const RAW = path.resolve(opt('--raw', '../logs/collector')!);
const ROOT = new URL('..', import.meta.url).pathname;
const OUT = path.join(ROOT, 'fixtures/offline');
const receipts: any[] = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/receipts.json'), 'utf8'));
const hero = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/hero-refusal.json'), 'utf8'));
const minutes = (opt('--minutes') ?? [
  '2026-12-11T21:30:00.000Z', // Fri after the close
  hero.snapshot.ts_minute,    // the pinned replay minute (MSTRx $5,000 REFUSED)
  receipts[0].snapshot_minute, // T1 + T2 snapshot minute
  '2026-12-13T01:00:00.000Z', // Sunday, weekend-dark
].join(',')).split(',');

fs.mkdirSync(path.join(OUT, 'raw'), { recursive: true });
const c = db();
await c.connect();
const manifest: any = { _what: 'Frozen offline-verification set (see scripts/verify_fixtures.ts). Raw CoinGecko pages for a few minutes, attributed: Powered by CoinGecko API.', engine_version: ENGINE_VERSION, frozen_at: new Date().toISOString(), ticks: [], receipts: [], mint_meta: {} };
const mintsByTick = mintsState(RAW);
for (const m of [...new Set(minutes)]) {
  const rows = (await c.query('select * from snapshots where ts_minute = $1 and engine_version = $2 order by stock_id', [m, ENGINE_VERSION])).rows;
  if (!rows.length) throw new Error(`no ${ENGINE_VERSION} snapshots at ${m}`);
  const file: string = rows[0].raw_file;
  const dest = path.join(OUT, 'raw', path.basename(file));
  fs.copyFileSync(path.join(RAW, file), dest);
  const tick = readTick(dest);
  for (const mm of Object.values(tick.mints ?? mintsByTick)) if (mm.primary && !manifest.mint_meta[mm.primary]) manifest.mint_meta[mm.primary] = await readMintMeta(mm.primary);
  manifest.ticks.push({ ts_minute: m, file: `raw/${path.basename(file)}`, bytes: fs.statSync(dest).size, stored: rows.map((r: any) => ({ stock_id: r.stock_id, sha256: r.sha256, regime: r.regime })) });
}
for (const rec of receipts) {
  const row = (await c.query('select * from snapshots where stock_id = $1 and ts_minute = $2', [rec.stock, rec.snapshot_minute])).rows[0];
  const pr = (await c.query('select ref_price, ts from snapshots where stock_id = $1 and ts_minute < $2 order by ts_minute desc limit 1', [rec.stock, rec.snapshot_minute])).rows[0];
  manifest.receipts.push({ signature: rec.signature, snapshot: rowToSnapshot(row), raw_file: `raw/${path.basename(row.raw_file)}`, prev: pr ? { P: pr.ref_price == null ? null : Number(pr.ref_price), ts: new Date(pr.ts).toISOString() } : null });
}
await c.end();
manifest.mints = mintsByTick;
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`freeze_fixtures: ${manifest.ticks.length} ticks, ${manifest.receipts.length} receipts, ${Object.keys(manifest.mint_meta).length} mints → ${OUT} (${manifest.ticks.reduce((n: number, t: any) => n + t.bytes, 0)} B raw)`);
