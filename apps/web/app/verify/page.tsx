import type { Metadata } from 'next';
import Link from 'next/link';
import receipts from '../../../../fixtures/receipts.json';
import { VerifyForm } from '@/components/Verify';
import { usd } from '@/components/format';

export const metadata: Metadata = { title: 'Verify — Composite', description: 'Re-check any composite receipt from Solana mainnet: memo, stored snapshot, re-derived hash, re-run decision.' };

export default function Page() {
  const rs = receipts as any[];
  return (
    <main>
      <div className="eyebrow">Verify</div>
      <h1 className="tape-title">Don’t trust the stamp.<br />Re-check it.</h1>
      <p className="lede">Every swap the guard builds carries a memo with the hash of the fair-price snapshot it was judged against, in the same transaction. Paste a signature: this page reads the memo from the chain, finds the stored snapshot, compares the hash re-derived from the raw CoinGecko pages, and re-runs the decision.</p>
      <VerifyForm />
      <h2 className="eyebrow" style={{ marginTop: 32 }}>The two mainnet receipts behind this entry (signed by a human, 12 Dec 2026)</h2>
      <div className="receipts" style={{ marginTop: 12 }}>
        {rs.map((r) => (
          <Link key={r.signature} href={`/verify/${r.signature}`} className="rcpt">
            <div className="slip">
              <div className="slip-row"><h3>{r.kind === 'T1' ? 'T1 · guarded swap + memo' : 'T2 · refusal receipt'}</h3><span className={`stamp ${r.verdict === 'FILL' ? 'filled' : 'refused'}`} style={{ fontSize: 22 }}>{r.verdict === 'FILL' ? 'FILLED' : 'REFUSED'}</span></div>
              <p className="mono" style={{ fontSize: 15, margin: '12px 0 6px' }}>{r.stock} · buy {usd(Number(r.size_usd))} · snapshot {String(r.snapshot_minute).slice(11, 16)} UTC</p>
              <p className="hash muted" style={{ margin: 0 }}>{r.signature}</p>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}
