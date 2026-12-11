// Mint metadata read from the mint ACCOUNT on-chain (architecture step 4): decimals and, for Token-2022 mints,
// the scaled-UI-amount multiplier. CoinGecko's decimal_place is only a cross-check.
export interface MintMeta {
  mint: string;
  program: string;
  decimals: number;
  /** Current UI multiplier (string, as published); '1' when the mint has no scaled-UI extension. */
  mult: string;
  /** Pending multiplier + its effective timestamp, when scheduled. */
  new_mult?: string | null;
  new_mult_effective_ts?: number | null;
  extensions: string[];
  read_at: string;
}

export function rpcFromEnv(): { url: string; headers: Record<string, string> } | null {
  const url = process.env.RPC_URL;
  if (!url) return null;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (process.env.RPC_TOKEN) headers['x-token'] = process.env.RPC_TOKEN;
  return { url, headers };
}

export async function rpcCall<T = any>(method: string, params: unknown[]): Promise<T> {
  const rpc = rpcFromEnv();
  if (!rpc) throw new Error('RPC_URL not set');
  const res = await fetch(rpc.url, {
    method: 'POST', headers: rpc.headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20_000),
  });
  const j: any = await res.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result as T;
}

export async function readMintMeta(mint: string): Promise<MintMeta> {
  const r: any = await rpcCall('getAccountInfo', [mint, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
  const v = r?.value;
  if (!v) throw new Error(`mint ${mint}: account not found`);
  const info = v.data?.parsed?.info;
  if (!info || typeof info.decimals !== 'number') throw new Error(`mint ${mint}: not a parsed mint account`);
  const exts: any[] = info.extensions ?? [];
  const scaled = exts.find((e) => e.extension === 'scaledUiAmountConfig');
  const st = scaled?.state ?? {};
  return {
    mint, program: v.owner, decimals: info.decimals,
    mult: st.multiplier != null ? String(st.multiplier) : '1',
    new_mult: st.newMultiplier != null ? String(st.newMultiplier) : null,
    new_mult_effective_ts: st.newMultiplierEffectiveTimestamp ?? null,
    extensions: exts.map((e) => e.extension), read_at: new Date().toISOString(),
  };
}

/** The multiplier in force at time t (seconds): the pending one once its effective timestamp has passed. */
export function multAt(m: MintMeta, tSec: number): number {
  if (m.new_mult != null && m.new_mult_effective_ts != null && tSec >= m.new_mult_effective_ts) return Number(m.new_mult);
  return Number(m.mult);
}
