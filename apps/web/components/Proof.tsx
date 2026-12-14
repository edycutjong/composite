'use client';
// Live pieces shared by /pitch and /judge. Each one calls the app's own public API from the browser (/api/guard,
// /api/verify) — the same calls a judge can make with curl — and shows what came back, with the time it took.
// Server-rendered fallbacks are passed in as children, so a reader without JavaScript sees recorded values, labelled.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { checksTally, fmtNum, sameCall, type NumFmt } from '@/lib/deck';
import { sg, usd } from './format';

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const nowUtc = () => new Date().toISOString().slice(11, 19);

/** Fires once, the first time the element is at least `frac` visible. */
function useVisibleOnce<T extends Element>(frac = 0.35) {
  const ref = useRef<T>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || on) return;
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setOn(true); io.disconnect(); } }, { threshold: frac });
    io.observe(el);
    return () => io.disconnect();
  }, [on, frac]);
  return [ref, on] as const;
}

/** A figure that prints its final value on the server and counts up to it once when it scrolls into view. */
export function CountUp({ value, fmt, className }: { value: number; fmt: NumFmt; className?: string }) {
  const [ref, on] = useVisibleOnce<HTMLSpanElement>(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el || reduced()) return;
    const t0 = performance.now(), dur = 1100;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      el.textContent = fmtNum(value * (1 - Math.pow(1 - k, 3)), fmt);
      if (k < 1) raf = requestAnimationFrame(tick); else el.textContent = fmtNum(value, fmt);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); el.textContent = fmtNum(value, fmt); };
  }, [on, value, fmt, ref]);
  return <span ref={ref} className={className}>{fmtNum(value, fmt)}</span>;
}

export interface GuardReq { stock: string; size_usd: number; mode: 'live' | 'replay'; at?: string }
async function postGuard(req: GuardReq) {
  const t0 = performance.now();
  const r = await fetch('/api/guard', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...req, tau_bps: 0, cap_bps: null, strict: false }), cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  const ms = Math.round(performance.now() - t0);
  if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { ...j, ms, at: nowUtc() };
}
async function getVerify(sig: string, tamper: boolean) {
  const t0 = performance.now();
  const r = await fetch(`/api/verify/${sig}${tamper ? '?tamper=1' : ''}`, { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  const ms = Math.round(performance.now() - t0);
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return { ...j, ms, at: nowUtc(), tally: checksTally(j.checks) };
}

/** Cover slip: re-runs the pinned replay against the live API and says whether it came back the same. */
export function ReplayCheck({ req, pinned }: { req: GuardReq; pinned: { verdict: string; gap_bps: number } }) {
  const [ref, on] = useVisibleOnce<HTMLParagraphElement>();
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    if (!on) return;
    postGuard(req).then((j) => {
      const r = j.result ?? {};
      setOut(sameCall(pinned, r)
        ? { ok: true, text: `re-run live at ${j.at} UTC (${j.ms} ms): same verdict, same gap` }
        : { ok: false, text: `re-run live at ${j.at} UTC: ${r.verdict ?? '?'} · gap ${sg(r.gap_bps, 2)} bps — differs from the pinned file` });
    }).catch((e) => setOut({ ok: false, text: `live re-run failed (${String(e.message ?? e).slice(0, 80)}); lines above are the pinned file` }));
  }, [on, req, pinned]);
  return (
    <p ref={ref} className={`pk-rerun mono ${out ? (out.ok ? 'ok' : 'no') : ''}`} aria-live="polite">
      {out ? <>{out.ok ? '✓' : '!'} {out.text}</> : <>recorded replay · <span className="muted">fixtures/hero-refusal.json</span></>}
    </p>
  );
}

