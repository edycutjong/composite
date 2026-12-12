// a2a arch r01: a tick with a failed page must not yield a FILL-armed snapshot built from a subset of venues.
import { describe, expect, it } from 'vitest';
import { partialPages, type RawRecord } from '../src/derive.js';
import { firstFilePerMinute } from '../src/window.js';

const rec = (kind: string, page: number, status: number | undefined, stock?: string): RawRecord => ({ kind, page, status, stock, fetched_at: '2026-12-12T05:13:00Z' });

describe('partialPages — failed pages mark the tick partial', () => {
  const full = [rec('tickers', 1, 200, 'nvidia'), rec('tickers', 2, 200, 'nvidia'), rec('derivatives', 1, 200), rec('derivatives', 2, 200)];
  it('every page 200 → complete', () => expect(partialPages(full, 'nvidia')).toBeNull());
  it('a failed derivatives page (perp venues missing) → partial for every stock', () => {
    const r = [...full.slice(0, 3), rec('derivatives', 2, 429)];
    expect(partialPages(r, 'nvidia')).toBe('partial-pages:derivatives');
    expect(partialPages(r, 'tesla')).toBe('partial-pages:derivatives');
  });
  it('a failed later ticker page → partial for that stock only', () => {
    const r = [rec('tickers', 1, 200, 'nvidia'), rec('tickers', 2, 0, 'nvidia'), rec('tickers', 1, 200, 'tesla'), rec('derivatives', 1, 200)];
    expect(partialPages(r, 'nvidia')).toBe('partial-pages:tickers');
    expect(partialPages(r, 'tesla')).toBeNull();
  });
  it('a credit-ceiling skip (no status) counts as failed', () => expect(partialPages([...full, rec('derivatives', 3, undefined)], 'nvidia')).toBe('partial-pages:derivatives'));
});

describe('firstFilePerMinute — a restart duplicate never feeds the next minute\'s move', () => {
  it('keeps the base file of each minute (the one the live deriver stored), in minute order', () => {
    const f = ['raw/2026-12-11/20/2026-12-11T2003Z-t3.json.gz', 'raw/2026-12-11/20/2026-12-11T2003Z.json.gz', 'raw/2026-12-11/20/2026-12-11T2004Z.json.gz', 'raw/2026-12-11/20/2026-12-11T2005Z-t9.json.gz'];
    expect(firstFilePerMinute(f)).toEqual(['raw/2026-12-11/20/2026-12-11T2003Z.json.gz', 'raw/2026-12-11/20/2026-12-11T2004Z.json.gz', 'raw/2026-12-11/20/2026-12-11T2005Z-t9.json.gz']);
  });
});
