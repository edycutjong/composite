// Kill-test re-run on RECORDED data (build-plan WP2: Sat 12:00 UTC and Sun 03:00 UTC): per stock over a window of
// stored snapshots — share of minutes with a reference, FILL-armed share, venue/class/n_eff floors, u and ref_age
// distributions, snapshot age vs the 150 s bar, and the Jupiter buy premium distribution per size bucket.
//
//   pnpm tsx scripts/kill_rerun.ts --from 2026-12-11T21:00Z --to 2026-12-11T22:00Z      env: DATABASE_URL
import pg from 'pg';

const args = process.argv.slice(2);
const arg = (n: string, d?: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const to = arg('--to', new Date().toISOString())!;
const from = arg('--from', new Date(Date.parse(to) - 3_600_000).toISOString())!;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const pct = (col: string, p: number) => `percentile_cont(${p}) within group (order by ${col})`;
const snaps = await client.query(
  `select stock_id, count(*) n,
     sum((verdict_ref='OK')::int) ok, sum(fill_armed::int) armed,
     min(n_venues) min_venues, min(n_classes) min_classes, ${pct('n_eff', 0.1)} n_eff_p10,
     ${pct('u_raw_bps', 0.5)} u_p50, ${pct('u_raw_bps', 0.9)} u_p90,
     ${pct('ref_age_s', 0.5)} age_p50, ${pct('ref_age_s', 0.9)} age_p90, max(ref_age_s) age_max,
     ${pct('move_bps', 0.9)} move_p90,
     ${pct('abs(ref_price/ref_price_spot-1)*1e4', 0.5)} gap_spot_p50,
     ${pct('(cg_aggregate/ref_price-1)*1e4', 0.5)} agg_vs_p_p50,
     array_agg(distinct v) filter (where v is not null) reasons
   from snapshots left join lateral unnest(reasons) v on true
   where ts_minute >= $1 and ts_minute < $2 group by stock_id order by stock_id`, [from, to]);
const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
console.log(`window ${from} → ${to} (${minutes} min)`);
for (const r of snaps.rows) {
  const f = (x: any, d = 1) => (x == null ? '-' : Number(x).toFixed(d));
  console.log(`${r.stock_id.padEnd(22)} snapshots=${r.n}/${minutes} OK=${r.ok} armed=${r.armed} min_venues=${r.min_venues} min_classes=${r.min_classes} n_eff_p10=${f(r.n_eff_p10, 2)} u_raw p50/p90=${f(r.u_p50)}/${f(r.u_p90)}bps ref_age p50/p90/max=${f(r.age_p50, 0)}/${f(r.age_p90, 0)}/${f(r.age_max, 0)}s move_p90=${f(r.move_p90)}bps |P−P_spot| p50=${f(r.gap_spot_p50)}bps CG-agg vs P p50=${f(r.agg_vs_p_p50)}bps reasons=${(r.reasons ?? []).join(',') || '-'}`);
}
const q = await client.query(
  `select stock_id, size_usd, count(*) n, ${pct('premium_bps', 0.1)} p10, ${pct('premium_bps', 0.5)} p50, ${pct('premium_bps', 0.9)} p90,
     ${pct('premium_spot_bps', 0.5)} spot_p50, ${pct('premium_agg_bps', 0.5)} agg_p50
   from jup_quotes where ts_minute >= $1 and ts_minute < $2 and premium_bps is not null group by 1,2 order by 1,2`, [from, to]);
console.log('Jupiter buy premium vs P (bps): p10 / p50 / p90 · p50 vs P_spot · p50 vs CoinGecko aggregate');
for (const r of q.rows) console.log(`  ${r.stock_id.padEnd(22)} $${String(r.size_usd).padEnd(6)} n=${r.n} ${Number(r.p10).toFixed(1)} / ${Number(r.p50).toFixed(1)} / ${Number(r.p90).toFixed(1)} · ${Number(r.spot_p50).toFixed(1)} · ${Number(r.agg_p50).toFixed(1)}`);
const lag = await client.query(`select ${pct('extract(epoch from (now() - ts))', 0.5)} p50 from (select max(ts) ts from snapshots group by stock_id) x`);
console.log(`current snapshot age p50 = ${Number(lag.rows[0]?.p50 ?? NaN).toFixed(0)} s (bar: < 150 s)`);
await client.end();
