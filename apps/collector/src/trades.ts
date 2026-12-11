// Normalise one CoinGecko onchain trade print for a stock mint (pure; tested against an on-chain-verified print).
import { multAt, type MintMeta } from './mint.js';

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export interface TradeAttrs {
  block_timestamp: string;
  tx_hash: string;
  tx_from_address?: string;
  kind?: string;
  from_token_address?: string;
  to_token_address?: string;
  from_token_amount?: string;
  to_token_amount?: string;
  price_from_in_usd?: string;
  price_to_in_usd?: string;
  volume_in_usd?: string;
  is_anomalous?: boolean;
  pool_address?: string;
  pool_dex?: string;
}

export interface NormalisedTrade {
  direction: 'buy' | 'sell' | 'unknown';
  kind_agrees: boolean | null;
  /** USD per share. */
  price_usd: number | null;
  price_src: 'usdc-amounts' | 'gt-usd';
  /** CoinGecko's own USD leg price ÷ multiplier, kept for comparison. */
  price_usd_gt: number | null;
  /** Shares (UI amount = raw amount × scaled-UI multiplier). */
  shares: number | null;
  counter_mint: string | null;
  counter_amount: number | null;
}

/**
 * Direction comes from the addresses (buy ⇔ to_token = the stock mint), never from `kind`.
 * The feed's token amounts are raw ÷ 10^decimals (no Token-2022 scaled-UI multiplier), so shares = amount × multiplier.
 * USDC-paired prints are priced from the amounts × CoinGecko's USDC/USD; the feed's USD leg price is kept as `price_usd_gt`.
 */
export function normaliseTrade(a: TradeAttrs, mint: string, mm: MintMeta | null | undefined, usdcUsd: number | null): NormalisedTrade {
  const buy = a.to_token_address === mint, sell = a.from_token_address === mint;
  const direction = buy ? 'buy' : sell ? 'sell' : 'unknown';
  const legUsd = Number(buy ? a.price_to_in_usd : a.price_from_in_usd);
  const legAmt = Number(buy ? a.to_token_amount : a.from_token_amount);
  const counterMint = (buy ? a.from_token_address : a.to_token_address) ?? null;
  const counterAmt = Number(buy ? a.from_token_amount : a.to_token_amount);
  const mult = mm && direction !== 'unknown' ? multAt(mm, Date.parse(a.block_timestamp) / 1000) : null;
  const shares = mult && legAmt > 0 ? legAmt * mult : null;
  const priceGt = mult && legUsd > 0 ? legUsd / mult : null;
  const priceAmt = counterMint === USDC_MINT && usdcUsd != null && shares ? (counterAmt * usdcUsd) / shares : null;
  return {
    direction, kind_agrees: a.kind ? a.kind === direction : null,
    price_usd: priceAmt ?? priceGt, price_src: priceAmt != null ? 'usdc-amounts' : 'gt-usd', price_usd_gt: priceGt,
    shares, counter_mint: counterMint, counter_amount: Number.isFinite(counterAmt) && counterAmt > 0 ? counterAmt : null,
  };
}
