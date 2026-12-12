'use client';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { createContext, useContext, useEffect, useState } from 'react';

// Wallet Standard wallets (Phantom, Solflare, Backpack…) register themselves; no adapter list needed. The endpoint is only
// used for cluster detection — every chain read and the send go through this app's own /api/*, never from the browser.
const ENDPOINT = 'https://api.mainnet-beta.solana.com';

export interface Health { mode: 'live' | 'replay' | 'down'; stocks?: { stock: string; snapshot_age_s: number | null; live: boolean }[]; collector_last_call_age_s?: number | null; params_version?: string }
const HealthCtx = createContext<Health | null>(null);
export const useHealth = () => useContext(HealthCtx);

export function Providers({ children }: { children: React.ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => fetch('/api/health', { cache: 'no-store' }).then((r) => r.json()).then((h) => on && setHealth(h)).catch(() => on && setHealth({ mode: 'down' }));
    tick();
    const id = setInterval(tick, 30_000);
    return () => { on = false; clearInterval(id); };
  }, []);
  return (
    <ConnectionProvider endpoint={ENDPOINT}>
      <WalletProvider wallets={[]} autoConnect>
        <HealthCtx.Provider value={health}>{children}</HealthCtx.Provider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
