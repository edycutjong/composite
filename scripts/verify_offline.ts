// I2 in practice: re-derive stored snapshot hashes from their raw pages with the current engine and compare.
//   tsx scripts/verify_offline.ts --raw ../logs/collector [--from ISO] [--to ISO] [--stock nvidia]
// Rows written by an older engine_version are reported separately (they are expected to differ until --rederive).
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE_VERSION, type VenueTable } from '@composite/engine';
import { readTick } from '../apps/collector/src/derive.js';
import { readMintMeta, type MintMeta } from '../apps/collector/src/mint.js';
import { deriveTickFull } from '../apps/collector/src/window.js';
import { db, mintsState } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const RAW = path.resolve(opt('--raw', '../logs/collector')!);
const to = opt('--to', new Date().toISOString())!;
const from = opt('--from', new Date(Date.parse(to) - 3_600_000).toISOString())!;
const stock = opt('--stock');
const ROOT = new URL('..', import.meta.url).pathname;
const venues: VenueTable = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/venues.json'), 'utf8'));
const mints = mintsState(RAW);
const mintMeta = new Map<string, MintMeta>();
for (const m of Object.values(mints)) if (m.primary) mintMeta.set(m.primary, await readMintMeta(m.primary));

const c = db();
await c.connect();
const rows = (await c.query(
  `select stock_id, ts_minute, sha256, raw_file, engine_version from snapshots where ts_minute >= $1 and ts_minute < $2 ${stock ? 'and stock_id = $3' : ''} order by ts_minute`,
  stock ? [from, to, stock] : [from, to])).rows;
await c.end();
const byFile = new Map<string, typeof rows>();
for (const r of rows) byFile.set(r.raw_file, [...(byFile.get(r.raw_file) ?? []), r]);
let match = 0, mismatch = 0, older = 0, missingRaw = 0;
const bad: string[] = [];
for (const [file, rs] of byFile) {
  const p = path.join(RAW, file);
  if (!fs.existsSync(p)) { missingRaw += rs.length; continue; }
  const tick = readTick(p);
  const { snaps } = deriveTickFull(tick, { venues, mints: tick.mints ?? mints, mintMeta }, new Map());
  for (const r of rs) {
    if (r.engine_version !== ENGINE_VERSION) { older++; continue; }
    const s = snaps.find((x) => x.stock_id === r.stock_id);
    if (s?.sha256 === r.sha256) match++;
    else { mismatch++; if (bad.length < 10) bad.push(`${r.stock_id} ${new Date(r.ts_minute).toISOString()} stored ${r.sha256.slice(0, 12)} re-derived ${s?.sha256.slice(0, 12) ?? 'none'}`); }
  }
}
console.log(`verify_offline ${from} → ${to}${stock ? ` (${stock})` : ''}: ${rows.length} stored snapshots · ${ENGINE_VERSION} rows re-derived: ${match} match, ${mismatch} mismatch · older-engine rows skipped: ${older} · raw file missing: ${missingRaw}`);
for (const b of bad) console.log(`  MISMATCH ${b}`);
// A verifier that skipped rows is not a pass: older-engine rows, missing raw pages or an empty window all fail
// (pass --allow-older only while a --rederive is in progress).
const allowOlder = process.argv.includes('--allow-older');
if (!mismatch && (match === 0 || missingRaw > 0 || (older > 0 && !allowOlder))) console.log(`  FAIL: ${match === 0 ? 'nothing re-derived' : missingRaw ? `${missingRaw} rows without raw pages` : `${older} older-engine rows (re-derive them, or --allow-older)`}`);
process.exit(mismatch || match === 0 || missingRaw > 0 || (older > 0 && !allowOlder) ? 1 : 0);
