'use client';
import { useEffect, useRef, useState } from 'react';
import { CG_ATTR, STOCKS, stockById } from '@/lib/stocks';
import { fx, hhmmss, sg, usd, usd0, utc } from './format';

const REPO = 'https://github.com/edycutjong/composite/blob/main';
const REGIMES = ['after-hours', 'weekend-dark', 'pre-open'];

export function Tape({ summary = null }: { summary?: React.ReactNode }) {
  const [stock, setStock] = useState('nvidia');
  const [view, setView] = useState<'flags' | 'newest'>('flags');
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  useEffect(() => {
    let on = true;
    setD(null);
    fetch(`/api/tape?stock=${stock}&limit=180&view=${view}`, { cache: 'no-store' }).then((r) => r.json()).then((j) => { if (!on) return; if (j.error) setErr(j.error); else {
      setErr(null);
      // first visit: open on the stock with the most flagged buys (the strip's stamps are the point); a click overrides
      const t = j.report?.body?.tape;
      const best = t ? STOCKS.map((x) => x.id).sort((a, b) => (t[b]?.flagged ?? 0) - (t[a]?.flagged ?? 0))[0] : null;
      if (!picked.current && best && best !== stock) { picked.current = true; setStock(best); return; }
      picked.current = true; setD(j);
    } }).catch((e) => on && setErr(String(e)));
    return () => { on = false; };
  }, [stock, view]);
  // newest line on the right: start scrolled to the end, the way a tape comes out of the printer
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const flag = el.querySelector<HTMLElement>('.tl.anchor');
    el.scrollLeft = d?.view === 'flags' && flag ? Math.max(0, flag.offsetLeft - el.clientWidth * 0.6) : el.scrollWidth;
  }, [d]);
  const st = stockById(stock)!;
  const b = d?.report?.body;
  const T = b?.tape?.total;
  const S = b?.tape?.[stock];
  const cov = b?.coverage?.[stock];
  const persona = b?.persona;
  const o5k = b?.outcome?.['5000'];
  const w5 = o5k?.wait?.['5m'];

  return (
    <main>
      <div className="eyebrow">The tape · {b ? `${utc(b.window.from)} → ${b.window.closed ? utc(b.window.to) : `now (${utc(b.window.to)})`}` : 'loading'} · out-of-sample</div>
      <h1 className="tape-title">What Solana buyers paid<br />while NYSE was closed.</h1>
      <p className="lede">Every recorded out-of-sample buy of the four xStocks (USDC-paired, primary xStocks mint), printed against the fair price of its minute. A buy beyond the usual-cost line, in a minute when the reference held still, gets stamped <b style={{ color: 'var(--before)' }}>WOULD REFUSE</b> — these trades executed; Composite did not exist for them.</p>
      {err && <div className="err">{err}</div>}
      {!b && !err && (summary ?? <p className="cap">No report has been printed yet — the first one prints after the calibration window closes; never a fake figure.</p>)}
      {b && (
        <>
          <div className="figs" role="group" aria-label="Three figures, all four stocks">
            <div className="fig"><span>trades flagged beyond the tape line</span><b>{T.flagged.toLocaleString('en-US')}</b><span>of {T.lined.toLocaleString('en-US')} lined quiet buys ({fx(T.flagged_pct_of_lined, 1)} %)</span></div>
            <div className="fig"><span>dollars beyond the line</span><b>{usd(T.usd_beyond_line)}</b><span>on {usd0(T.usd_volume_quiet)} of quiet buys — small buyers, small gaps</span></div>
            <div className="fig"><span>dollars paid above the fair price</span><b>{usd(T.usd_above_fair)}</b><span>gross, quiet buys · median {sg(T.median_gross_bps, 2)} bps</span></div>
          </div>

          <div className="slip-row">
            <div className="tabs" role="tablist" aria-label="Stock" style={{ flex: 1 }}>
              {STOCKS.map((x) => <button key={x.id} role="tab" aria-selected={x.id === stock} onClick={() => { picked.current = true; setStock(x.id); }}>{x.ticker}</button>)}
            </div>
            <div className="seg" role="group" aria-label="Which lines">
              <button aria-pressed={view === 'flags'} onClick={() => setView('flags')}>Around the latest flag</button>
              <button aria-pressed={view === 'newest'} onClick={() => setView('newest')}>Newest</button>
            </div>
          </div>
          {S && <p className="cap" style={{ marginTop: 10 }}>{st.ticker}: {S.buys.toLocaleString('en-US')} buys · {S.quiet_buys.toLocaleString('en-US')} quiet · {S.flagged} flagged · {usd(S.usd_beyond_line)} beyond the line · {usd(S.usd_above_fair)} above fair · median gross {sg(S.median_gross_bps, 2)} bps · {d.view === 'flags' && d.anchor ? `${d.lines.length} lines around the latest flagged buy (${hhmmss(d.anchor)} UTC)` : `last ${d.lines.length} lines`}, time runs left → right</p>}

          <div className="strip-wrap">
            <div className="strip" ref={strip} tabIndex={0} aria-label={`${st.ticker} tape strip, scroll horizontally`}>
              <div className="strip-inner">
                {d.lines.map((l: any, i: number) => {
                  // a full stamp runs ~2 columns wide: when one of the next two buys is also flagged, stamp the short form so
                  // stamps never overprint each other (the details stay in the tooltip)
                  const detail = l.beyond ? `${l.beyond_usd >= 0.01 ? usd(l.beyond_usd) : '<$0.01'}${l.L != null ? ` · ${sg(l.dev_bps - l.L, 1)} bps over` : ''}` : '';
                  const crowded = l.beyond && (d.lines[i + 1]?.beyond || d.lines[i + 2]?.beyond);
                  return (
                  <div key={l.tx} className={`tl ${l.beyond ? 'beyond' : ''} ${l.status === 'moving' ? 'moving' : ''} ${d.anchor === l.ts ? 'anchor' : ''}`} style={{ animationDelay: `${Math.min(i, 60) * 6}ms` }} title={`${l.ts} · $${fx(l.usd)} · ${l.status}${l.beyond ? ` · would refuse: ${detail}` : ''}${l.page_full ? ' · near a feed gap' : ''}`}>
                    {l.beyond && <span className="wr">{crowded ? 'WOULD REFUSE' : `WOULD REFUSE · ${detail}`}</span>}
                    <span className="t">{hhmmss(l.ts)}</span>
                    <span className="p">BUY {fx(l.price, 2)}</span>
                    <span className={`d ${l.dev_bps > 0 ? 'pos' : ''}`}>{sg(l.dev_bps, 1)} bps</span>
                    <span className="t">{usd0(l.usd)}{l.status === 'moving' ? ' · moving' : ''}</span>
                  </div>
                  );
                })}
              </div>
            </div>
          </div>
          {cov && <p className="cap">Coverage: the feed recorded {usd0(cov.tape_24h_volume_usd)} of {st.ticker} volume over the {fx(cov.recorded_hours, 1)} h recorded in the last 24 h, against CoinGecko’s 24 h volume of the mint’s Solana tickers {usd0(cov.cg_24h_volume_usd)}; {persona?.all?.distinct_wallets.toLocaleString('en-US')} distinct buying wallets across the four stocks. {b.counts.coverage_gaps} feed holes ({fx(b.counts.gap_minutes, 1)} min) make counts near them lower bounds. Quiet rule: a buy is judged only if the reference moved less than its own uncertainty between the two snapshots around it. <a href={`${REPO}/docs/TAPE.md`} target="_blank" rel="noreferrer">Method →</a> · <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>}

          {o5k && w5 && (
            <section className="sec">
              <h2>Does refusing help?</h2>
              <p>The guard re-ran on every recorded Jupiter quote. Each time it refused a {usd0(5000)} buy, we looked at the same size later.</p>
              <div className="callout">
                Across all four stocks, the guard refused {o5k.refused_minutes} of {o5k.judged_minutes} judged minutes at $5,000. Five minutes later the premium was lower in <b>{w5.n - w5.waiting_lost} of {w5.n}</b> (median gain <b>{sg(w5.gain_p50, 1)} bps</b>), and {w5.inside_line_after} were back inside the line. Waiting lost in {w5.waiting_lost}. {(w5.ref_closed_bps_p50 ?? 0) > (w5.pool_closed_bps_p50 ?? 0)
                  ? <>More of the gap closed because <b>the reference moved toward the pool</b> (median {sg(w5.ref_closed_bps_p50, 1)} bps) than because the pool got cheaper ({sg(w5.pool_closed_bps_p50, 1)} bps): the line includes the reference’s latest move for that reason. {b.window.closed ? 'One closed window so far.' : 'One weekend, still in progress.'}</>
                  : <>More of the gap closed because <b>the pool got cheaper</b> (median {sg(w5.pool_closed_bps_p50, 1)} bps) than because the reference moved ({sg(w5.ref_closed_bps_p50, 1)} bps). {b.window.closed ? 'One closed window so far.' : 'One weekend, still in progress.'}</>}
              </div>
              <div className="scroll-x"><table className="rt"><thead><tr><th>size</th><th>refused / judged</th><th>wait</th><th>n</th><th>gain p25 / p50 / p75 (bps)</th><th>waiting lost</th><th>inside after</th></tr></thead>
                <tbody>{['50', '500', '5000', '25000'].flatMap((z) => ['5m', '15m', '60m'].map((k) => { const o = b.outcome[z]; const w = o.wait[k]; return <tr key={z + k}><td>{usd0(Number(z))}</td><td>{o.refused_minutes} / {o.judged_minutes}</td><td>{k}</td><td>{w.n}</td><td>{sg(w.gain_p25, 1)} / {sg(w.gain_p50, 1)} / {sg(w.gain_p75, 1)}</td><td>{w.waiting_lost}</td><td>{w.inside_line_after}</td></tr>; }))}</tbody></table></div>
            </section>
          )}

          <section className="sec">
            <h2>The measured premium</h2>
            <p>Gross premium of quiet {st.ticker} buys over the fair price of their minute, by regime — against the composite P and the spot-only P_spot, so the reference’s make-up is never hidden in one number.</p>
            <div className="scroll-x"><table className="rt"><thead><tr><th>regime</th><th>N</th><th>p50 vs P</th><th>p90 vs P</th><th>worst</th><th>p50 vs P_spot</th><th>p90 vs P_spot</th><th>on $5,000 at p50 / p90</th></tr></thead>
              <tbody>{['all', ...REGIMES].map((g) => { const h = b.headline[stock][g]; if (!h.vs_P.n) return null; return <tr key={g}><td>{g}</td><td>{h.vs_P.n}</td><td>{sg(h.vs_P.p50, 2)}</td><td>{sg(h.vs_P.p90, 2)}</td><td>{sg(h.vs_P.max, 2)}</td><td>{sg(h.vs_P_spot.p50, 2)}</td><td>{sg(h.vs_P_spot.p90, 2)}</td><td>{usd(h.vs_P.on5k_p50)} / {usd(h.vs_P.on5k_p90)}</td></tr>; })}</tbody></table></div>
          </section>

          <section className="sec">
            <h2>{st.ticker}: a guard at the usual line, on every recorded quote</h2>
            <p>Refusal rate = refused ÷ (filled + refused) at τ = 0. The usual cost is this route’s own median premium in the calibration window, so the line is a median, not a ceiling: how often it refuses depends on the stock and size, not on a tuned target. Where the route is dear (MSTRx), the usual cost itself is large and shown.</p>
            <div className="scroll-x"><table className="rt"><thead><tr><th>size</th><th>minutes</th><th>fill</th><th>refused</th><th>stale / no ref</th><th>refusal %</th><th>premium p50 / p90</th><th>usual (frozen)</th></tr></thead>
              <tbody>{['50', '500', '5000', '25000'].map((z) => { const p = b.policy[stock][z]; return <tr key={z}><td>{usd0(Number(z))}</td><td>{p.minutes}</td><td>{p.fill}</td><td>{p.refuse_usual}</td><td>{p.stale} / {p.no_reference}</td><td>{fx(p.refusal_rate_pct, 1)}</td><td>{sg(p.premium_p50, 1)} / {sg(p.premium_p90, 1)}</td><td>{sg(p.structural_bps, 2)}</td></tr>; })}</tbody></table></div>
          </section>

          <section className="sec">
            <h2>Who actually buys</h2>
            <p>From the trade feed, not a persona deck. The hero order on the Guard is $5,000; the measured median buy is far smaller.</p>
            <div className="scroll-x"><table className="rt"><thead><tr><th>regime</th><th>buys</th><th>distinct wallets</th><th>size p25 / p50 / p75 / p90</th><th>largest</th></tr></thead>
              <tbody>{['all', ...REGIMES].map((g) => { const p = persona[g]; if (!p.buys) return null; return <tr key={g}><td>{g}</td><td>{p.buys.toLocaleString('en-US')}</td><td>{p.distinct_wallets}</td><td>{usd(p.usd_p25)} / {usd(p.usd_p50)} / {usd(p.usd_p75)} / {usd(p.usd_p90)}</td><td>{usd(p.usd_max)}</td></tr>; })}</tbody></table></div>
          </section>

          <section className="sec">
            <h2>Is the fair price right?</h2>
            <p>Out-of-sample. Leave-one-out stability is the quantity the uncertainty floor was calibrated to reach, so ≈ 100 % there is by construction; the next-minute prediction columns are the real test. For every venue v, the reference rebuilt <i>without</i> v predicts v’s price one minute later — against CoinGecko’s own aggregate at the same minute. Published whichever wins. The last columns are the gap between our fair price and CoinGecko’s own aggregate over the whole tape period: how far a Solana-free fair price sits from CoinGecko’s own number.</p>
            <div className="scroll-x"><table className="rt"><thead><tr><th>stock</th><th>pairs</th><th>ours closer</th><th>our error p50</th><th>CoinGecko aggregate error p50</th><th>ours − CoinGecko aggregate p50 (|Δ| p50)</th><th>leave-one-out stable</th></tr></thead>
              <tbody>{STOCKS.map((x) => { const a = b.accuracy[x.id]; return <tr key={x.id}><td>{x.ticker}</td><td>{a.predict_next_minute.pairs.toLocaleString('en-US')}</td><td>{fx(a.predict_next_minute.ours_better_pct, 1)} %</td><td>{fx(a.predict_next_minute.ours_err_p50_bps, 2)} bps</td><td>{fx(a.predict_next_minute.cg_err_p50_bps, 2)} bps</td><td>{a.vs_coingecko_aggregate ? `${sg(a.vs_coingecko_aggregate.p50, 1)} bps (${fx(a.vs_coingecko_aggregate.abs_p50, 1)})` : '–'}</td><td>{fx(a.loo_stability_pct, 1)} %</td></tr>; })}</tbody></table></div>
          </section>

          <p className="cap" style={{ marginTop: 40 }}>Printed by <span className="mono">scripts/tape_report.ts</span> at {utc(b.generated_at)} · {b.params_version} · {b.counts.snapshots_used.toLocaleString('en-US')} snapshots, none from the calibration window (the script refuses otherwise). Precision is bounded by the 5-minute trade poll, 60 s snapshots and CoinGecko’s own ticker lag. <a href={`${REPO}/docs/TAPE.md`} target="_blank" rel="noreferrer">Full report and method</a>.</p>
        </>
      )}
    </main>
  );
}
