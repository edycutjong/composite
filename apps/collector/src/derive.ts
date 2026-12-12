// Derive reference snapshots from one raw-capture tick file (composite.raw.v1).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { computeReference, type DerivativeRow, type Reference, type RwaTicker, type VenueTable } from '@composite/engine';

export interface RawRecord {
  kind: string;
  stock?: string;
  page?: number;
  status?: number;
  fetched_at: string;
  received_at?: string;
  body?: any;
  mint?: string;
  size_usd?: number;
}
/** v1.1 adds `mints`: the token map in force when the tick was captured (prefer it over the mutable state.json). */
export interface RawTick { schema: string; tick_start: string; tick: number; records: RawRecord[]; mints?: Record<string, MintInfo> }

export function readTick(file: string): RawTick {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
}

/**
 * A tick with a failed page (HTTP error, timeout, credit-ceiling skip) is partial for a stock: perp venues on a failed
 * derivatives page, or a later ticker page of that stock, are missing, so its reference would come from a subset.
 * Returns the reason, or null when every page the capture asked for came back 200.
 */
export function partialPages(recs: RawRecord[], stock: string): string | null {
  if (recs.some((r) => r.kind === 'derivatives' && r.status !== 200)) return 'partial-pages:derivatives';
  if (recs.some((r) => r.kind === 'tickers' && r.stock === stock && r.status !== 200)) return 'partial-pages:tickers';
  return null;
}

export interface MintInfo { solana: { coin_id: string; mint: string }[]; primary: string | null }

export function deriveTick(tick: RawTick, venues: VenueTable, mints: Record<string, MintInfo>): Reference[] {
  const stocks = [...new Set(tick.records.filter((r) => r.kind === 'tickers' && r.status === 200).map((r) => r.stock!))];
  const derivs: DerivativeRow[] = tick.records
    .filter((r) => r.kind === 'derivatives' && r.status === 200 && Array.isArray(r.body))
    .flatMap((r) => r.body);
  return stocks.map((id) => {
    const pages = tick.records.filter((r) => r.kind === 'tickers' && r.stock === id && r.status === 200);
    const tickers: RwaTicker[] = pages.flatMap((r) => r.body?.tickers ?? []);
    // The snapshot instant = the latest receive time among this stock's ticker pages (ages are measured from it).
    const now = new Date(Math.max(...pages.map((r) => Date.parse(r.received_at ?? r.fetched_at))));
    return computeReference({
      stock_id: id, now, tickers, derivatives: derivs,
      solanaMints: (mints[id]?.solana ?? []).map((m) => m.mint), venues,
    });
  });
}

/** Jupiter buy quote → effective USD price per share (USDC→stock; ui = raw / 10^decimals). */
export function quoteEff(rec: RawRecord, decimals: number, usdcUsd = 1): number | null {
  const out = Number(rec.body?.outAmount);
  if (!(out > 0) || !rec.size_usd) return null;
  return (rec.size_usd * usdcUsd) / (out / 10 ** decimals);
}
