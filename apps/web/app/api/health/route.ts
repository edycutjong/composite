import { NextResponse } from 'next/server';
import { STOCKS } from '@/lib/stocks';
import { FROZEN, pool, SNAPSHOT_MAX_AGE_S } from '@/lib/server/core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Which mode is live: per-stock snapshot age (live while ≤ 150 s), collector heartbeat (last CoinGecko call), config. */
export async function GET() {
  const now = Date.now();
  try {
    const rows = (await pool().query('select distinct on (stock_id) stock_id, ts, verdict_ref from snapshots order by stock_id, ts_minute desc')).rows;
    const last = (await pool().query('select max(ts) t from cg_calls')).rows[0]?.t;
    const stocks = STOCKS.map((s) => { const r = rows.find((x) => x.stock_id === s.id); const age = r ? Math.round((now - Date.parse(new Date(r.ts).toISOString())) / 1000) : null; return { stock: s.id, snapshot_age_s: age, reference: r?.verdict_ref ?? null, live: age != null && age <= SNAPSHOT_MAX_AGE_S }; });
    const live = stocks.every((s) => s.live);
    return NextResponse.json({
      mode: live ? 'live' : 'replay', stocks, collector_last_call_age_s: last ? Math.round((now - Date.parse(new Date(last).toISOString())) / 1000) : null,
      params_version: FROZEN.params_version, engine_version: FROZEN.engine_version,
      env: { database: !!process.env.DATABASE_URL, solana_rpc: !!process.env.RPC_URL, coingecko_key_on_app: Object.keys(process.env).some((k) => /COINGECKO|CG_.*KEY/i.test(k)) },
      note: 'Only the collector calls CoinGecko (it holds the key); this app reads what it stored.',
    }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ mode: 'down', error: String((e as Error).message).slice(0, 200) }, { status: 503 });
  }
}
