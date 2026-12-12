// Read-side helpers shared by the guard CLI and the receipts script: stored snapshot + stored quotes + frozen params.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { loadFrozen, PARAMS, structuralFor, type FrozenParams } from '@composite/engine';
import { USDC_MINT, type GuardCalibration, type GuardMint, type GuardSnapshot } from '@composite/guard';
import { multAt, readMintMeta } from '../../apps/collector/src/mint.js';

export const RAW_DEFAULT = path.resolve(new URL('../../..', import.meta.url).pathname, 'logs/collector');

export function db() { return new pg.Client({ connectionString: process.env.DATABASE_URL }); }

export interface StoredSnapshot extends GuardSnapshot { ts_minute: string; usdc_usd: number | null; cg_aggregate: number | null; regime: string | null; P_spot: number | null; u_bps: number | null; engine_version: string }

const num = (x: unknown) => (x == null ? null : Number(x));
export async function loadSnapshot(c: pg.Client, stock: string, minute?: string): Promise<StoredSnapshot | null> {
  const r = minute
    ? await c.query('select * from snapshots where stock_id=$1 and ts_minute=$2', [stock, minute])
    : await c.query('select * from snapshots where stock_id=$1 order by ts_minute desc limit 1', [stock]);
  return r.rows[0] ? rowToSnapshot(r.rows[0]) : null;
}

/** One `snapshots` row → the guard's snapshot (also used on joined rows, so a history needs no per-row query). */
export function rowToSnapshot(x: any): StoredSnapshot {
  return {
    stock_id: x.stock_id, ts: new Date(x.ts).toISOString(), ts_minute: new Date(x.ts_minute).toISOString(), sha256: x.sha256, P: num(x.ref_price), P_spot: num(x.ref_price_spot),
    u_raw_bps: num(x.u_raw_bps), u_bps: num(x.u_bps), move_bps: num(x.move_bps), ref_age_s: num(x.ref_age_s), n_venues: x.n_venues, n_classes: x.n_classes,
    n_eff: num(x.n_eff), verdict_ref: x.verdict_ref, identity_only_excluded: x.identity_only_excluded ?? 0, params_version: x.params_version,
    usdc_usd: num(x.usdc_usd), cg_aggregate: num(x.cg_aggregate), regime: x.regime ?? null, engine_version: x.engine_version,
    perp_share: perpShare(x.venues),
  };
}

/** Realised PERP_INDEX weight from the stored venue rows [venue_id, class, price, vol, age_s, n_rows, weight]. */
export function perpShare(venues: unknown): number | null {
  if (!Array.isArray(venues)) return null;
  return venues.reduce((s: number, v: any) => s + (Array.isArray(v) && v[1] === 'PERP_INDEX' ? Number(v[6]) : 0), 0);
}

export async function loadQuotes(c: pg.Client, stock: string, minute: string) {
  const r = await c.query('select * from jup_quotes where stock_id=$1 and ts_minute=$2 and status=200 order by size_usd', [stock, minute]);
  return r.rows.map((q) => ({
    size_usd: Number(q.size_usd), mint: q.mint as string, inputMint: USDC_MINT, outputMint: q.mint as string, inAmount: String(q.in_amount), outAmount: String(q.out_amount), fetched_at: new Date(q.ts).toISOString(),
    routeLabels: ((q.route ?? []) as unknown[][]).map((h) => String(h[0] ?? '?')), priceImpactPct: q.price_impact_pct,
  }));
}

export function mintsState(raw = RAW_DEFAULT): Record<string, { primary: string | null; solana: { coin_id: string; mint: string }[] }> {
  return JSON.parse(fs.readFileSync(path.join(raw, 'state.json'), 'utf8')).mints;
}

/** Units from the mint ACCOUNT (on-chain), multiplier in force at `at`. */
export async function guardMint(mint: string, at: Date): Promise<GuardMint & { program: string }> {
  const m = await readMintMeta(mint);
  return { mint, dec: m.decimals, mult: String(multAt(m, at.getTime() / 1000)), program: m.program };
}

export function guardCalib(f: FrozenParams | null, stock: string, size: number): GuardCalibration {
  const s = structuralFor(f, stock, size);
  const c = f?.stocks[stock];
  return {
    // Before the freeze: the default floor and NO structural line, so the guard can only say NO_REFERENCE ('uncalibrated-size').
    params_version: f?.params_version ?? 'uncalibrated', floor_bps: c?.floor_bps ?? (f ? 25 : PARAMS.floor_bps), floor_ok: c?.floor_ok ?? !f,
    structural_bps: s.bps, structural_src: f ? `${s.src}${s.bucket ? ` ($${s.bucket} bucket)` : ''}` : 'not frozen yet (calibration window Sat 01:00–05:00 UTC)',
  };
}

export { loadFrozen };
