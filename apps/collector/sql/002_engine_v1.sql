-- engine v1 (P1b): identity-gate mismatch count + regime bucket per snapshot; params change log (I8).
alter table snapshots add column if not exists identity_only_excluded int not null default 0;
alter table snapshots add column if not exists regime text;
create index if not exists snapshots_ts_idx on snapshots (ts_minute);
create table if not exists params_log (
  params_version text primary key,
  engine_version text not null,
  frozen_at timestamptz not null,
  window_from timestamptz not null,
  window_to timestamptz not null,
  body jsonb not null
);
