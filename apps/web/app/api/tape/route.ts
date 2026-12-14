import { NextResponse } from 'next/server';
import { stockById } from '@/lib/stocks';
import { pool } from '@/lib/server/core';
import { flagSplit, parseLimit } from '@/lib/limit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The latest tape report (printed by scripts/tape_report.ts on out-of-sample data) + its judged lines. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const st = stockById(u.searchParams.get('stock') ?? 'nvidia');
  if (!st) return NextResponse.json({ error: 'unknown stock' }, { status: 400 });
  const limit = parseLimit(u.searchParams.get('limit'));
  if (limit == null) return NextResponse.json({ error: 'limit must be a number' }, { status: 400 });
  const { after, before } = flagSplit(limit);
  const rep = (await pool().query('select generated_at, window_from, window_to, params_version, body from tape_reports order by id desc limit 1')).rows[0] ?? null;
  // view=flags: the lines around the latest flagged buy (flags among their unflagged neighbours); default: newest lines
  const view = u.searchParams.get('view') === 'flags' ? 'flags' : 'newest';
  const cols = 'tx_hash, ts, regime, usd, price_usd, ref_price, dev_bps, l_tape, status, quiet, beyond_usual, page_full, premium_usd, beyond_usd';
  const anchor = view === 'flags' ? (await pool().query('select max(ts) t from tape_lines where stock_id = $1 and beyond_usual', [st.id])).rows[0]?.t : null;
  const lines = anchor
    ? [...(await pool().query(`select ${cols} from tape_lines where stock_id = $1 and ts > $2 order by ts asc limit $3`, [st.id, anchor, after])).rows.reverse(),
       ...(await pool().query(`select ${cols} from tape_lines where stock_id = $1 and ts <= $2 order by ts desc limit $3`, [st.id, anchor, before])).rows]
    : (await pool().query(`select ${cols} from tape_lines where stock_id = $1 order by ts desc limit $2`, [st.id, limit])).rows;
  const flagged = (await pool().query(
    `select tx_hash, ts, regime, usd, price_usd, ref_price, dev_bps, l_tape, status, quiet, beyond_usual, page_full, premium_usd, beyond_usd from tape_lines
      where stock_id = $1 and beyond_usual order by beyond_usd desc limit 12`, [st.id])).rows;
  const n = (x: any) => (x == null ? null : Number(x));
  const map = (r: any) => ({ tx: r.tx_hash, ts: new Date(r.ts).toISOString(), regime: r.regime, usd: n(r.usd), price: n(r.price_usd), P: n(r.ref_price), dev_bps: n(r.dev_bps), L: n(r.l_tape), status: r.status, beyond: r.beyond_usual, page_full: r.page_full, premium_usd: n(r.premium_usd), beyond_usd: n(r.beyond_usd) });
  return NextResponse.json({ stock: st, view: anchor ? 'flags' : 'newest', anchor: anchor ? new Date(anchor).toISOString() : null, report: rep, lines: lines.reverse().map(map), flagged: flagged.map(map) }, { headers: { 'cache-control': 'no-store' } });
}
