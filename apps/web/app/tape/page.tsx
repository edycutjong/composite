import type { Metadata } from 'next';
import { Tape } from '@/components/Tape';
import { fx, usd, usd0, utc } from '@/components/format';
import { pool } from '@/lib/server/core';

export const metadata: Metadata = { title: 'The tape — Composite', description: 'Every recorded Solana buy of four tokenized stocks, printed against the fair price of its minute. Powered by CoinGecko API.' };
export const dynamic = 'force-dynamic';

/** The page's own HTML carries the headline figures (the strip below fetches /api/tape in the browser), so a reader without JavaScript sees the report, not a placeholder. */
async function summary() {
  try {
    const rep = (await pool().query('select generated_at, window_from, window_to, body from tape_reports order by id desc limit 1')).rows[0];
    const T = rep?.body?.tape?.total;
    if (!T) return null;
    return (
      <p className="cap" data-ssr-summary>
        Latest report, printed {utc(new Date(rep.generated_at).toISOString())} from {utc(new Date(rep.window_from).toISOString())} to {utc(new Date(rep.window_to).toISOString())} (out-of-sample, calibration window excluded):
        {' '}{T.flagged.toLocaleString('en-US')} of {T.lined.toLocaleString('en-US')} lined quiet buys ({fx(T.flagged_pct_of_lined, 1)} %) were beyond the tape line, {usd(T.usd_beyond_line)} beyond the line on {usd0(T.usd_volume_quiet)} of quiet buys. The strip loads in the browser. Powered by CoinGecko API.
      </p>
    );
  } catch { return null; }
}
export default async function Page() { return <Tape summary={await summary()} />; }
