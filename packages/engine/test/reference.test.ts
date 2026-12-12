import { describe, expect, it } from 'vitest';
import { capWeights, computeReference, looksSolanaAddress, weightedMedian, type RwaTicker, type VenueTable, type DerivativeRow } from '../src/index.js';

const NOW = new Date('2026-12-12T02:00:30Z');
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
const venues: VenueTable = {
  version: 'test',
  tickers: { binance: { class: 'CEX_SPOT' }, kraken: { class: 'CEX_SPOT' }, bybit_spot: { class: 'CEX_SPOT' }, 'uniswap-v4-base': { class: 'DEX_EVM' }, orca: { class: 'DEX_SOLANA' }, gate: { class: 'CEX_SPOT' } },
  perps: { 'Binance (Futures)': { class: 'PERP_INDEX' }, 'OKX (Futures)': { class: 'PERP_INDEX' }, Phoenix: { class: 'PERP_SOLANA' } },
};
const t = (id: string, price: number, vol: number, over: Partial<RwaTicker> = {}): RwaTicker => ({
  base: 'NVDAX', target: 'USDT', market: { name: id, identifier: id }, converted_last: { usd: price }, converted_volume: { usd: vol },
  bid_ask_spread_percentage: 0.1, last_traded_at: ago(60), is_anomaly: false, is_stale: false, coin_id: 'nvidia-xstock', ...over,
});
const MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
const base = (tickers: RwaTicker[], derivatives: DerivativeRow[] = []) => ({ stock_id: 'nvidia', now: NOW, tickers, derivatives, solanaMints: [MINT], venues });

describe('stats', () => {
  it('weighted median picks the value where cumulative weight crosses half', () => {
    expect(weightedMedian([{ v: 1, w: 1 }, { v: 2, w: 1 }, { v: 100, w: 1 }])).toBe(2);
    expect(weightedMedian([{ v: 1, w: 10 }, { v: 2, w: 1 }, { v: 3, w: 1 }])).toBe(1);
    expect(weightedMedian([])).toBeNull();
  });
  it('caps a dominant item and renormalises', () => {
    const w = capWeights([97, 1, 1, 1, 1, 1], 0.25);
    expect(Math.max(...w)).toBeLessThanOrEqual(0.25 + 1e-9);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
  });
  it('caps a group total', () => {
    const w = capWeights([10, 10, 1, 1], 1, (i) => (i < 2 ? 'perp' : null), { perp: 0.33 });
    expect(w[0]! + w[1]!).toBeCloseTo(0.33, 6);
  });
});

