// The frozen calibration (config/params.json), written ONCE by scripts/calibrate.ts at the freeze (I8).
// Engine code, config/venues.json and this file freeze together; any later change is a new params_version and
// re-derives every stored snapshot.
import fs from 'node:fs';
import { bucketFor, SIZE_BUCKETS, type SizeBucket } from './calibrate.js';
import { sha256Hex } from './canonical.js';
import { ENGINE_VERSION, PARAMS } from './params.js';

export interface StockCalibration {
  floor_bps: number;
  floor_coverage: number;
  /** false when the leave-one-venue-out stability target is not met at 25 bps: published, never arms FILL. */
  floor_ok: boolean;
  /** Buy-side usual route premium per recorded size bucket ($50/$500/$5k/$25k); null = uncalibrated. */
  structural_bps: Record<string, number | null>;
  /** Where a bucket's value came from: 'own' | 'nearest:<bucket>' | 'none'. */
  structural_src: Record<string, string>;
  structural_tape_bps: Record<string, number | null>;
}

export interface FrozenParams {
  /** sha256 of config/venues.json at the freeze (written by calibrate.ts from v1.1 on; v1.0 is pinned in VENUE_PINS). */
  venues_sha256?: string;
  params_version: string;
  engine_version: string;
  frozen_at: string;
  calibration_window: { from: string; to: string; extended: boolean };
  headline: 'beyond-usual' | 'lag-aligned';
  global: typeof PARAMS;
  stocks: Record<string, StockCalibration>;
  notes: string[];
}

export const PARAMS_FILE = new URL('../../../config/params.json', import.meta.url);

/**
 * The frozen calibration, enforced: no file → null (not frozen yet); a file that does not parse, or whose engine version
 * or global params differ from the code's, throws — the freeze is checked in code, not asserted in prose (I8). A change
 * to params.ts after the freeze therefore stops the deriver, the guard CLI, the receipts script and the verifier.
 */
export function loadFrozen(file: URL | string = PARAMS_FILE, venuesFile: URL | string | null = file === PARAMS_FILE ? VENUES_FILE : null): FrozenParams | null {
  if (!fs.existsSync(file)) return null;
  const f = JSON.parse(fs.readFileSync(file, 'utf8')) as FrozenParams;
  assertFrozenMatchesCode(f);
  if (venuesFile) assertVenuesPinned(f, sha256Hex(fs.readFileSync(venuesFile, 'utf8')));
  return f;
}

export const VENUES_FILE = new URL('../../../config/venues.json', import.meta.url);
/**
 * The venue table each freeze ran on (sha256 of config/venues.json): reclassifying a venue changes P and every hash, so
 * it is part of the freeze. v1.0 predates the params.json field — its table is the one in the freeze commit 43eaab5
 * (unchanged since ecac4c9); later freezes write `venues_sha256` into params.json themselves.
 */
const VENUE_PINS: Record<string, string> = { 'params-v1.0-202612120503': '2f9685e4743ac1f89ca31c3545afe027fa3520989b0b8a5a9c1aac83d9ecc3d8' };
export function assertVenuesPinned(f: Pick<FrozenParams, 'params_version'> & { venues_sha256?: string }, venuesSha: string): void {
  const pin = f.venues_sha256 ?? VENUE_PINS[f.params_version];
  if (!pin) throw new Error(`no venue-table pin for ${f.params_version} (I8)`);
  if (pin !== venuesSha) throw new Error(`config/venues.json drifted from the freeze ${f.params_version}: sha256 ${venuesSha.slice(0, 12)} ≠ pinned ${pin.slice(0, 12)} — revert, or re-freeze and --rederive (I8)`);
}

export function assertFrozenMatchesCode(f: Pick<FrozenParams, 'params_version' | 'engine_version' | 'global'>, engineVersion = ENGINE_VERSION, params: Record<string, unknown> = PARAMS as unknown as Record<string, unknown>): void {
  const g = (f.global ?? {}) as Record<string, unknown>;
  const diffs = [...new Set([...Object.keys(g), ...Object.keys(params)])].filter((k) => g[k] !== params[k]).map((k) => `${k}: frozen ${String(g[k])} ≠ code ${String(params[k])}`);
  if (f.engine_version !== engineVersion) diffs.unshift(`engine: frozen ${f.engine_version} ≠ code ${engineVersion}`);
  if (diffs.length) throw new Error(`code drifted from the freeze ${f.params_version}: ${diffs.join('; ')} — revert, or re-freeze as a new params_version and --rederive (I8)`);
}

/** structural_bps for a stock at a size (next larger bucket). null → that stock/size cannot arm FILL. */
export function structuralFor(f: FrozenParams | null, stock: string, sizeUsd: number): { bps: number | null; bucket: SizeBucket | null; src: string } {
  const b = bucketFor(sizeUsd);
  const c = f?.stocks[stock];
  if (b == null || !c) return { bps: null, bucket: b, src: 'none' };
  return { bps: c.structural_bps[String(b)] ?? null, bucket: b, src: c.structural_src[String(b)] ?? 'none' };
}

/** Fill thin buckets from the nearest calibrated bucket of the same stock (labelled), per the thin-calibration rule. */
export function fillNearest(own: Record<string, number | null>): { values: Record<string, number | null>; src: Record<string, string> } {
  const values: Record<string, number | null> = {};
  const src: Record<string, string> = {};
  for (const b of SIZE_BUCKETS) {
    const v = own[String(b)];
    if (v != null) { values[String(b)] = v; src[String(b)] = 'own'; continue; }
    const cands = SIZE_BUCKETS.filter((x) => own[String(x)] != null).sort((x, y) => Math.abs(Math.log(x / b)) - Math.abs(Math.log(y / b)) || x - y);
    if (cands.length) { values[String(b)] = own[String(cands[0])]!; src[String(b)] = `nearest:${cands[0]}`; }
    else { values[String(b)] = null; src[String(b)] = 'none'; }
  }
  return { values, src };
}
