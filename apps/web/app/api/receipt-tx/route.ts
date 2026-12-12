import { NextResponse } from 'next/server';
import { PublicKey } from '@solana/web3.js';
import { buildMemoOnly, routeLabels, rpcFromEnv, simulate } from '@composite/guard';
import { stockById } from '@/lib/stocks';
import { allow, FROZEN, guardMint, ipOf, judge, latestSnapshot, pool } from '@/lib/server/core';
import { clampInputs, isBot, liveQuote } from '@/lib/server/run';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST {stock, size_usd, tau_bps, cap_bps, strict, user, session} → an UNSIGNED memo-only "refusal receipt": the same
 * composite memo a fill would carry (snapshot hash + verdict + decision hash), for a FRESH quote the guard refuses now.
 * It costs the user a network fee and publishes their trading intent, so it is opt-in. The server never signs.
 */
export async function POST(req: Request) {
  if (!allow(ipOf(req), 0.5, 4)) return NextResponse.json({ error: 'slow down' }, { status: 429 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  const st = stockById(String(b.stock));
  if (!st) return NextResponse.json({ error: 'unknown stock' }, { status: 400 });
  let user: PublicKey;
  try { user = new PublicKey(String(b.user)); } catch { return NextResponse.json({ error: 'bad wallet address' }, { status: 400 }); }
  const { size, tau, cap } = clampInputs({ ...b, stock: st.id });
  try {
    const snap = await latestSnapshot(st.id);
    if (!snap) return NextResponse.json({ error: 'no stored snapshot' }, { status: 503 });
    const { q, fetched_at } = await liveQuote(st.mint, size, true);
    const now = new Date();
    const res = judge(snap, { mint: st.mint, inAmount: q.inAmount, outAmount: q.outAmount, fetched_at, routeLabels: routeLabels(q) }, size, await guardMint(st.mint, now), now, tau, cap);
    if (!res.verdict.startsWith('REFUSE') || !res.memo) return NextResponse.json({ error: `the guard no longer refuses on a fresh quote: ${res.verdict}`, result: res }, { status: 409 });
    const r = rpcFromEnv();
    const built = await buildMemoOnly(r, user, res.memo);
    const sim = await simulate(r, built.base64);
    const ins = await pool().query(
      `insert into decisions (session_id, ua_bot, kind, stock_id, size_usd, tau_bps, cap_bps, verdict, premium_bps, l_bps, gap_bps, gap_usd, snapshot_minute, snapshot_sha256, params_version, memo, decision16, decision_canon, quote, wallet)
       values ($1,$2,'receipt-built',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) returning id`,
      [String(b.session ?? '').slice(0, 64) || null, isBot(req.headers.get('user-agent')), st.id, size, tau, cap, res.verdict, res.premium_bps, res.L_bps, res.gap_bps, res.gap_usd, snap.ts_minute, snap.sha256, FROZEN.params_version, res.memo, res.decision16, JSON.stringify(res.decision_canon), JSON.stringify({ inAmount: q.inAmount, outAmount: q.outAmount, fetched_at }), user.toBase58()]);
    return NextResponse.json({ decision_id: Number(ins.rows[0].id), tx: built.base64, bytes: built.bytes, memo: res.memo, simulation: { ok: sim.ok, err: sim.err, units: sim.unitsConsumed, logs: sim.ok ? [] : sim.logs.slice(-6) }, result: res }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: `could not build: ${String((e as Error).message ?? e).slice(0, 240)}` }, { status: 502 });
  }
}
