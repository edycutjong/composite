import { describe, expect, it } from 'vitest';
import { coverageGaps, judgeTapeTrade, quantiles, usdAbove, waitOutcome, type TapeSnap } from '../src/tape.js';

const snap = (P: number, u = 10, move = 2, verdict = 'OK'): TapeSnap => ({ P, P_spot: P * 0.999, u_bps: u, move_bps: move, verdict });

describe('tape (I6)', () => {
  it('quiet-window filter: a synthetic MOVING reference yields zero flags, however dear the trade', () => {
    let flags = 0;
    for (let i = 0; i < 500; i++) {
      const P = 100 + i * 0.01;
      const before = snap(P, 5 + (i % 7));
      const after = snap(P * (1 + (before.u_bps! + 0.5 + (i % 30)) / 1e4)); // moved strictly more than u
      const j = judgeTapeTrade({ usd: 50 + i * 10, price_usd: P * (1 + (50 + i) / 1e4) }, before, after, 3);
      expect(j.quiet).toBe(false);
      expect(j.status).toBe('moving');
      if (j.beyond_usual) flags++;
    }
    expect(flags).toBe(0);
  });
  it('a quiet trade beyond L_tape = u + move + structural_tape is flagged with exact dollars', () => {
    const j = judgeTapeTrade({ usd: 1000, price_usd: 100 * 1.005 }, snap(100, 10, 2), snap(100.05), 3);
    expect(j.quiet).toBe(true);
    expect(j.L_tape).toBe(15);
    expect(j.dev_bps).toBeCloseTo(50, 9);
    expect(j.beyond_usual).toBe(true);
    // paid 1000, shares worth 1000/1.005 at P; at the line they would be worth 1000/1.005 × 1.0015
    const shares = 1000 / 100.5;
    expect(j.beyond_usd!).toBeCloseTo(1000 - shares * 100 * 1.0015, 9);
    expect(j.premium_usd!).toBeCloseTo(1000 - shares * 100, 9);
  });
  it('a quiet trade inside the line is not flagged; just under the line it is not flagged', () => {
    expect(judgeTapeTrade({ usd: 100, price_usd: 100.1 }, snap(100), snap(100), 3).status).toBe('inside');
    expect(judgeTapeTrade({ usd: 100, price_usd: 100.1499 }, snap(100, 10, 2), snap(100), 3).beyond_usual).toBe(false);
  });
  it('no bracketing snapshot, no reference, or no calibrated line → counted, never flagged', () => {
    expect(judgeTapeTrade({ usd: 100, price_usd: 120 }, snap(100), null, 3).status).toBe('no-bracket');
    expect(judgeTapeTrade({ usd: 100, price_usd: 120 }, { ...snap(100), P: null }, snap(100), 3).status).toBe('no-bracket');
    expect(judgeTapeTrade({ usd: 100, price_usd: 120 }, snap(100, 10, 2, 'NO_REFERENCE'), snap(100), 3).quiet).toBe(false);
    const u = judgeTapeTrade({ usd: 100, price_usd: 120 }, snap(100), snap(100), null);
    expect(u.status).toBe('unlined');
    expect(u.beyond_usual).toBe(false);
  });
  it('usdAbove is exact: paid minus the shares worth at the reference', () => {
    expect(usdAbove(5000, 100)).toBeCloseTo(5000 - 5000 / 1.01, 9);
    expect(usdAbove(5000, -20)).toBeLessThan(0);
  });
  it('quantiles interpolate and ignore non-finite values', () => {
    expect(quantiles([3, 1, 2, NaN], [0, 0.5, 1])).toEqual([1, 2, 3]);
    expect(quantiles([], [0.5])).toEqual([null]);
  });
  it('waitOutcome splits the premium change into the pool move and the reference move', () => {
    const w = waitOutcome({ t: 0, premium_bps: 50, eff: 101, P: 100 }, { t: 5, premium_bps: 10, eff: 100.5, P: 100.4 }, 5)!;
    expect(w.gain_bps).toBe(40);
    expect(w.pool_bps).toBeGreaterThan(0);
    expect(w.ref_bps).toBeGreaterThan(0);
    // log decomposition: ln(eff1/P1) − ln(eff0/P0) = −(pool + ref)
    expect(Math.log(100.5 / 100.4) - Math.log(101 / 100)).toBeCloseTo(-(w.pool_bps + w.ref_bps) / 1e4, 12);
    expect(waitOutcome({ t: 0, premium_bps: 1, eff: 1, P: 1 }, undefined, 5)).toBeNull();
  });
  it('page_full: only a FULL page whose oldest trade is newer than the previous newest is a hole', () => {
    const g = coverageGaps([
      { mint: 'A', fetched_at: '2026-12-12T01:00:00Z', n_rows: 300, oldest_ts: '2026-12-12T00:40:00Z', newest_ts: '2026-12-12T00:59:00Z' },
      { mint: 'A', fetched_at: '2026-12-12T01:05:00Z', n_rows: 300, oldest_ts: '2026-12-12T00:58:00Z', newest_ts: '2026-12-12T01:04:00Z' }, // overlaps: no hole
      { mint: 'A', fetched_at: '2026-12-12T01:10:00Z', n_rows: 300, oldest_ts: '2026-12-12T01:06:00Z', newest_ts: '2026-12-12T01:09:00Z' }, // hole 01:04 → 01:06
      { mint: 'A', fetched_at: '2026-12-12T01:15:00Z', n_rows: 120, oldest_ts: '2026-12-12T01:12:00Z', newest_ts: '2026-12-12T01:14:00Z' }, // not full: no hole
    ]);
    expect(g).toEqual([{ mint: 'A', from: '2026-12-12T01:04:00Z', to: '2026-12-12T01:06:00Z', poll_at: '2026-12-12T01:10:00Z' }]);
  });
});