/** The live guard on a fresh Jupiter quote — whatever it says, it says it with the gap. */
export function LiveQuote({ req, label, children }: { req: GuardReq; label: string; children?: React.ReactNode }) {
  const [ref, on] = useVisibleOnce<HTMLDivElement>();
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useCallback(() => {
    setBusy(true); setErr(null);
    postGuard(req).then((j) => setD(j)).catch((e) => setErr(String(e.message ?? e).slice(0, 160))).finally(() => setBusy(false));
  }, [req]);
  useEffect(() => { if (on) run(); }, [on, run]);
  const r = d?.result;
  const v = r?.verdict as string | undefined;
  const cls = v === 'FILL' ? 'armed' : v?.startsWith('REFUSE') ? 'refused' : 'neutral';
  const word = v === 'FILL' ? 'FILL ARMED' : v === 'REFUSE:POLICY' ? 'REFUSED · POLICY' : v?.startsWith('REFUSE') ? 'REFUSED' : v ?? '';
  return (
    <div ref={ref} className="pk-live" aria-live="polite">
      {!d && !err && (on ? <p className="mono muted pk-asking">asking Jupiter for a {label} quote, then judging it<span className="pk-caret" aria-hidden>▌</span></p> : children)}
      {err && <div className="err" role="alert">live call failed: {err}</div>}
      {r && (
        <>
          <div className="pk-live-head">
            <span key={d.at} className={`stamp strike ${cls}`}>{word}</span>
            <div>
              <p className="pk-live-big"><b>{sg(r.premium_bps, 2)} bps</b> vs a line of <b>{r.L_bps?.toFixed(2)} bps</b></p>
              <p className="mono muted">{label} · quote {d.quote?.fetched_at?.slice(11, 19)} UTC · {(d.quote?.route ?? []).join(' → ')} · answered in {d.ms} ms</p>
            </div>
          </div>
          <ul className="pk-ledger mono">
            <li><span>fair price (stored snapshot, {d.snapshot?.age_s ?? '–'} s old)</span><b>{usd(r.P, 2)}</b></li>
            <li><span>effective price on the route</span><b>{usd(r.eff, 4)}</b></li>
            <li><span>premium vs fair</span><b>{sg(r.premium_bps, 2)} bps = {usd(r.premium_usd)}</b></li>
            <li><span>line = u {r.u_bps?.toFixed(2)} + move {r.move_bps?.toFixed(2)} + usual {sg(r.structural_bps, 2)} + τ 0</span><b>{r.L_bps?.toFixed(2)} bps</b></li>
            {r.worst_premium_bps != null && <li><span>worst premium the locked min-out allows</span><b>{sg(r.worst_premium_bps, 2)} bps ≤ line</b></li>}
            {r.gap_bps != null && r.gap_bps > 0 && <li><span>beyond the line</span><b>{sg(r.gap_bps, 2)} bps = {usd(r.gap_usd)}</b></li>}
          </ul>
          <button className="btn small" onClick={run} disabled={busy}>{busy ? 'quoting…' : 'Quote again'}</button>
        </>
      )}
    </div>
  );
}

/** One cell per /verify check, in the order it runs them: verdigris passes, oxblood fails, outlined before the result. */
export function CheckCells({ n, checks, tone, className = 'pk-cells', label }: { n: number; checks?: { name: string; pass: boolean }[]; tone?: 'ok' | 'idle'; className?: string; label?: string }) {
  const list: ({ name: string; pass: boolean } | null)[] = checks ?? Array.from({ length: n }, () => null);
  const aria = label ?? (checks ? `${checks.filter((c) => c.pass).length} of ${checks.length} checks pass` : `${n} checks`);
  return (
    <svg className={className} viewBox={`0 0 ${list.length * 12 - 3} 14`} role="img" aria-label={aria}>
      {list.map((c, i) => (
        <rect key={i} x={i * 12 + 0.5} y={0.5} width={8} height={13} className={c == null ? (tone ?? 'idle') : c.pass ? 'ok' : 'no'}>
          {c && <title>{`${c.pass ? 'pass' : 'FAIL'} · ${c.name}`}</title>}
        </rect>
      ))}
    </svg>
  );
}

