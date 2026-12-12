-- WP7 app (P1c): every guard run the app makes (dry runs, built swaps, sent fills). Session ids are random per
-- browser tab (no IP stored); bot user agents are marked so traction counts can exclude them.
create table if not exists decisions (
  id bigserial primary key,
  ts timestamptz not null default now(),
  session_id text,
  ua_bot boolean not null default false,
  kind text not null, -- dry-run | replay | swap-built | fill
  stock_id text not null,
  size_usd numeric not null,
  tau_bps numeric,
  cap_bps numeric,
  verdict text not null,
  premium_bps numeric,
  l_bps numeric,
  gap_bps numeric,
  gap_usd numeric,
  snapshot_minute timestamptz,
  snapshot_sha256 text,
  params_version text,
  memo text,
  decision16 text,
  decision_canon jsonb,
  quote jsonb,
  slippage_bps int,
  wallet text,
  tx_sig text unique
);
create index if not exists decisions_ts on decisions (ts desc);
