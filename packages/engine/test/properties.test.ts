// Property tests for the protocol invariants I1, I2, I5 (architecture §Protocol Invariants), plus regime edges and
// the calibration maths. Randomised with a seeded PRNG so every run is reproducible (200 cases per property).
import { describe, expect, it } from 'vitest';
import {
  aggregateByTx, bucketFor, computeReference, fillNearest, finalizeSnapshot, floorFromStability, isQuiet, lagAlignedTest,
  looDeviations, regimeOf, structuralFromQuotes, venuePrices, type DerivativeRow, type RwaTicker, type VenueTable,
} from '../src/index.js';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const NOW = new Date('2026-12-12T02:00:30Z');
const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();
const venues: VenueTable = {
  version: 'prop',
  tickers: Object.fromEntries([
    ...['binance', 'kraken', 'bybit_spot', 'gate', 'okx', 'bitget', 'mexc', 'kucoin'].map((v) => [v, { class: 'CEX_SPOT' as const }]),
    ...['uniswap-v4-base', 'uniswap-v3-eth', 'aerodrome'].map((v) => [v, { class: 'DEX_EVM' as const }]),
    ...['orca', 'raydium', 'meteora'].map((v) => [v, { class: 'DEX_SOLANA' as const }]),
  ]),
  perps: { 'Binance (Futures)': { class: 'PERP_INDEX' }, 'OKX (Futures)': { class: 'PERP_INDEX' }, 'Bybit (Futures)': { class: 'PERP_INDEX' }, Phoenix: { class: 'PERP_SOLANA' }, Pacifica: { class: 'PERP_SOLANA' } },
};
const NONSOL = ['binance', 'kraken', 'bybit_spot', 'gate', 'okx', 'bitget', 'mexc', 'kucoin', 'uniswap-v4-base', 'uniswap-v3-eth', 'aerodrome'];
const SOL = ['orca', 'raydium', 'meteora'];
const MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh';
const tk = (id: string, price: number, vol: number, over: Partial<RwaTicker> = {}): RwaTicker => ({
  base: 'NVDAX', target: 'USDT', market: { name: id, identifier: id }, converted_last: { usd: price }, converted_volume: { usd: vol },
  bid_ask_spread_percentage: 0.1, last_traded_at: ago(60), is_anomaly: false, is_stale: false, coin_id: 'nvidia-xstock', ...over,
});
const perp = (market: string, index: number, vol: number): DerivativeRow => ({ market, symbol: 'NVDA-PERP', rwa_id: 'nvidia', index, volume_24h: vol, last_traded_at: NOW.getTime() / 1000 - 30, contract_type: 'perpetual' });

function world(r: () => number) {
  const P = 150 + r() * 50;
  const tickers = NONSOL.filter(() => r() < 0.8).map((v) => tk(v, P * (1 + (r() - 0.5) * 0.004), 30_000 + r() * 2_000_000));
  const derivs = ['Binance (Futures)', 'OKX (Futures)', 'Bybit (Futures)'].map((m) => perp(m, P * (1 + (r() - 0.5) * 0.003), 100_000 + r() * 5e6));
  return { P, tickers, derivs };
}
const input = (tickers: RwaTicker[], derivatives: DerivativeRow[]) => ({ stock_id: 'nvidia', now: NOW, tickers, derivatives, solanaMints: [MINT], venues, mintMeta: { mint: MINT, dec: 8, mult: '1.0028' } });

describe('I1 — the reference never depends on a Solana-hosted venue', () => {
  it('adding, removing or perturbing Solana pools / Solana perps leaves P, u and the hash unchanged (200 cases)', () => {
    const r = rng(1);
    for (let i = 0; i < 200; i++) {
      const w = world(r);
      const a = computeReference(input(w.tickers, w.derivs));
      const solRows = SOL.filter(() => r() < 0.7).map((v) => tk(v, w.P * (0.5 + r() * 2), r() * 1e8));
      const idRow = tk('bitget', w.P * (0.5 + r()), 9e9, { base: MINT.toUpperCase(), target: 'USDC' }); // identity gate: Solana mint on a CEX-classed row
      const solPerps = ['Phoenix', 'Pacifica'].map((m) => perp(m, w.P * (0.3 + r() * 3), r() * 1e9));
      const b = computeReference(input([...solRows, ...w.tickers, idRow], [...solPerps, ...w.derivs]));
      expect(b.P).toBe(a.P);
      expect(b.u_raw_bps).toBe(a.u_raw_bps);
      expect(b.u_bps).toBe(a.u_bps);
      expect(b.sha256).toBe(a.sha256);
      // …and they are still recorded and shown
      expect(b.constituents.filter((c) => c.status === 'solana-venue').length).toBe(solRows.length + solPerps.length);
      expect(b.counts['solana-identity']).toBe(1);
    }
  });
});

