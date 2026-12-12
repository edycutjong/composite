import { NextResponse } from 'next/server';
import { allow, ipOf } from '@/lib/server/core';
import { isBot, runGuard, type GuardRequest } from '@/lib/server/run';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** POST {stock, size_usd, tau_bps, cap_bps, strict, mode: live|replay, at?} → the guard's verdict on a real Jupiter quote. */
export async function POST(req: Request) {
  if (!allow(ipOf(req))) return NextResponse.json({ error: 'slow down — the guard asks Jupiter for a fresh quote on every call' }, { status: 429 });
  let body: GuardRequest;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }); }
  try {
    const out = await runGuard(body, { ua_bot: isBot(req.headers.get('user-agent')) });
    if ('error' in out) return NextResponse.json({ error: out.error }, { status: out.status });
    return NextResponse.json(out, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return NextResponse.json({ error: `upstream: ${String((e as Error).message ?? e).slice(0, 240)}` }, { status: 502 });
  }
}
