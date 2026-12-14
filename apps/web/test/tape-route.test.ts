import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
vi.mock('@/lib/server/core', () => ({ pool: () => ({ query }) }));
vi.mock('@/lib/stocks', () => ({ stockById: (id: string) => (id === 'nvidia' ? { id: 'nvidia' } : null) }));
import { GET } from '../app/api/tape/route';
import { flagSplit, parseLimit } from '../lib/limit';

const call = (qs: string) => GET(new Request(`http://x/api/tape${qs}`));
/** every `limit` parameter that reached SQL */
const sqlLimits = () => (query.mock.calls as [string, unknown[]][]).flatMap(([sql, args]) => (/limit \$\d/.test(sql) ? [args[Number(/limit \$(\d)/.exec(sql)![1]) - 1]] : []));

beforeEach(() => {
  query.mockReset();
  query.mockImplementation(async (sql: string) => ({ rows: /max\(ts\)/.test(sql) ? [{ t: new Date('2026-12-12T05:00:00Z') }] : [] }));
});

describe('parseLimit', () => {
  it('defaults when absent, clamps numbers, rejects non-numbers', () => {
    expect(parseLimit(null)).toBe(160);
    expect(parseLimit('')).toBe(160);
    expect(parseLimit('1')).toBe(10);
    expect(parseLimit('59')).toBe(59);
    expect(parseLimit('60.9')).toBe(60);
    expect(parseLimit('999999999')).toBe(400);
    expect(parseLimit('-5')).toBe(10);
    expect(parseLimit('abc')).toBeNull();
    expect(parseLimit('Infinity')).toBeNull();
  });
  it('splits a flags window into two non-negative halves that sum to the limit', () => {
    for (const n of [10, 11, 39, 40, 59, 60, 160, 400]) {
      const { after, before } = flagSplit(n);
      expect(after).toBeGreaterThanOrEqual(0);
      expect(before).toBeGreaterThanOrEqual(0);
      expect(after + before).toBe(n);
    }
  });
});

describe('GET /api/tape?view=flags&limit=', () => {
  it.each(['1', '59', '60', '99999999999'])('limit=%s answers 200 and never sends SQL a negative LIMIT', async (v) => {
    const r = await call(`?view=flags&limit=${v}`);
    expect(r.status).toBe(200);
    const ls = sqlLimits();
    expect(ls.length).toBeGreaterThan(0);
    for (const l of ls) expect(Number(l)).toBeGreaterThanOrEqual(0);
    const window = ls.slice(0, 2).reduce((a: number, b) => a + Number(b), 0);
    expect(window).toBe(Math.min(400, Math.max(10, Number(v))));
  });
  it('non-numeric limit answers 400 with a JSON error and touches no SQL', async () => {
    const r = await call('?view=flags&limit=abc');
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: 'limit must be a number' });
    expect(query).not.toHaveBeenCalled();
  });
  it('newest view clamps too', async () => {
    expect((await call('?limit=1')).status).toBe(200);
    expect(sqlLimits()[0]).toBe(10);
  });
});
