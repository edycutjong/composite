// The frozen calibration (config/params.json), written ONCE by scripts/calibrate.ts at the freeze (I8).
// Engine code, config/venues.json and this file freeze together; any later change is a new params_version and
// re-derives every stored snapshot.
import fs from 'node:fs';
import { bucketFor, SIZE_BUCKETS, type SizeBucket } from './calibrate.js';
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
export function loadFrozen(file: URL | string = PARAMS_FILE): FrozenParams | null {
  if (!fs.existsSync(file)) return null;
  const f = JSON.parse(fs.readFileSync(file, 'utf8')) as FrozenParams;
  assertFrozenMatchesCode(f);
  return f;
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
