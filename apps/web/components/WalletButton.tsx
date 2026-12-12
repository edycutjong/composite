'use client';
import { WalletReadyState } from '@solana/wallet-adapter-base';
import { useWallet } from '@solana/wallet-adapter-react';
import { useEffect, useRef, useState } from 'react';

export const short = (k: string) => `${k.slice(0, 4)}…${k.slice(-4)}`;

export function WalletButton() {
  const { wallets, wallet, select, connect, disconnect, connected, connecting, publicKey } = useWallet();
  const [open, setOpen] = useState(false);
  const [want, setWant] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (want && wallet && !connected && !connecting) { setWant(false); connect().catch(() => {}); } }, [want, wallet, connected, connecting, connect]);
  useEffect(() => {
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', f);
    return () => document.removeEventListener('mousedown', f);
  }, []);
  const installed = wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable);
  if (connected && publicKey) return <button className="btn small" onClick={() => disconnect()} title="Disconnect">{wallet?.adapter.name ?? 'wallet'} · {short(publicKey.toBase58())}</button>;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={connecting}>{connecting ? 'Connecting…' : 'Connect wallet to sign'}</button>
      {open && (
        <div className="slip" style={{ position: 'absolute', right: 0, top: 48, zIndex: 30, width: 280, padding: 14 }}>
          {installed.length ? installed.map((w) => (
            <button key={w.adapter.name} className="btn small" style={{ width: '100%', marginBottom: 6, justifyContent: 'flex-start' }} onClick={() => { select(w.adapter.name); setWant(true); setOpen(false); }}>
              {w.adapter.icon ? <img src={w.adapter.icon} alt="" width={18} height={18} /> : null}{w.adapter.name}
            </button>
          )) : <p className="cap" style={{ margin: 0 }}>No Solana wallet found in this browser. Install <a href="https://phantom.com" target="_blank" rel="noreferrer">Phantom</a> or <a href="https://solflare.com" target="_blank" rel="noreferrer">Solflare</a>. The guard works without one — every verdict is a full dry run on a real quote.</p>}
        </div>
      )}
    </div>
  );
}
