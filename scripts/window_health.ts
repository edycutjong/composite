// Reference health over a window of STORED snapshots + quote premiums (core stocks).
//   tsx scripts/window_health.ts --from 2026-12-12T01:00Z [--to ISO]     env: DATABASE_URL
import { db } from './lib/store.js';

const a = process.argv.slice(2);
const opt = (n: string, d?: string) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : d; };
const from = opt('--from', new Date(Date.now() - 3_600_000).toISOString())!;
const to = opt('--to', new Date().toISOString())!;
const CORE = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
const c = db();
await c.connect();
const pc = (col: string, p: number) => `round(percentile_cont(${p}) within group (order by ${col})::numeric, 1)`;
const r = await c.query(
  `select stock_id, count(*) n, sum((verdict_ref = 'OK')::int) ok, sum(fill_armed::int) armed,
     ${pc('ref_age_s', 0.5)} a50, ${pc('ref_age_s', 0.9)} a90, max(ref_age_s) amax, ${pc('u_raw_bps', 0.5)} u50, ${pc('n_eff', 0.5)} ne50,
     min(n_venues) minv, ${pc('move_bps', 0.9)} mv90
   from snapshots where ts_minute >= $1 and ts_minute < $2 and stock_id = any($3) group by 1 order by 1`, [from, to, CORE]);
const rs = await c.query(
  `select stock_id, v, count(*) n from snapshots, unnest(reasons) v where ts_minute >= $1 and ts_minute < $2 and stock_id = any($3) group by 1, 2 order by 1, 2`, [from, to, CORE]);
console.log(`window ${from} → ${to}`);
for (const x of r.rows) {
  const why = rs.rows.filter((y) => y.stock_id === x.stock_id).map((y) => `${y.v} ${y.n}`).join(', ');
  console.log(`${x.stock_id.padEnd(17)} n=${x.n} OK=${x.ok} armed=${x.armed} ref_age p50/p90/max=${x.a50}/${x.a90}/${Math.round(x.amax)} u_raw p50=${x.u50} n_eff p50=${x.ne50} min_venues=${x.minv} move p90=${x.mv90} ${why ? `· ${why}` : ''}`);
}
const q = await c.query(
  `select stock_id, size_usd, count(*) n, ${pc('premium_bps', 0.5)} p50 from jup_quotes where ts_minute >= $1 and ts_minute < $2 and stock_id = any($3) and status = 200 group by 1, 2 order by 1, 2`, [from, to, CORE]);
console.log('quote premium p50 (bps): ' + q.rows.map((x) => `${x.stock_id.slice(0, 5)} $${x.size_usd} n${x.n} ${x.p50}`).join(' · '));
await c.end();