/** The two mainnet receipts, re-checked from the chain on view; one toggle flips a memo digit in a local copy. */
export function ReceiptChecks({ items }: { items: { sig: string; label: string; n: number }[] }) {
  const [ref, on] = useVisibleOnce<HTMLDivElement>();
  const [tamper, setTamper] = useState(false);
  const [res, setRes] = useState<Record<string, any>>({});
  useEffect(() => {
    if (!on) return;
    let live = true;
    setRes({});
    for (const it of items) getVerify(it.sig, tamper).then((j) => live && setRes((m) => ({ ...m, [it.sig]: j }))).catch((e) => live && setRes((m) => ({ ...m, [it.sig]: { error: String(e.message ?? e) } })));
    return () => { live = false; };
  }, [on, tamper, items]);
  return (
    <div ref={ref} className="pk-checks">
      <div className="seg" role="group" aria-label="Tamper test">
        <button aria-pressed={!tamper} onClick={() => setTamper(false)}>As on chain</button>
        <button aria-pressed={tamper} onClick={() => setTamper(true)}>Tamper one hex digit</button>
      </div>
      <ul>
        {items.map((it) => {
          const j = res[it.sig];
          return (
            <li key={it.sig + tamper} className="mono">
              <span className="pk-ck-l">{it.label}</span>
              <CheckCells n={it.n} checks={j?.checks} />
              {!on ? <span className="muted">re-checks from mainnet when shown · <Link href={`/verify/${it.sig}`}>/verify</Link></span>
                : !j ? <span className="muted">reading the transaction from Solana mainnet…</span>
                : j.error ? <span className="no">{j.error}</span>
                : <><span className={`stamp strike pk-mini ${j.pass ? 'filled' : 'refused'}`}>{j.pass ? 'PASS' : 'FAIL'}</span><span>{j.tally.pass} / {j.tally.total} checks · {j.ms} ms · {j.tx_source === 'bundled-copy' ? 'bundled copy' : j.tx_source === 'rpc-history' ? 'history RPC' : 'RPC'} · <Link href={`/verify/${it.sig}`}>open ↗</Link></span></>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** /judge: the three checks behind the core claim, run in order from the judge's own browser. */
export function ThreeChecks({ replay, pinned, sig }: { replay: GuardReq; pinned: { verdict: string; gap_bps: number }; sig: string }) {
  type Row = { state: 'idle' | 'run' | 'ok' | 'no'; text: string; ms?: number };
  const idle: Row[] = [{ state: 'idle', text: '' }, { state: 'idle', text: '' }, { state: 'idle', text: '' }];
  const [rows, setRows] = useState<Row[]>(idle);
  const [busy, setBusy] = useState(false);
  const set = (i: number, r: Row) => setRows((x) => x.map((y, k) => (k === i ? r : y)));
  const run = async () => {
    setBusy(true); setRows(idle);
    try {
      set(0, { state: 'run', text: 'replaying the recorded MSTRx $5,000 minute…' });
      const g = await postGuard(replay);
      const r = g.result ?? {};
      set(0, { state: sameCall(pinned, r) && r.verdict?.startsWith('REFUSE') ? 'ok' : 'no', ms: g.ms, text: `${r.verdict} · premium ${sg(r.premium_bps, 2)} bps = ${usd(r.premium_usd)} · ${sg(r.gap_bps, 2)} bps = ${usd(r.gap_usd)} past the line` });
    } catch (e) { set(0, { state: 'no', text: String((e as Error).message) }); }
    try {
      set(1, { state: 'run', text: 'reading T1 from Solana mainnet…' });
      const v = await getVerify(sig, false);
      set(1, { state: v.pass ? 'ok' : 'no', ms: v.ms, text: `${v.pass ? 'PASS' : 'FAIL'} · ${v.tally.pass} / ${v.tally.total} checks re-derive (${v.verdict}, slot ${v.slot?.toLocaleString('en-US')})` });
    } catch (e) { set(1, { state: 'no', text: String((e as Error).message) }); }
    try {
      set(2, { state: 'run', text: 'flipping one memo digit in a local copy…' });
      const v = await getVerify(sig, true);
      set(2, { state: v.pass ? 'no' : 'ok', ms: v.ms, text: `${v.pass ? 'PASS — the tamper was not caught' : 'FAIL, as it should'} · ${v.tally.pass} / ${v.tally.total} checks pass on the tampered copy` });
    } catch (e) { set(2, { state: 'no', text: String((e as Error).message) }); }
    setBusy(false);
  };
  const names = ['Guard refuses the recorded overpay', 'The mainnet fill re-derives from chain', 'A forged receipt fails'];
  return (
    <div className="jg-run slip">
      <div className="slip-row"><h3>Run all three from this page</h3><button className="btn solid" onClick={run} disabled={busy}>{busy ? 'running…' : 'Run the three checks'}</button></div>
      <ol className="jg-run-list" aria-live="polite">
        {rows.map((r, i) => (
          <li key={i} className={`mono ${r.state}`}>
            <span className="jg-run-mark" aria-hidden>{r.state === 'ok' ? '✓' : r.state === 'no' ? '✗' : r.state === 'run' ? '…' : '·'}</span>
            <span><b>{names[i]}</b>{r.text ? <> — {r.text}</> : null}{r.ms != null ? <span className="muted"> · {r.ms} ms</span> : null}</span>
          </li>
        ))}
      </ol>
      <p className="cap" style={{ margin: 0 }}>Three requests from your browser to this app’s public API (<span className="mono">POST /api/guard</span>, <span className="mono">GET /api/verify/…</span>, the same with <span className="mono">?tamper=1</span>). Nothing is signed or sent to Solana.</p>
    </div>
  );
}

/** A command line with a copy button (the command stays selectable text without JavaScript). */
export function CopyCmd({ cmd, note }: { cmd: string; note?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="jg-cmd">
      <code className="mono">{cmd}</code>
      {note && <span className="cap">{note}</span>}
      <button className="btn small" onClick={() => { navigator.clipboard?.writeText(cmd).then(() => { setOk(true); setTimeout(() => setOk(false), 1400); }); }} aria-label={`Copy: ${cmd}`}>{ok ? 'copied' : 'copy'}</button>
    </div>
  );
}
