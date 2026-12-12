-- WP6 tape (P1c): one row per judged Solana buy (tx-level) + the report bodies the app reads. Written only by
-- scripts/tape_report.ts --write on out-of-sample data (I8). Idempotent.
create table if not exists tape_lines (
  tx_hash text not null,
  stock_id text not null,
  ts timestamptz not null,
  regime text,
  usd numeric not null,
  price_usd numeric not null,
  shares numeric,
  ref_price numeric,
  u_bps numeric,
  move_bps numeric,
  structural_tape_bps numeric,
  l_tape numeric,
  dev_bps numeric,
  dev_spot_bps numeric,
  dev_lag60 numeric,
  moved_bps numeric,
  status text not null, -- no-bracket | moving | unlined | inside | beyond
  quiet boolean not null,
  beyond_usual boolean not null,
  page_full boolean not null,
  premium_usd numeric,
  beyond_usd numeric,
  tx_from text,
  snapshot_sha256 text,
  params_version text not null,
  primary key (tx_hash, stock_id)
);
create index if not exists tape_lines_stock_ts on tape_lines (stock_id, ts desc);
create table if not exists tape_reports (
  id bigserial primary key,
  generated_at timestamptz not null,
  window_from timestamptz not null,
  window_to timestamptz not null,
  params_version text not null,
  body jsonb not null
);
-- /verify on the deployed app cannot gunzip raw pages (they live on the collector host): verify_offline --store
-- records each re-derivation here, and /api/verify reads it beside the stored hash.
create table if not exists rederivations (
  stock_id text not null,
  ts_minute timestamptz not null,
  stored_sha256 char(64) not null,
  rederived_sha256 char(64),
  engine_version text not null,
  checked_at timestamptz not null default now(),
  primary key (stock_id, ts_minute)
);
