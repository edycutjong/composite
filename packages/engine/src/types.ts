export type VenueClass = 'CEX_SPOT' | 'DEX_EVM' | 'DEX_SOLANA' | 'PERP_INDEX' | 'PERP_SOLANA' | 'UNCLASSIFIED';

/** One row of `/rwas/{id}/tickers` (fields the engine reads). */
export interface RwaTicker {
  base: string;
  target: string;
  market: { name: string; identifier: string };
  last?: number | null;
  converted_last?: { usd?: number | null } | null;
  converted_volume?: { usd?: number | null } | null;
  bid_ask_spread_percentage?: number | null;
  last_traded_at?: string | null;
  is_anomaly?: boolean;
  is_stale?: boolean;
  coin_id?: string | null;
}

/** One row of `/derivatives?rwa_ids=`. */
export interface DerivativeRow {
  market: string;
  symbol: string;
  rwa_id?: string | null;
  exchange_id?: string | null;
  price?: string | number | null;
  index?: number | string | null;
  volume_24h?: number | null;
  last_traded_at?: number | null;
  contract_type?: string;
}

export type RowStatus =
  | 'eligible'
  | 'solana-venue'
  | 'solana-identity'
  | 'unclassified'
  | 'flag-stale'
  | 'flag-anomaly'
  | 'stale-age'
  | 'low-volume'
  | 'wide-spread'
  | 'no-price'
  | 'outlier';

export interface Constituent {
  venue_id: string;
  venue_name: string;
  venue_class: VenueClass;
  coin_id: string | null;
  base: string;
  target: string;
  price_usd: number | null;
  vol_usd: number | null;
  spread_pct: number | null;
  age_s: number | null;
  status: RowStatus;
  /** Rows excluded by the identity gate whose table class said non-Solana (blocks FILL until the table is fixed). */
  identity_only?: boolean;
}

export interface VenuePrice {
  venue_id: string;
  venue_class: VenueClass;
  price: number;
  vol_usd: number;
  age_s: number;
  n_rows: number;
  weight: number; // normalised, after caps
}

export type RefVerdict = 'OK' | 'NO_REFERENCE' | 'STALE';

export interface Reference {
  stock_id: string;
  ts: string; // snapshot instant (ISO)
  ts_minute: string;
  engine_version: string;
  params_version: string;
  P: number | null;
  P_spot: number | null;
  u_raw_bps: number | null;
  u_bps: number | null;
  mad_w: number | null;
  n_venues: number;
  n_classes: number;
  n_eff: number | null;
  top_issuer_share: number | null;
  ref_age_s: number | null;
  verdict: RefVerdict;
  reasons: string[];
  fill_armed: boolean;
  venues: VenuePrice[];
  constituents: Constituent[];
  counts: Record<RowStatus, number>;
  identity_only_excluded: number;
  unclassified_venues: string[];
  sha256: string;
}
