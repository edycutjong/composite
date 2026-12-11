-- Composite collector schema v0 (architecture.md §Data model, compacted for storage:
-- constituents live as a compact JSON array inside the snapshot row; raw pages stay on the collector host).
create table if not exists raw_ticks (
  file text primary key,
  tick_start timestamptz not null,
  records int not null,
  non200 int not null,
  processed_at timestamptz not null default now()
);

create table if not exists snapshots (
  id bigserial primary key,
  stock_id text not null,
  ts timestamptz not null,
  ts_minute timestamptz not null,
  engine_version text not null,
  params_version text not null,
  ref_price numeric,
  ref_price_spot numeric,
  u_raw_bps numeric,
  u_bps numeric,
  mad_w numeric,
  n_venues int not null,
  n_classes int not null,
  n_eff numeric,
  top_issuer_share numeric,
  ref_age_s numeric,
  move_bps numeric,
  verdict_ref text not null,
  reasons text[] not null default '{}',
  fill_armed boolean not null,
  cg_aggregate numeric,
  usdc_usd numeric,
  sha256 char(64) not null,
  counts jsonb not null,
  venues jsonb not null,
  constituents jsonb not null, -- compact rows: [venue_id, venue_class, coin_id, base, target, price, vol, spread, age_s, status]
  raw_file text not null,
  unique (stock_id, ts_minute)
);
create index if not exists snapshots_stock_ts on snapshots (stock_id, ts desc);

create table if not exists jup_quotes (
  id bigserial primary key,
  stock_id text not null,
  ts timestamptz not null,
  ts_minute timestamptz not null,
  mint text not null,
  size_usd numeric not null,
  in_amount numeric,
  out_amount numeric,
  other_amount_threshold numeric,
  slippage_bps int,
  price_impact_pct numeric,
  route jsonb,
  eff_usd numeric,
  premium_bps numeric, -- vs the same-minute snapshot P (blend); null when no reference
  premium_spot_bps numeric,
  premium_agg_bps numeric, -- vs CoinGecko's own /rwas/markets aggregate, same tick
  status int not null,
  raw_file text not null,
  unique (stock_id, ts_minute, size_usd, mint)
);

create table if not exists solana_trades (
  id text primary key,
  stock_id text not null,
  mint text not null,
  coin_id text,
  pool_address text,
  pool_dex text,
  ts timestamptz not null,
  tx_hash text not null,
  tx_from text,
  kind text,
  direction text not null, -- from addresses: buy ⇔ to_token = stock mint
  kind_agrees boolean,
  is_anomalous boolean,
  price_usd numeric, -- USD per share: USDC amounts × CoinGecko USDC/USD ÷ (amount·mult) when USDC-paired, else GeckoTerminal USD ÷ mult
  price_src text not null,
  price_usd_gt numeric, -- GeckoTerminal's own USD leg price ÷ mult (kept for comparison)
  counter_mint text,
  counter_amount numeric,
  volume_usd numeric,
  stock_amount numeric,
  seen_in_file text not null
);
create index if not exists solana_trades_stock_ts on solana_trades (stock_id, ts);

create table if not exists cg_calls (
  id bigserial primary key,
  ts timestamptz not null,
  endpoint text not null,
  stock_id text,
  status int not null,
  ms int,
  raw_file text not null
);
create index if not exists cg_calls_ts on cg_calls (ts desc);

create table if not exists key_reads (
  ts timestamptz primary key,
  used int,
  remaining int,
  monthly int,
  raw_file text not null
);
