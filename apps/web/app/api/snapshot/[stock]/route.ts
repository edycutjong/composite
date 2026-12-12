import { NextResponse } from 'next/server';
import { median } from '@composite/engine';
import { stockById } from '@/lib/stocks';
import { FROZEN, latestSnapshot } from '@/lib/server/core';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Latest STORED snapshot (never triggers a CoinGecko call): P, u, composition, every constituent with its status. */
export async function GET(req: Request, ctx: { params: Promise<{ stock: string }> }) {
  const { stock } = await ctx.params;
  const st = stockById(stock);
  if (!st) return NextResponse.json({ error: 'unknown stock' }, { status: 400 });
  const at = new URL(req.url).searchParams.get('at');
  const s = await latestSnapshot(st.id, at ?? undefined);
  if (!s) return NextResponse.json({ error: 'no snapshot' }, { status: 404 });
  const w = new Map<string, number>((s.venues as any[]).map((v) => [String(v[0]), Number(v[6])]));
  const perps = (s.venues as any[]).filter((v) => v[1] === 'PERP_INDEX').map((v) => Number(v[2]));
  const constituents = (s.constituents as any[]).map((c) => ({
    venue: String(c[0]), class: String(c[1]), coin_id: String(c[2]), base: String(c[3]), target: String(c[4]), price: Number(c[5]), vol_usd: Number(c[6]),
    spread_pct: c[7] == null ? null : Number(c[7]), age_s: c[8] == null ? null : Number(c[8]), status: String(c[9]),
    weight: w.get(c[1] === 'PERP_INDEX' ? `perp:${c[0]}` : String(c[0])) ?? w.get(String(c[0])) ?? null,
  }));
  const { venues: _v, constituents: _c, ...meta } = s;
  return NextResponse.json({
    stock: st, snapshot: { ...meta, age_s: Math.round((Date.now() - Date.parse(s.ts)) / 1000) }, perp_median: median(perps), n_perp_venues: perps.length,
    constituents, calibration: { params_version: FROZEN.params_version, window: FROZEN.calibration_window, stock: FROZEN.stocks[st.id] ?? null },
  }, { headers: { 'cache-control': 'no-store' } });
}
