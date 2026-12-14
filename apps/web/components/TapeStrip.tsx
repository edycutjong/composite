import { fx, hhmmss, sg, usd, usd0 } from './format';

/** One printed line per Solana buy (from /api/tape), stamped WOULD REFUSE when it was beyond the usual-cost line.
 *  Shared by the /tape page and the /pitch deck so both print the tape the same way. */
export function TapeLines({ lines, anchor }: { lines: any[]; anchor: string | null }) {
  return (
    <div className="strip-inner">
      {lines.map((l: any, i: number) => {
        // a full stamp runs ~2 columns wide: when one of the next two buys is also flagged, stamp the short form so
        // stamps never overprint each other (the details stay in the tooltip)
        const detail = l.beyond ? `${l.beyond_usd >= 0.01 ? usd(l.beyond_usd) : '<$0.01'}${l.L != null ? ` · ${sg(l.dev_bps - l.L, 1)} bps over` : ''}` : '';
        const crowded = l.beyond && (lines[i + 1]?.beyond || lines[i + 2]?.beyond);
        return (
        <div key={l.tx} className={`tl ${l.beyond ? 'beyond' : ''} ${l.status === 'moving' ? 'moving' : ''} ${anchor === l.ts ? 'anchor' : ''}`} style={{ animationDelay: `${Math.min(i, 60) * 6}ms` }} title={`${l.ts} · $${fx(l.usd)} · ${l.status}${l.beyond ? ` · would refuse: ${detail}` : ''}${l.page_full ? ' · near a feed gap' : ''}`}>
          {l.beyond && <span className="wr">{crowded ? 'WOULD REFUSE' : `WOULD REFUSE · ${detail}`}</span>}
          <span className="t">{hhmmss(l.ts)}</span>
          <span className="p">BUY {fx(l.price, 2)}</span>
          <span className={`d ${l.dev_bps > 0 ? 'pos' : ''}`}>{sg(l.dev_bps, 1)} bps</span>
          <span className="t">{usd0(l.usd)}{l.status === 'moving' ? ' · moving' : ''}</span>
        </div>
        );
      })}
    </div>
  );
}