describe('reference', () => {
  it('upper-cased Solana mints are recognised as addresses; EVM addresses are not', () => {
    expect(looksSolanaAddress(MINT.toUpperCase())).toBe(true);
    expect(looksSolanaAddress('0x2e0847e891a4d8b1c3f6e0a1b2c3d4e5f6a7b8c9')).toBe(false);
    expect(looksSolanaAddress('NVDAX')).toBe(false);
  });
  it('gives Solana venues weight 0 and builds P from off-Solana venues', () => {
    const r = computeReference(base([t('binance', 130, 1e6), t('kraken', 130.1, 1e6), t('uniswap-v4-base', 130.2, 1e6), t('bybit_spot', 130.05, 1e6), t('gate', 130.15, 1e6), t('orca', 140, 9e9, { base: MINT.toUpperCase() })]));
    expect(r.constituents.find((c) => c.venue_id === 'orca')!.status).toBe('solana-venue');
    expect(r.P).toBe(130.1);
    expect(r.verdict).toBe('OK');
    expect(r.n_classes).toBe(2);
  });
  it('identity gate excludes a Solana mint even when the table says CEX, and blocks FILL', () => {
    const r = computeReference(base([t('binance', 130, 1e6), t('kraken', 130.1, 1e6), t('uniswap-v4-base', 130.2, 1e6), t('bybit_spot', 130, 1e6), t('gate', 130.1, 1e6, { base: MINT.toUpperCase() })]));
    expect(r.constituents.find((c) => c.venue_id === 'gate')!.status).toBe('solana-identity');
    expect(r.identity_only_excluded).toBe(1);
    expect(r.fill_armed).toBe(false);
  });
  it('excludes unclassified venues and lists them', () => {
    const r = computeReference(base([t('binance', 130, 1e6), t('newvenue', 120, 1e9)]));
    expect(r.unclassified_venues).toEqual(['newvenue']);
    expect(r.verdict).toBe('NO_REFERENCE');
  });
  it('drops stale, flagged, dusty and wide rows', () => {
    const r = computeReference(base([t('binance', 130, 1e6, { last_traded_at: ago(301) }), t('kraken', 130, 10), t('gate', 130, 1e6, { is_stale: true }), t('bybit_spot', 130, 1e6, { bid_ask_spread_percentage: 2 })]));
    expect(r.counts['stale-age']).toBe(1);
    expect(r.counts['low-volume']).toBe(1);
    expect(r.counts['flag-stale']).toBe(1);
    expect(r.counts['wide-spread']).toBe(1);
    expect(r.verdict).toBe('NO_REFERENCE');
  });
  it('quarantines > 5 % outliers', () => {
    const r = computeReference(base([t('binance', 130, 1e6), t('kraken', 130.1, 1e6), t('uniswap-v4-base', 130.2, 1e6), t('gate', 13.0, 1e6)]));
    expect(r.constituents.find((c) => c.venue_id === 'gate')!.status).toBe('outlier');
  });
  it('perp index rows are capped at 33 % and Solana perps are excluded', () => {
    const d = (market: string, index: number, vol: number): DerivativeRow => ({ market, symbol: 'NVDAUSDT', rwa_id: 'nvidia', exchange_id: market, index, volume_24h: vol, last_traded_at: NOW.getTime() / 1000 - 30, contract_type: 'perpetual' });
    const r = computeReference(base([t('binance', 130, 1e6), t('kraken', 130.1, 1e6), t('uniswap-v4-base', 130.2, 1e6), t('gate', 130.1, 1e6)], [d('Binance (Futures)', 131, 1e9), d('OKX (Futures)', 131, 1e9), d('Phoenix', 150, 1e9)]));
    const perpW = r.venues.filter((v) => v.venue_class === 'PERP_INDEX').reduce((s, v) => s + v.weight, 0);
    expect(perpW).toBeLessThanOrEqual(0.33 + 1e-9);
    expect(r.constituents.find((c) => c.venue_name === 'Phoenix')!.status).toBe('solana-venue');
    expect(r.P_spot).not.toBeNull();
  });
  it('hash is deterministic and independent of input order', () => {
    const rows = [t('binance', 130, 1e6), t('kraken', 130.1, 1e6), t('uniswap-v4-base', 130.2, 1e6)];
    const a = computeReference(base(rows));
    const b = computeReference(base([...rows].reverse()));
    expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.sha256).toBe(b.sha256);
    const c = computeReference(base([t('binance', 130.000001, 1e6), rows[1]!, rows[2]!]));
    expect(c.sha256).not.toBe(a.sha256);
  });
});

// a2a arch r01: the freeze is enforced in code — a params.ts edit after the freeze stops every consumer.
import { writeFileSync } from 'node:fs';
import { assertFrozenMatchesCode, assertVenuesPinned, loadFrozen } from '../src/frozen.js';
import { ENGINE_VERSION, PARAMS } from '../src/params.js';
describe('freeze enforcement (I8)', () => {
  const f = { params_version: 'params-test', engine_version: ENGINE_VERSION, global: { ...PARAMS } as Record<string, unknown> } as Parameters<typeof assertFrozenMatchesCode>[0];
  it('the committed freeze matches the code', () => expect(loadFrozen()?.params_version).toMatch(/^params-v1\.0-/));
  it('matching params pass', () => expect(() => assertFrozenMatchesCode(f)).not.toThrow());
  it('a drifted param throws', () => expect(() => assertFrozenMatchesCode({ ...f, global: { ...f.global, min_vol_usd: 1 } } as unknown as typeof f)).toThrow(/min_vol_usd/));
  it('another engine version throws', () => expect(() => assertFrozenMatchesCode({ ...f, engine_version: 'engine-v0.9' })).toThrow(/engine/));
  it('a missing file is "not frozen"; a corrupt one throws', () => {
    expect(loadFrozen('/nonexistent/params.json')).toBeNull();
    const tmp = `${process.env.TMPDIR ?? '/tmp'}/composite-bad-params.json`;
    writeFileSync(tmp, '{"params_version": "x", ');
    expect(() => loadFrozen(tmp)).toThrow();
  });
});

describe('venue table pinned to the freeze (I8)', () => {
  it('the committed venues.json is the frozen one (loadFrozen passes)', () => expect(loadFrozen()).not.toBeNull());
  it('a reclassified venue table throws', () => expect(() => assertVenuesPinned({ params_version: 'params-v1.0-202612120503' }, 'f'.repeat(64))).toThrow(/drifted/));
  it('a freeze without a pin throws', () => expect(() => assertVenuesPinned({ params_version: 'params-v9' }, 'f'.repeat(64))).toThrow(/no venue-table pin/));
  it('a freeze that wrote its own pin uses it', () => expect(() => assertVenuesPinned({ params_version: 'params-v9', venues_sha256: 'a'.repeat(64) }, 'a'.repeat(64))).not.toThrow());
});
