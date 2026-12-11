import { cmp, fx, sha256Hex } from './canonical.js';
import { ENGINE_VERSION, PARAMS, PARAMS_VERSION, type Params } from './params.js';
import { capWeights, median, weightedMedian } from './stats.js';
import type { Constituent, DerivativeRow, Reference, RowStatus, RwaTicker, VenueClass, VenuePrice } from './types.js';

export interface VenueTable {
  version: string;
  tickers: Record<string, { class: VenueClass; note?: string }>;
  perps: Record<string, { class: VenueClass; note?: string }>;
}

export interface ReferenceInput {
  stock_id: string;
  /** Instant the snapshot describes (the tick's fetch time); ages are measured from it. */
  now: Date;
  tickers: RwaTicker[];
  derivatives: DerivativeRow[];
  /** Solana mints of this stock (any issuer), from `/rwas/{id}?tokens=true`. */
  solanaMints: string[];
  /** On-chain mint metadata when known (P1b reads it from the mint account). */
  mintMeta?: { mint: string; dec: number; mult: string } | null;
  venues: VenueTable;
  params?: Params;
  /** Per-stock frozen floor (config/params.json); defaults to params.floor_bps. Not part of the hash (step 6). */
  floorBps?: number;
}

// Solana addresses arrive UPPER-CASED in ticker rows (probe row 9), so a base58 regex cannot be used:
// any 32–44 char alphanumeric token that is not an EVM 0x address is treated as a Solana address.
const SOL_ADDR_LIKE = /^[A-Za-z0-9]{32,44}$/;
export function looksSolanaAddress(s: string | null | undefined): boolean {
  if (!s) return false;
  return SOL_ADDR_LIKE.test(s) && !/^0x/i.test(s);
}

const STATUSES: RowStatus[] = ['eligible', 'solana-venue', 'solana-identity', 'unclassified', 'flag-stale', 'flag-anomaly', 'stale-age', 'low-volume', 'wide-spread', 'no-price', 'outlier'];

export function tickerRows(input: ReferenceInput): Constituent[] {
  const p = input.params ?? PARAMS;
  const mints = new Set(input.solanaMints.map((m) => m.toUpperCase()));
  const nowS = input.now.getTime() / 1000;
  return input.tickers.map((t) => {
    const cls = input.venues.tickers[t.market.identifier]?.class ?? 'UNCLASSIFIED';
    const price = t.converted_last?.usd ?? null;
    const vol = t.converted_volume?.usd ?? null;
    const lta = t.last_traded_at ? Date.parse(t.last_traded_at) / 1000 : null;
    const age = lta == null ? null : Math.round(nowS - lta);
    const identityHit = looksSolanaAddress(t.base) || looksSolanaAddress(t.target) || mints.has((t.base || '').toUpperCase()) || mints.has((t.target || '').toUpperCase());
    let status: RowStatus = 'eligible';
    let identity_only = false;
    if (cls === 'DEX_SOLANA' || cls === 'PERP_SOLANA') status = 'solana-venue';
    else if (identityHit) { status = 'solana-identity'; identity_only = cls !== 'UNCLASSIFIED'; }
    else if (cls === 'UNCLASSIFIED') status = 'unclassified';
    else if (t.is_stale) status = 'flag-stale';
    else if (t.is_anomaly) status = 'flag-anomaly';
    else if (price == null || !(price > 0)) status = 'no-price';
    else if (age == null || age > p.age_max_s) status = 'stale-age';
    else if (vol == null || vol < p.min_vol_usd) status = 'low-volume';
    else if (t.bid_ask_spread_percentage != null && t.bid_ask_spread_percentage > p.max_spread_pct) status = 'wide-spread';
    return {
      venue_id: t.market.identifier, venue_name: t.market.name, venue_class: cls, coin_id: t.coin_id ?? null,
      base: t.base, target: t.target, price_usd: price, vol_usd: vol, spread_pct: t.bid_ask_spread_percentage ?? null,
      age_s: age, status, ...(identity_only ? { identity_only } : {}),
    };
  });
}

export function perpRows(input: ReferenceInput): Constituent[] {
  const p = input.params ?? PARAMS;
  const nowS = input.now.getTime() / 1000;
  return input.derivatives
    .filter((d) => d.rwa_id === input.stock_id && (d.contract_type ?? 'perpetual') === 'perpetual')
    .map((d) => {
      const cls = input.venues.perps[d.market]?.class ?? 'UNCLASSIFIED';
      const idx = d.index == null ? null : Number(d.index);
      const age = d.last_traded_at ? Math.round(nowS - d.last_traded_at) : null;
      let status: RowStatus = 'eligible';
      if (cls === 'PERP_SOLANA' || cls === 'DEX_SOLANA') status = 'solana-venue';
      else if (cls !== 'PERP_INDEX') status = 'unclassified';
      else if (idx == null || !(idx > 0)) status = 'no-price';
      else if (age == null || age > p.perp_age_max_s) status = 'stale-age';
      else if (d.volume_24h == null || d.volume_24h < p.min_vol_usd) status = 'low-volume';
      return {
        venue_id: `perp:${d.exchange_id || d.market}`, venue_name: d.market, venue_class: cls, coin_id: null, base: d.symbol, target: 'INDEX',
        price_usd: idx, vol_usd: d.volume_24h ?? null, spread_pct: null, age_s: age, status,
      };
    });
}

