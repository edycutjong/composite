'use client';
import { useEffect, useState } from 'react';
import { CG_ATTR } from '@/lib/stocks';
import { hhmmss } from './format';

/** Sponsor-integration proof (footer, collapsible): the collector's last 50 CoinGecko calls and what fed this price. */
export function Integrations({ stock }: { stock: string }) {
  const [d, setD] = useState<any>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (!open) return; fetch(`/api/integrations?stock=${stock}`, { cache: 'no-store' }).then((r) => r.json()).then(setD).catch(() => {}); }, [open, stock]);
  return (
    <details className="integr" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>CoinGecko calls behind this price — endpoints, status, latency</summary>
      {!d ? <p className="cap">loading…</p> : (
        <div>
          <p className="cap">
            The collector (the only CoinGecko caller; it holds the key) has made {d.totals.calls.toLocaleString('en-US')} calls since {d.totals.since?.slice(0, 16).replace('T', ' ')} UTC, {d.totals.non200} non-200.
            {d.key ? ` Last /key read ${d.key.ts.slice(11, 16)} UTC: ${d.key.remaining.toLocaleString('en-US')} of ${d.key.monthly.toLocaleString('en-US')} monthly credits left on a key shared with other projects${d.key.credits_per_hour_shared_key != null ? ` (≈ ${d.key.credits_per_hour_shared_key.toLocaleString('en-US')} credits/h across all of them)` : ''}.` : ''}
            {' '}<a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a>
          </p>
          {d.fed_snapshot && (
            <>
              <h3 className="eyebrow" style={{ margin: '18px 0 6px' }}>Endpoints that fed the {d.fed_snapshot.minute.slice(11, 16)} UTC snapshot</h3>
              <div className="scroll-x"><table className="ctable"><thead><tr><th>endpoint</th><th className="num">calls</th><th className="num">status</th><th className="num">avg ms</th></tr></thead>
                <tbody>{d.fed_snapshot.endpoints.map((e: any) => <tr key={e.endpoint}><td>{e.endpoint}</td><td className="num">{e.n}</td><td className="num">{e.min_status === e.max_status ? e.min_status : `${e.min_status}–${e.max_status}`}</td><td className="num">{e.ms}</td></tr>)}</tbody></table></div>
            </>
          )}
          <h3 className="eyebrow" style={{ margin: '18px 0 6px' }}>Last 50 calls</h3>
          <div className="scroll-x"><table className="ctable"><thead><tr><th>time (UTC)</th><th>endpoint</th><th>stock</th><th className="num">status</th><th className="num">ms</th></tr></thead>
            <tbody>{d.calls.map((c: any, i: number) => <tr key={i}><td>{hhmmss(c.ts)}</td><td>{c.endpoint}</td><td>{c.stock ?? '–'}</td><td className="num">{c.status}</td><td className="num">{c.ms}</td></tr>)}</tbody></table></div>
        </div>
      )}
    </details>
  );
}