describe('I2 — same inputs → same hash', () => {
  it('row order, perp order and JSON re-serialisation do not change the hash (200 cases)', () => {
    const r = rng(2);
    for (let i = 0; i < 200; i++) {
      const w = world(r);
      const a = computeReference(input(w.tickers, w.derivs));
      const shuffled = [...w.tickers].sort(() => r() - 0.5);
      const reser = JSON.parse(JSON.stringify(shuffled)) as RwaTicker[];
      const b = computeReference(input(reser, [...w.derivs].reverse()));
      expect(b.sha256).toBe(a.sha256);
      expect(b.P).toBe(a.P);
    }
  });
  it('any change to an eligible input changes the hash', () => {
    const r = rng(3);
    const w = world(r);
    const a = computeReference(input(w.tickers, w.derivs));
    const t2 = w.tickers.map((t, j) => (j === 0 ? { ...t, converted_last: { usd: t.converted_last!.usd! + 0.000002 } } : t));
    expect(computeReference(input(t2, w.derivs)).sha256).not.toBe(a.sha256);
    const mm = computeReference({ ...input(w.tickers, w.derivs), mintMeta: { mint: MINT, dec: 8, mult: '1.0029' } });
    expect(mm.sha256).not.toBe(a.sha256);
  });
});

describe('I5 — quarantined rows are never averaged in, and are always shown', () => {
  it('an outlier (> 5 % from the first-pass median) is listed and moving it further leaves P unchanged (200 cases)', () => {
    const r = rng(5);
    for (let i = 0; i < 200; i++) {
      const w = world(r);
      if (w.tickers.length < 4) continue;
      const far = (k: number) => tk('kucoin', w.P * k, 5e7, { base: 'NVDAX2' });
      const k1 = 1.06 + r() * 0.5, k2 = k1 + 0.5 + r() * 5;
      const a = computeReference(input([...w.tickers, far(k1)], w.derivs));
      const b = computeReference(input([...w.tickers, far(k2)], w.derivs));
      const out = a.constituents.find((c) => c.base === 'NVDAX2')!;
      expect(out.status).toBe('outlier');
      expect(b.constituents.find((c) => c.base === 'NVDAX2')!.status).toBe('outlier');
      expect(a.P).toBe(b.P);
      expect(a.u_raw_bps).toBe(b.u_raw_bps);
      expect(a.venues.every((v) => v.price !== out.price_usd)).toBe(true);
      expect(a.counts.outlier).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('regime buckets (UTC, NYSE EST)', () => {
  it.each([
    ['2026-12-11T20:59:00Z', 'regular'],
    ['2026-12-11T21:00:00Z', 'after-hours'], // Fri close
    ['2026-12-12T00:59:00Z', 'after-hours'], // Sat 00:59 still Fri evening
    ['2026-12-12T01:00:00Z', 'weekend-dark'],
    ['2026-12-13T23:00:00Z', 'weekend-dark'],
    ['2026-12-14T00:30:00Z', 'weekend-dark'], // Sun evening
    ['2026-12-14T01:00:00Z', 'pre-open'],
    ['2026-12-14T14:29:00Z', 'pre-open'],
    ['2026-12-14T14:30:00Z', 'regular'],
    ['2026-12-14T21:30:00Z', 'after-hours'],
    ['2026-12-15T00:30:00Z', 'after-hours'], // Mon evening
    ['2026-12-15T05:00:00Z', 'pre-open'], // a weekday 12:00 WIB minute
  ])('%s → %s', (t, want) => expect(regimeOf(t)).toBe(want));
});

describe('move_bps and the final reference verdict', () => {
  const ref = { P: 100, verdict: 'OK' as const, reasons: [], fill_armed: true, ts: '2026-12-12T02:01:05Z' };
  it('measures the move against a previous snapshot ≤ 150 s old', () => {
    const s = finalizeSnapshot(ref, { P: 100.1, ts: '2026-12-12T02:00:05Z' });
    expect(s.move_bps).toBeCloseTo(10, 6);
    expect(s.verdict).toBe('OK');
    expect(s.fill_armed).toBe(true);
  });
  it('a move above cap_bps (50) → STALE, never armed', () => {
    const s = finalizeSnapshot(ref, { P: 100.6, ts: '2026-12-12T02:00:05Z' });
    expect(s.verdict).toBe('STALE');
    expect(s.reasons).toContain('reference-moving');
    expect(s.fill_armed).toBe(false);
  });
  it('no previous snapshot within 150 s → move unknown → STALE', () => {
    for (const prev of [null, { P: 100, ts: '2026-12-12T01:58:00Z' }]) {
      const s = finalizeSnapshot(ref, prev);
      expect(s.move_bps).toBeNull();
      expect(s.verdict).toBe('STALE');
      expect(s.fill_armed).toBe(false);
    }
  });
});

describe('calibration maths', () => {
  it('size buckets: next larger bucket; above $25k uncalibrated', () => {
    expect([1, 50, 51, 500, 4999, 5000, 5001, 25000, 25001].map(bucketFor)).toEqual([50, 50, 500, 500, 5000, 5000, 25000, 25000, null]);
  });
  it('leave-one-venue-out: identical venues → 0 deviation; floor is the 90 % requirement on a 0.5 bp grid', () => {
    const v = (id: string, price: number, vol = 1e6) => ({ venue_id: id, venue_class: 'CEX_SPOT' as const, price, vol_usd: vol, age_s: 60, n_rows: 1 });
    expect(looDeviations({ P: 100, u_raw_bps: 1, venues: [v('a', 100), v('b', 100), v('c', 100), v('d', 100)] })).toEqual([0, 0, 0, 0]);
    const snaps = Array.from({ length: 10 }, (_, i) => {
      const vs = [v('a', 100), v('b', 100.03), v('c', 99.97), v('d', 100.1 + i * 0.01), v('e', 99.9)];
      const P = 100; return { P, u_raw_bps: 0, venues: vs };
    });
    const f = floorFromStability(snaps);
    expect(f.floor_bps % 0.5).toBe(0);
    expect(f.coverage).toBeGreaterThanOrEqual(0.9);
    expect(f.can_arm).toBe(true);
  });
  it('a floor above 25 bps cannot arm, and its coverage at 25 bps is published', () => {
    const v = (id: string, price: number) => ({ venue_id: id, venue_class: 'CEX_SPOT' as const, price, vol_usd: 1e6, age_s: 60, n_rows: 1 });
    const f = floorFromStability([{ P: 100, u_raw_bps: 0, venues: [v('a', 95), v('b', 100), v('c', 105)] }]);
    expect(f.can_arm).toBe(false);
    expect(f.coverage_at_max).toBeLessThan(0.9);
  });
  it('quiet rule: moved ≤ u since the previous snapshot', () => {
    expect(isQuiet({ P: 1, u_bps: 5, move_bps: 5, verdict: 'OK' })).toBe(true);
    expect(isQuiet({ P: 1, u_bps: 5, move_bps: 5.01, verdict: 'OK' })).toBe(false);
    expect(isQuiet({ P: 1, u_bps: 5, move_bps: null, verdict: 'STALE' })).toBe(false);
    expect(isQuiet({ P: null, u_bps: 5, move_bps: 1, verdict: 'NO_REFERENCE' })).toBe(false);
  });
  it('structural_bps = median of quiet premiums; < 60 quiet minutes is thin; nearest bucket fill is labelled', () => {
    const obs = Array.from({ length: 70 }, (_, i) => ({ stock_id: 'nvidia', size_usd: 500, ts_minute: String(i), premium_bps: i % 7, quiet: i < 65 }));
    const s = structuralFromQuotes([...obs, { stock_id: 'nvidia', size_usd: 50, ts_minute: 'x', premium_bps: 3, quiet: true }]);
    expect(s.nvidia!['500']!.n_quiet).toBe(65);
    expect(s.nvidia!['500']!.thin).toBe(false);
    expect(s.nvidia!['50']!.thin).toBe(true);
    const n = fillNearest({ '50': null, '500': 3, '5000': null, '25000': 12 });
    expect(n.values).toEqual({ '50': 3, '500': 3, '5000': 12, '25000': 12 }); // nearest in log-size; ties → the smaller (stricter) bucket
    expect(n.src['5000']).toBe('nearest:25000');
    expect(fillNearest({ '50': 1, '500': null, '5000': 9, '25000': null }).src['500']).toBe('nearest:50');
  });
  it('one trade per tx_hash, volume-weighted; mixed-direction txs dropped', () => {
    const t = (tx: string, dir: string, p: number, sh: number) => ({ tx_hash: tx, stock_id: 'nvidia', ts: '2026-12-12T02:00:00Z', direction: dir, price_usd: p, shares: sh });
    const a = aggregateByTx([t('A', 'buy', 100, 1), t('A', 'buy', 102, 3), t('B', 'buy', 1, 1), t('B', 'sell', 1, 1)]);
    expect(a).toHaveLength(1);
    expect(a[0]!.price_usd).toBeCloseTo(101.5, 9);
    expect(a[0]!.rows).toBe(2);
  });
  it('lag-aligned test switches the headline only when the median premium halves', () => {
    const o = (raw: number, a60: number) => ({ stock_id: 's', size_usd: 50, raw, at60: a60, at120: null });
    expect(lagAlignedTest([o(10, 6), o(12, 7), o(8, 5)]).headline).toBe('beyond-usual');
    expect(lagAlignedTest([o(10, 4), o(12, 5), o(8, 3)]).headline).toBe('lag-aligned');
  });
  it('venuePrices collapses a venue to one price (median of its rows)', () => {
    const r = computeReference(input([tk('binance', 100, 1e6), tk('binance', 101, 1e6, { base: 'B2' }), tk('kraken', 100.5, 1e6), tk('okx', 100.4, 1e6)], [perp('Binance (Futures)', 100.3, 1e6)]));
    expect(venuePrices(r.constituents).find((v) => v.venue_id === 'binance')!.price).toBe(100.5);
  });
});

describe('review fixes (pre-freeze QA r1)', () => {
  it('a spot market and a perp market of the same exchange never merge into one venue price', () => {
    const v2: VenueTable = { ...venues, tickers: { ...venues.tickers, bybit: { class: 'CEX_SPOT' } }, perps: { ...venues.perps, 'Bybit (Futures)': { class: 'PERP_INDEX' } } };
    const d = { ...perp('Bybit (Futures)', 101, 5e6), exchange_id: 'bybit' };
    const r = computeReference({ ...input([tk('bybit', 100, 1e6), tk('kraken', 100, 1e6), tk('okx', 100, 1e6)], [d]), venues: v2 });
    const ids = r.venues.map((v) => v.venue_id);
    expect(ids).toContain('bybit');
    expect(ids).toContain('perp:bybit');
    expect(r.venues.find((v) => v.venue_id === 'bybit')!.venue_class).toBe('CEX_SPOT');
  });
  it('n_eff < 4 is shown but labelled NO_REFERENCE (thin), never armed', () => {
    const r = computeReference(input([tk('binance', 100, 1e7), tk('kraken', 100.01, 2e6), tk('okx', 100.02, 1e6)], [perp('Binance (Futures)', 100, 1e6)]));
    expect(r.n_eff!).toBeLessThan(4);
    expect(r.P).not.toBeNull();
    expect(r.verdict).toBe('NO_REFERENCE');
    expect(r.reasons).toContain('thin');
    expect(r.fill_armed).toBe(false);
  });
  it('the lag test compares each aligned median with the same paired quotes', () => {
    // two quotes have no later snapshot; their large raw premiums must not inflate the comparison
    const o = (raw: number, a60: number | null) => ({ stock_id: 's', size_usd: 50, raw, at60: a60, at120: null });
    const t = lagAlignedTest([o(4, 3), o(4, 3), o(4, 3), o(100, null), o(100, null)]);
    expect(t.pooled.raw60_p50).toBe(4);
    expect(t.headline).toBe('beyond-usual');
  });
});
