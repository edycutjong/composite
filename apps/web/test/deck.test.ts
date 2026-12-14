import { describe, expect, it } from 'vitest';
import { bpsVs, checksTally, clampSlide, deckKey, fmtNum, inSession, mostFlagged, moveTo, sameCall, statusTally, venueSpread, weekPos } from '../lib/deck';

describe('deck navigation', () => {
  it('reads ?s=N as a 1-based slide and clamps it', () => {
    expect(clampSlide('3', 12)).toBe(2);
    expect(clampSlide('#s5', 12)).toBe(4);
    expect(clampSlide('99', 12)).toBe(11);
    expect(clampSlide('0', 12)).toBe(0);
    expect(clampSlide('-4', 12)).toBe(0);
    expect(clampSlide('abc', 12)).toBe(0);
    expect(clampSlide(null, 12)).toBe(0);
    expect(clampSlide('2', 0)).toBe(0);
  });
  it('maps keys to moves and never leaves the deck', () => {
    expect(deckKey('ArrowRight')).toBe('next');
    expect(deckKey(' ')).toBe('next');
    expect(deckKey(' ', true)).toBe('prev');
    expect(deckKey('PageUp')).toBe('prev');
    expect(deckKey('End')).toBe('last');
    expect(deckKey('a')).toBeNull();
    expect(moveTo(0, 'prev', 12)).toBe(0);
    expect(moveTo(11, 'next', 12)).toBe(11);
    expect(moveTo(4, 'next', 12)).toBe(5);
    expect(moveTo(4, 'first', 12)).toBe(0);
    expect(moveTo(4, 'last', 12)).toBe(11);
  });
});

describe('view models from the live API', () => {
  it('opens the tape on the stock with the most flagged buys, ties in list order', () => {
    const ids = ['nvidia', 'tesla', 'microstrategy', 'alphabet-class-a'];
    expect(mostFlagged({ nvidia: { flagged: 27 }, tesla: { flagged: 18 }, microstrategy: { flagged: 7 }, 'alphabet-class-a': { flagged: 128 } }, ids)).toBe('alphabet-class-a');
    expect(mostFlagged({ nvidia: { flagged: 5 }, tesla: { flagged: 5 } }, ids)).toBe('nvidia');
    expect(mostFlagged(null, ids)).toBeNull();
    expect(mostFlagged({}, ids)).toBeNull();
  });
  it('folds snapshot counts into eligible / Solana left out / quarantined that add up to the total', () => {
    const t = statusTally({ eligible: 86, 'solana-venue': 46, 'solana-identity': 0, 'stale-age': 44, 'flag-stale': 31, 'low-volume': 15, unclassified: 10, 'flag-anomaly': 8, 'wide-spread': 1, outlier: 0 });
    expect(t.total).toBe(241);
    expect(t.eligible).toBe(86);
    expect(t.solana).toBe(46);
    expect(t.quarantined).toBe(109);
    expect(t.stale).toBe(75);
    expect(t.eligible + t.solana + t.quarantined).toBe(t.total);
    expect(t.parts[0]).toEqual({ key: 'stale-age', n: 44 });
    expect(t.parts.some((p) => p.key === 'outlier')).toBe(false);
    expect(statusTally(undefined).total).toBe(0);
  });
  it('places constituents in bps from the fair price, splits voters from Solana venues, clips the tails', () => {
    const s = venueSpread([
      { price: 101, status: 'eligible', weight: 0.2 },
      { price: 99.5, status: 'eligible', weight: null },
      { price: 103, status: 'solana-venue', weight: null },
      { price: 50, status: 'stale-age', weight: null },
      { price: 0, status: 'eligible', weight: 1 },
    ], 100, 80);
    expect(s.eligible.map((d) => Math.round(d.bps))).toEqual([80, -50]);
    expect(s.eligible[0]!.clipped).toBe(1);
    expect(s.eligible[1]!.w).toBe(0);
    expect(s.solana).toHaveLength(1);
    expect(s.solana[0]!.bps).toBe(80);
    expect(venueSpread([], 0).eligible).toHaveLength(0);
    expect(bpsVs(128.02, 127.92)).toBeCloseTo(7.82, 2);
    expect(bpsVs(null, 1)).toBeNull();
  });
  it('calls a live re-run the same only when the verdict and the gap match', () => {
    const pinned = { verdict: 'REFUSE:USUAL', gap_bps: 11.19 };
    expect(sameCall(pinned, { verdict: 'REFUSE:USUAL', gap_bps: 11.19 })).toBe(true);
    expect(sameCall(pinned, { verdict: 'REFUSE:USUAL', gap_bps: 11.2 })).toBe(false);
    expect(sameCall(pinned, { verdict: 'FILL', gap_bps: 11.19 })).toBe(false);
    expect(sameCall(pinned, null)).toBe(false);
    expect(checksTally([{ pass: true }, { pass: false }, { pass: true }])).toEqual({ pass: 2, total: 3 });
  });
  it('knows the NYSE regular session in UTC (US standard time) for the week ribbon', () => {
    expect(weekPos(new Date('2026-12-14T04:30:00Z'))).toEqual({ day: 0, hour: 4.5 }); // Monday
    expect(weekPos(new Date('2026-12-13T12:00:00Z')).day).toBe(6); // Sunday
    expect(inSession(new Date('2026-12-14T14:30:00Z'))).toBe(true);
    expect(inSession(new Date('2026-12-14T21:00:00Z'))).toBe(false);
    expect(inSession(new Date('2026-12-12T15:00:00Z'))).toBe(false); // Saturday
  });
  it('formats count-up figures the way the app prints them', () => {
    expect(fmtNum(3630, 'int')).toBe('3,630');
    expect(fmtNum(192.25, 'usd')).toBe('$192.25');
    expect(fmtNum(-2.4, 'dec2')).toBe('−2.40');
    expect(fmtNum(250802.54, 'usd0')).toBe('$250,803');
  });
});
