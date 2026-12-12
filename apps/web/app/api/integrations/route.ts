import { NextResponse } from 'next/server';
import { pool } from '@/lib/server/core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Sponsor-integration proof: the collector's last 50 CoinGecko calls, the /key reads, and the calls that fed a snapshot. */
export async function GET(req: Request) {
  const stock = new URL(req.url).searchParams.get('stock') ?? 'nvidia';
  const calls = (await pool().query('select ts, endpoint, stock_id, status, ms from cg_calls order by ts desc limit 50')).rows;
  const keys = (await pool().query('select ts, used, remaining, monthly from key_reads order by ts desc limit 2')).rows;
  const snap = (await pool().query('select raw_file, ts_minute from snapshots where stock_id = $1 order by ts_minute desc limit 1', [stock])).rows[0];
  const fed = snap ? (await pool().query(
    `select endpoint, count(*)::int n, min(status) min_status, max(status) max_status, round(avg(ms))::int ms from cg_calls where raw_file = $1 and (stock_id = $2 or stock_id is null) group by endpoint order by endpoint`, [snap.raw_file, stock])).rows : [];
  const totals = (await pool().query(`select count(*)::int n, count(*) filter (where status <> 200)::int non200, min(ts) first from cg_calls`)).rows[0];
  const perHour = keys.length === 2 ? (keys[0].used - keys[1].used) / ((Date.parse(keys[0].ts) - Date.parse(keys[1].ts)) / 3600_000) : null;
  return NextResponse.json({
    calls: calls.map((c) => ({ ts: new Date(c.ts).toISOString(), endpoint: c.endpoint, stock: c.stock_id, status: c.status, ms: c.ms })),
    key: keys[0] ? { ts: new Date(keys[0].ts).toISOString(), used: keys[0].used, remaining: keys[0].remaining, monthly: keys[0].monthly, credits_per_hour_shared_key: perHour == null ? null : Math.round(perHour) } : null,
    fed_snapshot: snap ? { minute: new Date(snap.ts_minute).toISOString(), endpoints: fed } : null,
    totals: { calls: totals.n, non200: totals.non200, since: totals.first ? new Date(totals.first).toISOString() : null },
  }, { headers: { 'cache-control': 'no-store' } });
}
