'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CG_ATTR } from '@/lib/stocks';
import { fx, utc } from './format';

export function VerifyForm({ initial = '' }: { initial?: string }) {
  const [sig, setSig] = useState(initial);
  const router = useRouter();
  const clean = sig.trim().replace(/^https?:\/\/(www\.)?solscan\.io\/tx\//, '').split(/[?#]/)[0]!;
  return (
    <form className="vform" onSubmit={(e) => { e.preventDefault(); if (clean) router.push(`/verify/${clean}`); }}>
      <input type="text" value={sig} onChange={(e) => setSig(e.target.value)} placeholder="Paste a transaction signature or a Solscan link" aria-label="Transaction signature" spellCheck={false} />
      <button className="btn solid" type="submit" disabled={!clean}>Verify</button>
    </form>
  );
}

/** Line-by-line re-check of a composite transaction (memo, stored snapshot, re-derived hash, re-run decision, fill). */
export function VerifyResult({ sig }: { sig: string }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tamper, setTamper] = useState(false);
  useEffect(() => {
    let on = true;
    setD(null); setErr(null);
    fetch(`/api/verify/${sig}${tamper ? '?tamper=1' : ''}`, { cache: 'no-store' }).then(async (r) => { const j = await r.json(); if (!on) return; if (!r.ok) setErr(j.error ?? `HTTP ${r.status}`); else setD(j); }).catch((e) => on && setErr(String(e)));
    return () => { on = false; };
  }, [sig, tamper]);
  const passN = d ? d.checks.filter((c: any) => c.pass).length : 0;
  return (
    <div className="slip" style={{ marginTop: 8 }}>
      <div className="slip-row">
        <h3>{d ? `${d.kind === 'T1' ? 'Guarded swap + memo' : 'Refusal receipt (memo only)'} · ${d.verdict ?? ''}` : 'Reading the transaction from Solana mainnet…'}</h3>
        <div className="seg" role="group" aria-label="Tamper test">
          <button aria-pressed={!tamper} onClick={() => setTamper(false)}>As on chain</button>
          <button aria-pressed={tamper} onClick={() => setTamper(true)}>Tamper one hex digit</button>
        </div>
      </div>
      {err && <div className="err" role="alert">{err}</div>}
      {d && (
        <>
          <div className="verdict" aria-live="polite" style={{ minHeight: 0 }}>
            <span key={`${tamper}`} className={`stamp strike ${d.pass ? 'filled' : 'refused'}`}>{d.pass ? 'PASS' : 'FAIL'}<small>{passN} / {d.checks.length} checks</small></span>
            <div className="verdict-why">
              {tamper ? <><span className="big">Tampered copy.</span>One hex digit of the memo’s snapshot hash was flipped before checking — a demonstration that a forged receipt fails. The chain’s memo is unchanged.</>
                : d.pass ? <><span className="big">Every line re-derives.</span>The memo on chain names a stored snapshot, the frozen engine re-derived that snapshot’s hash offline from its stored raw pages{d.decision_rechecked ? ', and the decision re-runs to the same verdict' : ''}.</>
                : <><span className="big">Something does not re-derive.</span>See the failing lines below.</>}
            </div>
          </div>
          <table className="ledger" style={{ marginTop: 14 }}>
            <tbody>
              <tr><td>Signature</td><td className="hash"><a href={d.solscan} target="_blank" rel="noreferrer">{d.signature.slice(0, 20)}… on Solscan ↗</a></td></tr>
              <tr><td>Transaction read from</td><td>{d.tx_source === 'bundled-copy' ? 'a copy of the confirmed transaction saved in the repo (fixtures/receipt-txs.json) — no RPC returned it; compare it on Solscan' : d.tx_source === 'rpc-history' ? 'a Solana history RPC (the primary RPC had pruned it)' : 'the Solana RPC'}</td></tr>
              <tr><td>Slot · time</td><td>{d.slot?.toLocaleString('en-US') ?? '–'} · {d.block_time ? utc(new Date(d.block_time * 1000).toISOString()) : '–'}</td></tr>
              <tr><td>Memo on chain{tamper ? ' (tampered copy)' : ''}</td><td className="hash" style={{ textAlign: 'left' }}>{d.memo ?? '–'}</td></tr>
              {d.snapshot && <tr><td>Stored snapshot<span className="cap">{d.snapshot.engine_version} · {d.snapshot.params_version}</span></td><td>{utc(d.snapshot.ts_minute)} · P ${fx(d.snapshot.P, 4)} · u_raw {fx(d.snapshot.u_raw_bps, 2)} bps · {d.snapshot.n_venues} venues · {d.snapshot.regime}</td></tr>}
              {d.rederivation && <tr><td>Re-derived hash<span className="cap">from the stored raw pages, checked {utc(d.rederivation.checked_at)}</span></td><td className="hash">{d.rederivation.sha256}</td></tr>}
              {d.fill && <tr><td>On-chain fill</td><td>{(Number(d.fill.usdc_spent_raw) / 1e6).toFixed(6)} USDC in → {d.fill.stock_received_raw} raw units out</td></tr>}
              <tr><td>Source</td><td>{d.source ?? 'chain only — no stored decision for this signature'}</td></tr>
            </tbody>
          </table>
          <ul className="checks">
            {d.checks.map((c: any, i: number) => (
              <li key={i} className={c.pass ? '' : 'fail'}>
                <span className={c.pass ? 'ok' : 'no'} aria-label={c.pass ? 'pass' : 'fail'}>{c.pass ? '✓' : '✗'}</span>
                <span>{c.name}</span>
                <span className="det">{c.detail}</span>
              </li>
            ))}
          </ul>
          <p className="cap">Re-checked live from Solana mainnet (transaction instructions, not logs) and the stored snapshots. <a href={CG_ATTR} target="_blank" rel="noreferrer">Powered by CoinGecko API</a> · <Link href="/verify">Verify another →</Link></p>
        </>
      )}
    </div>
  );
}