/** One price per venue: median of its eligible rows, weight = sum of their volumes, age = median age. */
export function venuePrices(rows: Constituent[]): Omit<VenuePrice, 'weight'>[] {
  const by = new Map<string, Constituent[]>();
  for (const r of rows) if (r.status === 'eligible') by.set(r.venue_id, [...(by.get(r.venue_id) ?? []), r]);
  return [...by.entries()].map(([venue_id, rs]) => ({
    venue_id,
    venue_class: rs[0]!.venue_class,
    price: median(rs.map((r) => r.price_usd!))!,
    vol_usd: rs.reduce((s, r) => s + (r.vol_usd ?? 0), 0),
    age_s: median(rs.map((r) => r.age_s ?? Infinity)) ?? Infinity,
    n_rows: rs.length,
  }));
}

export function weigh(vs: Omit<VenuePrice, 'weight'>[], p: Params): VenuePrice[] {
  const n = vs.length;
  if (n === 0) return [];
  const itemCap = n <= 1 ? 1 : Math.max(p.venue_cap_floor, 1 / (n - 1));
  const w = capWeights(vs.map((v) => v.vol_usd), itemCap, (i) => (vs[i]!.venue_class === 'PERP_INDEX' ? 'perp' : null), { perp: p.perp_class_cap });
  return vs.map((v, i) => ({ ...v, weight: w[i]! }));
}

/** Rows that can never enter the reference: Solana-hosted by venue class or by the identity gate (step 2). */
export const isSolanaHosted = (c: Pick<Constituent, 'status'>) => c.status === 'solana-venue' || c.status === 'solana-identity';

/**
 * Snapshot hash (architecture step 6): sha256 of canonical JSON over the reference's INPUTS and the reference.
 * Solana-hosted rows are recorded and displayed beside the snapshot but are not inputs of `P`, so they are not hashed
 * (invariant I1: adding, removing or perturbing a Solana-hosted row leaves P, u and the hash unchanged).
 * Order = byte-order on (venue_id, coin_id, base, target, price) — never locale collation.
 */
export function snapshotHash(r: Pick<Reference, 'stock_id' | 'ts_minute' | 'engine_version' | 'constituents' | 'P' | 'u_raw_bps'>, mintMeta: ReferenceInput['mintMeta']): string {
  const key = (c: Constituent) => [c.venue_id, c.coin_id ?? '', c.base, c.target, fx(c.price_usd, 6) ?? '', fx(c.vol_usd, 2) ?? '', String(c.age_s ?? '')].join('\u0000');
  const cs = r.constituents
    .filter((c) => !isSolanaHosted(c))
    .map((c) => ({ c, k: key(c) }))
    .sort((a, b) => cmp(a.k, b.k))
    .map(({ c }) => ({ venue_id: c.venue_id, coin_id: c.coin_id, base: c.base, target: c.target, class: c.venue_class, price: fx(c.price_usd, 6), vol: fx(c.vol_usd, 2), age_s: c.age_s, status: c.status }));
  const mm = mintMeta ? { mint: mintMeta.mint, dec: mintMeta.dec, mult: mintMeta.mult } : null;
  const canon = JSON.stringify({ stock_id: r.stock_id, ts_minute: r.ts_minute, engine_version: r.engine_version, constituents: cs, mint_meta: mm, P: fx(r.P, 6), u_raw: fx(r.u_raw_bps, 2) });
  return sha256Hex(canon);
}

