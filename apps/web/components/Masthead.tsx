'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useHealth } from './Providers';
import { WalletButton } from './WalletButton';

export function Masthead() {
  const path = usePathname();
  const h = useHealth();
  const ages = (h?.stocks ?? []).map((s) => s.snapshot_age_s).filter((x): x is number => x != null);
  const age = ages.length ? Math.max(...ages) : null;
  const cur = (p: string) => (p === '/' ? path === '/' : path.startsWith(p)) ? 'page' : undefined;
  return (
    <header className="mast">
      <div className="mast-in">
        <Link href="/" className="brand" aria-label="Composite home"><b>COMPOSITE</b><span>fair-price guard</span></Link>
        <nav className="nav" aria-label="Main">
          <Link href="/" aria-current={cur('/')}>Guard</Link>
          <Link href="/tape" aria-current={cur('/tape')}>Tape</Link>
          <Link href="/verify" aria-current={cur('/verify')}>Verify</Link>
        </nav>
        <div className="mast-right">
          <span className={`livepill ${h?.mode === 'live' ? 'live' : ''}`} title="Snapshot age = time since the collector's last stored minute">
            <i aria-hidden />
            {h == null ? 'checking…' : h.mode === 'live' ? `FEED LIVE · snapshots ${age ?? '–'} s old` : h.mode === 'replay' ? `RECORDED · collector paused` : 'offline'}
          </span>
          <WalletButton />
        </div>
      </div>
    </header>
  );
}
