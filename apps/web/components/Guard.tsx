'use client';
import { useWallet } from '@solana/wallet-adapter-react';
import { VersionedTransaction } from '@solana/web3.js';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CG_ATTR, STOCKS, SIZES, stockById } from '@/lib/stocks';
import type { GuardPayload } from '@/lib/server/run';
import { ConstituentDrawer } from './ConstituentDrawer';
import { fx, hhmmss, reasonText, sg, usd, usd0, usualText, utc } from './format';
import { Integrations } from './Integrations';
import { PremiumRuler } from './PremiumRuler';
import { useHealth } from './Providers';

const LOG_MIN = Math.log(10), LOG_MAX = Math.log(25_000);
const toSlider = (usdv: number) => Math.round(((Math.log(usdv) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000);
const fromSlider = (v: number) => { const x = Math.exp(LOG_MIN + (v / 1000) * (LOG_MAX - LOG_MIN)); return x < 100 ? Math.round(x) : x < 1000 ? Math.round(x / 5) * 5 : Math.round(x / 50) * 50; };

interface SnapView { snapshot: any; perp_median: number | null; n_perp_venues: number; constituents: any[]; stock: any }
type Sign = { phase: 'idle' | 'building' | 'signing' | 'sending' | 'done' | 'error'; msg?: string; sig?: string; memo?: string; receipt?: boolean };

const b64ToBytes = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };

function session(): string {
  try { let s = sessionStorage.getItem('composite.session'); if (!s) { s = crypto.randomUUID(); sessionStorage.setItem('composite.session', s); } return s; } catch { return 'anon'; }
}

export function Guard() {
  const health = useHealth();
  const { publicKey, signTransaction, connected } = useWallet();
  const [stock, setStock] = useState('nvidia');
  const [size, setSize] = useState(5000);
  const [strict, setStrict] = useState(false);
  const [tau, setTau] = useState(0);
  const [capOn, setCapOn] = useState(false);
  const [cap, setCap] = useState(50);
  const [mode, setMode] = useState<'live' | 'replay'>('live');
  const [data, setData] = useState<GuardPayload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [snap, setSnap] = useState<SnapView | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [sign, setSign] = useState<Sign>({ phase: 'idle' });
  const [stampKey, setStampKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const reqId = useRef(0);
  const st = stockById(stock)!;
  const autoReplayed = useRef(false);

  // the collector paused → the live guard is STALE by design; switch the demo to the labelled replay once
  useEffect(() => { if (health?.mode === 'replay' && !autoReplayed.current) { autoReplayed.current = true; setMode('replay'); } }, [health?.mode]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);

  const run = useCallback(async (opts?: { at?: string | null }) => {
    const id = ++reqId.current;
    setBusy(true);
    try {
      const r = await fetch('/api/guard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stock, size_usd: size, tau_bps: tau, strict, cap_bps: capOn ? cap : null, mode, at: opts?.at ?? null, session: session() }) });
      const j = await r.json();
      if (id !== reqId.current) return;
      if (!r.ok) { setErr(j.error ?? `HTTP ${r.status}`); return; }
      setErr(null);
      setData((prev) => { if (!prev || prev.result.verdict !== j.result.verdict) setStampKey((k) => k + 1); return j; });
    } catch (e) { if (id === reqId.current) setErr(String(e)); } finally { if (id === reqId.current) setBusy(false); }
  }, [stock, size, tau, strict, capOn, cap, mode]);

  // moving any control re-runs the guard within one round-trip (debounced 250 ms)
  useEffect(() => { const t = setTimeout(() => run(), 250); return () => clearTimeout(t); }, [run]);
  // live: re-quote every 30 s so the verdict never rests on an old quote
  useEffect(() => { if (mode !== 'live') return; const id = setInterval(() => run(), 30_000); return () => clearInterval(id); }, [run, mode]);
  useEffect(() => {
    let on = true;
    const at = mode === 'replay' && data?.mode === 'replay' ? `?at=${encodeURIComponent(data.snapshot.ts_minute)}` : '';
    fetch(`/api/snapshot/${stock}${at}`, { cache: 'no-store' }).then((r) => r.json()).then((j) => on && !j.error && setSnap(j)).catch(() => {});
    return () => { on = false; };
  }, [stock, mode, data?.snapshot.ts_minute, data?.mode]);
  useEffect(() => { setSign({ phase: 'idle' }); }, [stock, size, tau, strict, capOn, cap, mode]);

  const res = data?.result;
  // the fair-price block renders from the (faster) stored-snapshot read until the guard's own snapshot arrives
  const s = data?.snapshot ?? (snap?.snapshot && snap.stock?.id === stock ? snap.snapshot : undefined);
  const v = res?.verdict ?? null;
  const refused = v?.startsWith('REFUSE') ?? false;
  const armed = v === 'FILL';
  const filled = sign.phase === 'done' && !sign.receipt;
  const premiumUsd = res?.premium_usd ?? null;
  const usual = data?.usual.bps ?? null;
  const tauRange = data?.tau_range ?? [-(Math.max(usual ?? 0, 0)), 100];
  const quoteAge = data ? Math.max(0, Math.round((now - Date.parse(data.quote.fetched_at)) / 1000)) : null;
  const P = s?.P ?? null;
  const spotGap = P && s?.P_spot ? (P / s.P_spot - 1) * 1e4 : null;
  const perpGap = P && snap?.perp_median ? (snap.perp_median / P - 1) * 1e4 : null;
  const cgDelta = P && s?.cg_aggregate ? (P / s.cg_aggregate - 1) * 1e4 : null;
  const excluded = snap ? snap.constituents.filter((c) => c.status !== 'eligible').length : null;
  const shownSize = data?.size_usd ?? size;

  async function signAndSwap(endpoint: '/api/swap-tx' | '/api/receipt-tx' = '/api/swap-tx') {
    if (!publicKey || !signTransaction) return;
    try {
      setSign({ phase: 'building' });
      const b = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stock, size_usd: size, tau_bps: tau, strict, cap_bps: capOn ? cap : null, user: publicKey.toBase58(), session: session() }) });
      const bj = await b.json();
      if (!b.ok) { setSign({ phase: 'error', msg: bj.error ?? `HTTP ${b.status}` }); return; }
      if (!bj.simulation.ok) { setSign({ phase: 'error', msg: `Simulation failed before signing (nothing was sent): ${JSON.stringify(bj.simulation.err)} ${bj.simulation.logs.join(' · ')}`.slice(0, 400) }); return; }
      setSign({ phase: 'signing', memo: bj.memo });
      const tx = VersionedTransaction.deserialize(b64ToBytes(bj.tx));
      const signed = await signTransaction(tx);
      setSign({ phase: 'sending', memo: bj.memo });
      const r = await fetch('/api/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision_id: bj.decision_id, signed: bytesToB64(signed.serialize()) }) });
      const rj = await r.json();
      if (!r.ok || !rj.confirmed) { setSign({ phase: 'error', msg: rj.error ?? `not confirmed (${rj.status}) ${rj.signature ?? ''}`, sig: rj.signature }); return; }
      setSign({ phase: 'done', sig: rj.signature, memo: bj.memo, receipt: endpoint === '/api/receipt-tx' });
      if (endpoint === '/api/swap-tx') setStampKey((k) => k + 1);
    } catch (e) { setSign({ phase: 'error', msg: String((e as Error).message ?? e).slice(0, 300) }); }
  }

  const tryPreset = (p: { stock: string; size: number; strict?: boolean; cap?: number | null; mode?: 'live' | 'replay' }) => {
    setStock(p.stock); setSize(p.size); setStrict(!!p.strict); setTau(0); setCapOn(p.cap != null); if (p.cap != null) setCap(p.cap); setMode(p.mode ?? 'live');
  };

  // which refusal is it: a user cap (premium inside the line), the Strict tolerance, or the usual line
  const capHit = !!res && res.cap_bps != null && (res.premium_bps ?? 0) > res.cap_bps && (res.gap_bps ?? 0) <= 0;
  const capUsd = res && res.cap_bps != null && res.premium_bps != null ? (res.usd_in ?? shownSize) * ((res.premium_bps - res.cap_bps) / 1e4) / (1 + res.premium_bps / 1e4) : null;
  const strictHit = !!res && res.reasons.some((r: string) => r.startsWith('strict-tolerance'));
  const stampClass = filled ? 'filled' : armed ? 'armed' : refused ? 'refused' : 'neutral';
  const stampText = filled ? 'FILLED' : armed ? 'FILL ARMED' : refused ? 'REFUSED' : v ?? '…';

  return (
    <>
      {data?.mode === 'replay' && (
        <div className="replay-banner" role="status">
          REPLAY · recorded {utc(data.snapshot.ts_minute)} — not live · sizes snap to the 4 recorded sizes
          <button className="btn small inv" onClick={() => setMode('live')}>Go live</button>
        </div>
      )}
      <main>
        <div className="guard">
          {/* ------------------------------------------------ left: the fair price */}
          <section className="g-fair" aria-labelledby="fair-h">
            <div className="tabs" role="tablist" aria-label="Stock">
              {STOCKS.map((x) => <button key={x.id} role="tab" aria-selected={x.id === stock} onClick={() => setStock(x.id)}>{x.ticker}</button>)}
            </div>
            <div className="fair">
              <div className="eyebrow" id="fair-h">Fair price · {st.name} ({st.symbol}) · {s?.regime ?? '…'} · {s ? `snapshot ${hhmmss(s.ts_minute)} UTC` : ''}</div>
              <div className="fair-fig" aria-live="polite"><small>$</small>{P ? fx(P, 2) : '—'}</div>
              <div className="band">
                ± <b>{fx(s?.u_bps, 1)} bps</b> · {s?.n_venues ?? '–'} eligible venues · n_eff {fx(s?.n_eff, 1)} · top issuer {s?.top_issuer_share != null ? `${Math.round(s.top_issuer_share * 100)} %` : '–'} · {s?.n_classes ?? '–'} classes · {excluded ?? '–'} excluded
              </div>
              <div className="vs">CoinGecko aggregate {s?.cg_aggregate ? `$${fx(s.cg_aggregate, 2)}` : '–'} (ours {sg(cgDelta, 1)} bps vs theirs)</div>
              <div className="vs">spot-only ${fx(s?.P_spot, 2)} ({sg(spotGap, 1)} bps) · perp index {snap?.perp_median ? `$${fx(snap.perp_median, 2)}` : '–'} ({sg(perpGap, 1)} bps)</div>
              <p className="nbbo">A weighted median of last prices and perp indices from CoinGecko — an NBBO-style reference, not a best bid and offer. Every Solana venue is left out, so a Solana pool never validates itself. <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a></p>
              <button className="btn small" onClick={() => setDrawer(true)} disabled={!snap}>All {snap?.constituents.length ?? ''} constituents →</button>
            </div>
          </section>

          {/* ------------------------------------------------ right: the intent slip */}
          <section className="slip g-slip" aria-labelledby="slip-h">
            <div className="slip-row">
              <h3 id="slip-h">Intent · {st.ticker}</h3>
              <div className="seg" role="group" aria-label="Live or replay">
                <button aria-pressed={mode === 'live'} onClick={() => setMode('live')}>Live</button>
                <button aria-pressed={mode === 'replay'} onClick={() => setMode('replay')}>Replay</button>
              </div>
            </div>

            <div className="verdict" aria-live="polite">
              <span key={stampKey} className={`stamp strike ${stampClass}`}>{stampText}{refused && v === 'REFUSE:POLICY' ? <small>· POLICY</small> : null}</span>
              <div className="verdict-why">
                {filled ? (
                  <><span className="big">Swap confirmed.</span>Memo <span className="hash">{sign.memo}</span> · <Link href={`/verify/${sign.sig}`}>verify {sign.sig?.slice(0, 8)}… →</Link></>
                ) : refused && res ? (
                  <>
                    <span className="big">{usd(res.premium_usd)} above fair on your {usd0(shownSize)}.</span>
                    Refused: {res.reasons.map(reasonText).join('; ')}. {capHit
                      ? <>Above your cap of {res.cap_bps} bps by <b className="r">{sg((res.premium_bps ?? 0) - (res.cap_bps ?? 0), 2)} bps = {usd(capUsd)}</b>.</>
                      : <>Gap <b className="r">{sg(res.gap_bps, 2)} bps = {usd(res.gap_usd)}</b> beyond the line.</>}{strictHit && res.L0_bps != null && res.premium_bps != null && res.premium_bps <= res.L0_bps ? <> The usual line ({sg(usual, 0)} bps usual cost on this route at this size) would fill it; Strict removes that allowance.</> : null}
                  </>
                ) : armed && res ? (
                  <>
                    <span className="big">Inside the line by {fx((res.L_bps ?? 0) - (res.premium_bps ?? 0), 1)} bps.</span>
                    Min-out set from the line (slippage {res.slippage_bps} bps): the swap <b className="a">reverts on-chain</b> rather than fill above it.{res.better_than_usual ? ' Better than usual right now.' : ''}
                  </>
                ) : res ? (
                  <><span className="big">No verdict this minute.</span>{res.reasons.map(reasonText).join('; ')}.{mode === 'live' ? ' Replay shows a recorded minute.' : ''}</>
                ) : err ? null : 'asking Jupiter for a quote…'}
              </div>
            </div>

            <table className="ledger">
              <tbody>
                <tr><td>Route (Jupiter){mode === 'live' && quoteAge != null ? <span className="cap">quote {quoteAge} s old{busy ? ' · re-quoting…' : ''}</span> : <span className="cap">recorded quote {data ? hhmmss(data.quote.fetched_at) : ''} UTC</span>}</td><td>{data ? `${data.quote.route.join(' → ') || '?'} · ${data.quote.hops} hop${data.quote.hops === 1 ? '' : 's'}` : '…'}</td></tr>
                <tr><td>Effective price<span className="cap">impact + fees included, mint-account units</span></td><td>${fx(res?.eff, 4)}</td></tr>
                <tr className="strong"><td>Premium vs fair</td><td><span className="nw">{sg(res?.premium_bps, 2)} bps</span> <span className="nw">= {usd(premiumUsd)}</span></td></tr>
                <tr><td>Usual cost here<span className="cap">{usualText(usual, shownSize)} · {data?.usual.src}</span></td><td>{sg(usual, 2)} bps</td></tr>
                <tr><td>Line L<span className="cap">u {fx(res?.u_bps, 1)} + move {fx(res?.move_bps, 1)} + usual {sg(res?.structural_bps, 1)} + τ {sg(res?.tau_bps, 0)}</span></td><td>{fx(res?.L_bps, 2)} bps{res?.cap_bps != null ? ` · cap ${res.cap_bps}` : ''}</td></tr>
              </tbody>
            </table>

            <PremiumRuler premium={res?.premium_bps ?? null} u={res?.u_bps ?? null} L={res?.L_bps ?? null} cap={res?.cap_bps ?? null} />

            {refused && res && (
              <ul className="options">
                <li><b>Wait</b> — inside the line {data?.last60.inside} of the last {data?.last60.judged} recorded minutes at {usd0(data?.last60.bucket ?? shownSize)}.</li>
                {res.tau_to_pass != null && !strict && !(res.cap_bps != null && (res.premium_bps ?? 0) > res.cap_bps) ? <li><b>Loosen</b> — passes at τ {sg(res.tau_to_pass, 0)} bps (accept {usd(shownSize * res.tau_to_pass / 1e4)} beyond the usual).</li> : null}
                {strict ? (res.L0_bps != null && (res.premium_bps ?? 0) <= res.L0_bps
                  ? <li><b>Switch to Usual line</b> — it allows this route’s usual cost ({sg(usual, 1)} bps) and would pass this quote.</li>
                  : <li><b>Usual line would still refuse</b> — by {sg((res.premium_bps ?? 0) - (res.L0_bps ?? 0), 1)} bps even with the usual cost ({sg(usual, 1)} bps) allowed.</li>) : null}
                <li><b>Accept the cost</b> — {usd(res.premium_usd)} above fair{capHit ? <>, {usd(capUsd)} of it above your cap</> : (res.gap_usd ?? 0) > 0 ? <>, {usd(res.gap_usd)} of it beyond the line</> : null}.</li>
                {connected && mode === 'live' && (
                  <li><b>Publish this refusal on-chain</b> — a memo-only receipt with the snapshot hash, signed by your wallet (network fee; it makes your intent public).{' '}
                    {sign.phase === 'done' && sign.receipt ? <Link href={`/verify/${sign.sig}`}>Published — verify {sign.sig?.slice(0, 8)}… →</Link>
                      : <button className="btn small" disabled={sign.phase === 'building' || sign.phase === 'signing' || sign.phase === 'sending'} onClick={() => signAndSwap('/api/receipt-tx')}>{sign.phase === 'building' ? 'Building…' : sign.phase === 'signing' ? 'Sign in wallet…' : sign.phase === 'sending' ? 'Confirming…' : 'Publish receipt'}</button>}
                  </li>
                )}
              </ul>
            )}

            <hr className="perf" />
            <div className="field slip-row">
              <div className="seg" role="group" aria-label="Side">
                <button aria-pressed>BUY</button>
                <button disabled title="sell calibration not measured">SELL</button>
              </div>
              <span className="cap">sell calibration not measured — no sell verdicts ship</span>
            </div>

            <div className="field">
              <div className="field-head"><label htmlFor="size">Size</label><span className="field-val">{usd0(shownSize)}{mode === 'replay' ? ' (recorded size)' : ''}</span></div>
              <div className="size-in">
                <input id="size" type="range" min={0} max={1000} value={toSlider(size)} onChange={(e) => setSize(fromSlider(Number(e.target.value)))} aria-label="Order size in USD, log scale" />
                <input type="number" min={10} max={25000} step={10} value={size} onChange={(e) => setSize(Math.min(25_000, Math.max(10, Number(e.target.value) || 10)))} aria-label="Order size in USD" />
              </div>
              <div className="ticks"><span>$10</span><span>$100</span><span>$1k</span><span>$10k</span><span>$25k</span></div>
            </div>

            <div className="field">
              <div className="field-head"><span>Policy</span>
                <div className="seg" role="group" aria-label="Policy">
                  <button aria-pressed={!strict} onClick={() => setStrict(false)}>Usual line</button>
                  <button aria-pressed={strict} onClick={() => setStrict(true)}>Strict</button>
                </div>
              </div>
              <div className="field-sub" style={{ marginTop: 6 }}>{strict ? 'Strict: no allowance for this route’s usual cost — the line is the fair price’s uncertainty plus its latest move (the usual cost stays in only where it is negative; τ = −max(usual, 0)).' : 'Usual line: refuse beyond the usual cost of this route at this size.'}</div>
            </div>

            <div className="field" aria-disabled={strict}>
              <div className="field-head"><label htmlFor="tau">Max extra $ on this order beyond the usual</label><span className="field-val">{strict ? 'none' : usd(shownSize * tau / 1e4)}</span></div>
              <input id="tau" type="range" min={Math.floor(tauRange[0])} max={100} step={1} value={strict ? Math.floor(tauRange[0]) : tau} disabled={strict} onChange={(e) => setTau(Number(e.target.value))} aria-label="Tolerance in basis points" />
              <div className="field-sub">{strict ? <>Strict sets τ = {sg(tauRange[0], 0)} bps: the usual cost ({usd(shownSize * -tauRange[0] / 1e4)} on this order) is not allowed.</> : <>τ = {sg(tau, 0)} bps (range {sg(tauRange[0], 0)} … +100; negative is stricter than usual)</>}</div>
            </div>

            <div className="field">
              <div className="field-head">
                <label><input type="checkbox" checked={capOn} onChange={(e) => setCapOn(e.target.checked)} style={{ width: 18, height: 18, verticalAlign: '-3px', marginRight: 8 }} />Max premium (bps), absolute cap</label>
                {capOn && <input type="number" value={cap} min={0} max={1000} onChange={(e) => setCap(Math.max(0, Number(e.target.value) || 0))} style={{ width: 110 }} aria-label="Cap in basis points" />}
              </div>
            </div>

            <hr className="perf" />
            {data && data.last60.ticks.length > 0 && (
              <div className="field">
                <div className="field-sub">last {data.last60.ticks.length} recorded minutes at {usd0(data.last60.bucket ?? shownSize)} · red = beyond the line</div>
                <div className="wait-strip" aria-hidden>
                  {data.last60.ticks.map((t) => {
                    const h = t.premium_bps == null || t.L_bps == null ? 4 : Math.max(4, Math.min(34, 17 + (t.premium_bps - t.L_bps) * 0.8));
                    return <i key={t.t} className={t.verdict.startsWith('REFUSE') ? 'r' : t.verdict === 'FILL' ? '' : 'x'} style={{ height: h }} title={`${hhmmss(t.t)} ${t.verdict} ${sg(t.premium_bps)} vs ${fx(t.L_bps, 1)}`} />;
                  })}
                </div>
              </div>
            )}

            {data && data.others.length > 0 && (
              <div className="field-sub" style={{ marginTop: 10 }}>
                Recorded this minute on Solana: {data.others.map((o) => `${usd0(o.size_usd)} ${sg(o.premium_bps, 1)} bps (${o.verdict === 'FILL' ? 'inside' : o.verdict.startsWith('REFUSE') ? 'beyond' : o.verdict.toLowerCase()})`).join(' · ')}. The reference is a cross-venue price, not a venue you can trade at.
              </div>
            )}

            {/* the signature element, in miniature: the judge's own intent printed on the tape and stamped */}
            {data && res && (
              <div className="minitape mono" aria-hidden>
                <span>{hhmmss(data.quote.fetched_at)}</span><span>BUY</span><span>{st.ticker}</span><span>{usd0(shownSize)}</span><span>{sg(res.premium_bps, 1)} bps</span>
                {(armed || refused || filled) && <span className={`mt-stamp ${refused ? 'r' : 'a'}`}>{filled ? 'FILLED' : armed ? 'FILL ARMED' : 'REFUSED'}</span>}
              </div>
            )}

            <div className="actions">
              {connected ? (
                <button className="btn solid" disabled={!armed || mode !== 'live' || sign.phase === 'building' || sign.phase === 'signing' || sign.phase === 'sending' || filled} onClick={() => signAndSwap()} title={!armed ? 'enabled only on FILL ARMED' : undefined}>
                  {sign.phase === 'building' ? 'Building + simulating…' : sign.phase === 'signing' ? 'Sign in your wallet…' : sign.phase === 'sending' ? 'Confirming on Solana…' : filled ? 'Filled' : `Sign & swap ${usd0(shownSize)}`}
                </button>
              ) : <span className="cap">Read-only dry run on a real quote. Connect a wallet (top right) to sign — the swap is built only on FILL ARMED, simulated first, and signed by you; this server holds no key.</span>}
              <Link className="btn" href="/verify">Verify a receipt</Link>
            </div>
            {sign.phase === 'error' && <div className="err" role="alert">{sign.msg}</div>}
            {err && <div className="err" role="alert">Upstream: {err}{s ? ` · last good snapshot ${hhmmss(s.ts_minute)} UTC` : ''}</div>}
            <div className="cap" style={{ marginTop: 12 }}>snapshot <span className="hash">{s?.sha256?.slice(0, 16)}…</span> · {data?.params_version} · <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a></div>
          </section>
          <section className="g-hook">
            <div className="hook">
              <h2>NYSE is closed. Solana isn’t.</h2>
              <p>Tokenized stocks trade all night on Solana with no closing price to check a quote against. Composite builds that price from the non-Solana venues CoinGecko lists for the stock (stale, thin and outlier rows dropped), and its swap <b>refuses</b> to trade through it — saying why, and what the gap would have cost you.</p>
              <p className="cap">Try it:</p>
              <div className="try">
                <button className="chip" onClick={() => tryPreset({ stock: 'microstrategy', size: 5000, mode: 'replay' })}>Replay MSTRx’s widest recorded gap at $5,000</button>
                <button className="chip" onClick={() => tryPreset({ stock: 'microstrategy', size: 25_000, strict: true })}>MSTRx · $25,000 · Strict</button>
                <button className="chip" onClick={() => tryPreset({ stock: 'microstrategy', size: 5000, cap: 30 })}>MSTRx · $5,000 · cap 30 bps</button>
                <button className="chip" onClick={() => tryPreset({ stock: 'nvidia', size: 5000, mode: 'replay' })}>Replay NVDAx’s closest recorded call</button>
                <button className="chip" onClick={() => tryPreset({ stock: 'tesla', size: 500 })}>TSLAx · $500 · live</button>
              </div>
            </div>
          </section>
        </div>
        <Integrations stock={stock} />
      </main>
      {drawer && snap && <ConstituentDrawer data={snap} onClose={() => setDrawer(false)} />}
    </>
  );
}
