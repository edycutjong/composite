import { describe, expect, it } from 'vitest';
import { normaliseTrade, USDC_MINT } from '../src/trades.js';
import { multAt, type MintMeta } from '../src/mint.js';

// Real print, verified on-chain with getTransaction (raw delta 11,695,914 = 0.11695914 × 10^8): docs/DX-LOG.md #1–2.
const NVDAX = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
const print = {
  block_timestamp: '2026-12-11T20:07:15Z', tx_hash: '4SigtRhL5nUh6JPYcapRwNRRXF2VyYtzwvvvgfX3FWxTxcoZovAdvkL3KpzkSipkXDkUyi8xfuMC9RKU2Zmum6Yi',
  kind: 'buy', from_token_address: USDC_MINT, to_token_address: NVDAX, from_token_amount: '15.049033', to_token_amount: '0.11695914',
  price_from_in_usd: '1.0035723814434590875633861820422582637011240806902103795501024', price_to_in_usd: '129.12880418094045073812001799876503504480607004259725281636256',
};
const meta: MintMeta = { mint: NVDAX, program: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', decimals: 8, mult: '1.001701196801074', new_mult: '1.0028200945446666', new_mult_effective_ts: 1796175000, extensions: ['scaledUiAmountConfig'], read_at: '2026-12-11T20:13:36Z' };

describe('normaliseTrade', () => {
  it('applies the scheduled multiplier once its effective time has passed', () => {
    expect(multAt(meta, 1796175000 - 1)).toBeCloseTo(1.001701196801074, 12);
    expect(multAt(meta, 1797019635)).toBeCloseTo(1.0028200945446666, 12);
  });
  it('prices a USDC buy from the amounts and CoinGecko USDC/USD, per share', () => {
    const n = normaliseTrade(print, NVDAX, meta, 0.9997);
    expect(n.direction).toBe('buy');
    expect(n.kind_agrees).toBe(true);
    expect(n.price_src).toBe('usdc-amounts');
    const shares = 0.11695914 * 1.0028200945446666;
    expect(n.shares).toBeCloseTo(shares, 10);
    expect(n.price_usd).toBeCloseTo((15.049033 * 0.9997) / shares, 6); // ≈ 128.27
    // the feed's own USD price, divided by the multiplier, sits ~39 bps higher (its USDC is valued at $1.0036)
    expect(((n.price_usd_gt! / n.price_usd!) - 1) * 1e4).toBeGreaterThan(30);
  });
  it('takes direction from addresses even when kind disagrees', () => {
    const n = normaliseTrade({ ...print, kind: 'sell' }, NVDAX, meta, 1);
    expect(n.direction).toBe('buy');
    expect(n.kind_agrees).toBe(false);
  });
  it('labels non-USDC pairs gt-usd and leaves unknown directions unpriced', () => {
    const sol = normaliseTrade({ ...print, from_token_address: 'So11111111111111111111111111111111111111112' }, NVDAX, meta, 1);
    expect(sol.price_src).toBe('gt-usd');
    const other = normaliseTrade({ ...print, to_token_address: 'Other111111111111111111111111111111111111111' }, NVDAX, meta, 1);
    expect(other.direction).toBe('unknown');
    expect(other.price_usd).toBeNull();
  });
  it('never prices without mint metadata (no assumed multiplier)', () => {
    expect(normaliseTrade(print, NVDAX, null, 1).price_usd).toBeNull();
  });
});
