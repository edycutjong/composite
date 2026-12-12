'use client';
import { useEffect, useRef } from 'react';
import { CG_ATTR } from '@/lib/stocks';
import { fx, utc } from './format';

const STATUS: Record<string, string> = {
  eligible: 'in the reference', 'solana-venue': 'Solana venue — left out by design', 'solana-identity': 'Solana mint by identity — left out', 'stale-age': 'last trade too old',
  'flag-stale': 'CoinGecko flags it stale', 'flag-anomaly': 'CoinGecko flags an anomaly', 'low-volume': 'volume below $25k', 'wide-spread': 'spread above 1 %',
  outlier: 'more than 5 % from the median', unclassified: 'venue not in the class table — excluded', 'no-price': 'no USD price',
};

/** Every constituent of the stored snapshot: venue, class, price, weight, age, status; excluded rows struck through. */
export function ConstituentDrawer({ data, onClose }: { data: { snapshot: any; constituents: any[]; stock: any }; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  const rows = [...data.constituents].sort((a, b) => (a.status === 'eligible' ? 0 : 1) - (b.status === 'eligible' ? 0 : 1) || (b.weight ?? 0) - (a.weight ?? 0) || b.vol_usd - a.vol_usd);
  const counts = rows.reduce<Record<string, number>>((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Constituents" tabIndex={-1} ref={ref}>
        <div className="slip-row">
          <div>
            <div className="eyebrow">{data.stock.ticker} · snapshot {utc(data.snapshot.ts_minute)}</div>
            <h2 className="display" style={{ fontSize: 30, margin: '4px 0 6px' }}>{rows.length} constituents</h2>
          </div>
          <button className="btn small" onClick={onClose}>Close ✕</button>
        </div>
        <p className="cap" style={{ marginTop: 0 }}>
          {Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(' · ')}. The reference is the weighted median over one price per venue (venue cap, n_eff). Fresh rows only; stale tail rows are counted, not stored. Each venue links to its CoinGecko page. <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a>
        </p>
        <div className="scroll-x">
          <table className="ctable">
            <thead><tr><th>venue</th><th>class</th><th>token</th><th className="num">price</th><th className="num">weight</th><th className="num">24h vol</th><th className="num">age</th><th>status</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={r.status === 'eligible' ? '' : 'out'}>
                  <td><a href={`https://www.coingecko.com/en/exchanges/${encodeURIComponent(r.venue)}`} target="_blank" rel="noreferrer">{r.venue}</a></td>
                  <td>{r.class}</td>
                  <td title={r.base}>{r.coin_id}</td>
                  <td className="num v">{fx(r.price, 2)}</td>
                  <td className="num">{r.status === 'eligible' && r.weight != null ? `${(r.weight * 100).toFixed(1)} %` : '–'}</td>
                  <td className="num">{r.vol_usd >= 1e6 ? `${(r.vol_usd / 1e6).toFixed(1)}M` : `${Math.round(r.vol_usd / 1e3)}k`}</td>
                  <td className="num">{r.age_s != null ? `${r.age_s} s` : '–'}</td>
                  <td>{STATUS[r.status] ?? r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </aside>
    </>
  );
}