export function computeReference(input: ReferenceInput): Reference {
  const p = input.params ?? PARAMS;
  const rows = [...tickerRows(input), ...perpRows(input)];
  // First pass → outlier quarantine (> outlier_pct from the first-pass weighted median) → second pass.
  const first = weigh(venuePrices(rows), p);
  const P0 = weightedMedian(first.map((v) => ({ v: v.price, w: v.weight })));
  if (P0 != null) for (const r of rows) if (r.status === 'eligible' && Math.abs(r.price_usd! / P0 - 1) * 100 > p.outlier_pct) r.status = 'outlier';
  const venues = weigh(venuePrices(rows), p);
  const P = weightedMedian(venues.map((v) => ({ v: v.price, w: v.weight })));
  const spot = weigh(venuePrices(rows.filter((r) => r.venue_class !== 'PERP_INDEX')), p);
  const P_spot = weightedMedian(spot.map((v) => ({ v: v.price, w: v.weight })));
  const mad_w = P == null ? null : weightedMedian(venues.map((v) => ({ v: Math.abs(v.price - P), w: v.weight })));
  const u_raw_bps = P == null || mad_w == null ? null : (p.k * 1.4826 * mad_w) / P * 1e4;
  const u_bps = u_raw_bps == null ? null : Math.max(u_raw_bps, input.floorBps ?? p.floor_bps);
  const n_eff = venues.length ? 1 / venues.reduce((s, v) => s + v.weight * v.weight, 0) : null;
  const n_classes = new Set(venues.map((v) => v.venue_class)).size;
  const ref_age_s = venues.length ? weightedMedian(venues.flatMap((v) => {
    const rs = rows.filter((r) => r.status === 'eligible' && r.venue_id === v.venue_id);
    const vol = rs.reduce((s, r) => s + (r.vol_usd ?? 0), 0);
    return rs.map((r) => ({ v: r.age_s ?? Infinity, w: vol > 0 ? v.weight * ((r.vol_usd ?? 0) / vol) : v.weight / rs.length }));
  })) : null;
  // Top issuer share: weight carried by the single most-weighted coin_id across eligible spot rows.
  const issuer = new Map<string, number>();
  for (const v of venues) {
    const rs = rows.filter((r) => r.status === 'eligible' && r.venue_id === v.venue_id);
    const vol = rs.reduce((s, r) => s + (r.vol_usd ?? 0), 0) || 1;
    for (const r of rs) { const k = r.coin_id ?? `perp:${r.venue_id}`; issuer.set(k, (issuer.get(k) ?? 0) + v.weight * ((r.vol_usd ?? 0) / vol)); }
  }
  const top_issuer_share = issuer.size ? Math.max(...issuer.values()) : null;
  const counts = Object.fromEntries(STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length])) as Record<RowStatus, number>;
  const identity_only_excluded = rows.filter((r) => r.identity_only).length;
  const unclassified_venues = [...new Set(rows.filter((r) => r.status === 'unclassified').map((r) => r.venue_name))].sort();

  const reasons: string[] = [];
  let verdict: Reference['verdict'] = 'OK';
  if (P == null || venues.length < p.min_venues || n_classes < p.min_classes) { verdict = 'NO_REFERENCE'; reasons.push('thin'); }
  else if (u_raw_bps! > p.cap_bps) { verdict = 'NO_REFERENCE'; reasons.push('venues-disagree'); }
  else if (ref_age_s != null && ref_age_s > p.ref_age_max_s) { verdict = 'STALE'; reasons.push('ref-age'); }
  if (verdict === 'OK' && (n_eff ?? 0) < p.fill_min_n_eff) { verdict = 'NO_REFERENCE'; reasons.push('thin', 'n-eff'); }
  const fill_armed = verdict === 'OK' && identity_only_excluded === 0;
  if (identity_only_excluded > 0) reasons.push('venue-table-mismatch');

  const ts = input.now.toISOString();
  const ts_minute = ts.slice(0, 16) + ':00Z';
  const base = { stock_id: input.stock_id, ts_minute, engine_version: ENGINE_VERSION, constituents: rows, P, u_raw_bps };
  return {
    stock_id: input.stock_id, ts, ts_minute, engine_version: ENGINE_VERSION, params_version: PARAMS_VERSION,
    P, P_spot, u_raw_bps, u_bps, mad_w, n_venues: venues.length, n_classes, n_eff, top_issuer_share, ref_age_s,
    verdict, reasons, fill_armed, venues, constituents: rows, counts, identity_only_excluded, unclassified_venues,
    sha256: snapshotHash(base, input.mintMeta),
  };
}

/** P recomputed from a venue list (used by the leave-one-venue-out floor calibration). */
export function referenceFromVenues(vs: Omit<VenuePrice, 'weight'>[], p: Params = PARAMS): number | null {
  return weightedMedian(weigh(vs, p).map((v) => ({ v: v.price, w: v.weight })));
}

export interface SnapshotState {
  move_bps: number | null;
  verdict: Reference['verdict'];
  reasons: string[];
  fill_armed: boolean;
}

/**
 * Time-dependent part of a snapshot: the reference's own move since the previous snapshot (step 5) and the final
 * reference verdict. `move_bps > cap_bps` → STALE ("reference moving"). The previous snapshot must be at most
 * `snapshot_max_age_s` older, otherwise move is unknown → STALE ("no-previous"): FILL never arms on an unmeasured move.
 */
export function finalizeSnapshot(ref: Pick<Reference, 'P' | 'verdict' | 'reasons' | 'fill_armed' | 'ts'>, prev: { P: number | null; ts: string } | null, p: Params = PARAMS): SnapshotState {
  const reasons = [...ref.reasons];
  let verdict = ref.verdict;
  let move_bps: number | null = null;
  const prevOk = prev && prev.P != null && Date.parse(ref.ts) - Date.parse(prev.ts) <= p.snapshot_max_age_s * 1000;
  if (ref.P != null && prevOk) move_bps = (Math.abs(ref.P - prev!.P!) / ref.P) * 1e4;
  if (verdict === 'OK') {
    if (move_bps == null) { verdict = 'STALE'; reasons.push('no-previous'); }
    else if (move_bps > p.cap_bps) { verdict = 'STALE'; reasons.push('reference-moving'); }
  }
  return { move_bps, verdict, reasons, fill_armed: ref.fill_armed && verdict === 'OK' };
}
