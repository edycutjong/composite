import 'server-only';
// What /pitch and /judge print comes from the same handlers the app's /api/* serves — called in-process, so the
// numbers on the two pages are exactly what /api/tape, /api/health, /api/snapshot and /api/integrations return at
// that moment (no second query path, no copied figures). Each loader returns null on failure; the pages then say so.
import { GET as healthGET } from '@/app/api/health/route';
import { GET as integrationsGET } from '@/app/api/integrations/route';
import { GET as snapshotGET } from '@/app/api/snapshot/[stock]/route';
import { GET as tapeGET } from '@/app/api/tape/route';
import { mostFlagged } from '@/lib/deck';
import { STOCKS } from '@/lib/stocks';

const BASE = 'http://composite.internal';
async function json<T = any>(call: () => Promise<Response>): Promise<T | null> {
  try { const r = await call(); return r.ok ? ((await r.json()) as T) : null; } catch { return null; }
}

export const loadHealth = () => json(() => healthGET());
export const loadIntegrations = (stock = 'nvidia') => json(() => integrationsGET(new Request(`${BASE}/api/integrations?stock=${stock}`)));
export const loadSnapshot = (stock: string) => json(() => snapshotGET(new Request(`${BASE}/api/snapshot/${stock}`), { params: Promise.resolve({ stock }) }));

/** The latest tape report + the lines around the latest flagged buy of the stock with the most flags (the /tape page's own opening rule). */
export async function loadTape(limit = 90) {
  const get = (stock: string) => json(() => tapeGET(new Request(`${BASE}/api/tape?stock=${stock}&limit=${Math.max(60, limit)}&view=flags`)));
  const first = await get('nvidia');
  const best = mostFlagged(first?.report?.body?.tape, STOCKS.map((s) => s.id));
  if (!first || !best || best === first.stock?.id) return first;
  return (await get(best)) ?? first;
}
