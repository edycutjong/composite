// Pure helpers behind /pitch and /judge: slide navigation, and the small view models the two pages draw from the
// app's own live API responses. No imports, no I/O — unit-tested in apps/web/test/deck.test.ts.

/** `?s=N` (1-based, as a person types it) → a 0-based slide index, clamped; anything unparseable is the cover. */
export function clampSlide(raw: string | null | undefined, total: number): number {
  if (total <= 0) return 0;
  const n = Number.parseInt(String(raw ?? '').replace(/^#?s/i, ''), 10);
  if (!Number.isFinite(n)) return 0;
  return Math.min(total - 1, Math.max(0, n - 1));
}

export type DeckMove = 'next' | 'prev' | 'first' | 'last';
/** Keyboard → deck move. Space and the arrows move one slide; Home/End jump. */
export function deckKey(key: string, shift = false): DeckMove | null {
  switch (key) {
    case 'ArrowRight': case 'ArrowDown': case 'PageDown': return 'next';
    case 'ArrowLeft': case 'ArrowUp': case 'PageUp': return 'prev';
    case ' ': case 'Spacebar': return shift ? 'prev' : 'next';
    case 'Home': return 'first';
    case 'End': return 'last';
    default: return null;
  }
}
export function moveTo(cur: number, move: DeckMove, total: number): number {
  const to = move === 'next' ? cur + 1 : move === 'prev' ? cur - 1 : move === 'first' ? 0 : total - 1;
  return Math.min(Math.max(0, total - 1), Math.max(0, to));
}

/** The stock the Tape opens on: the one with the most flagged buys in the report (ties → list order). */
export function mostFlagged(tape: Record<string, { flagged?: number } | undefined> | null | undefined, ids: string[]): string | null {
  if (!tape || !ids.length) return null;
  let best: string | null = null;
  let n = -1;
  for (const id of ids) { const f = tape[id]?.flagged ?? -1; if (f > n) { n = f; best = id; } }
  return n >= 0 ? best : null;
}

/** A snapshot's `counts` (status → constituents) folded into what the slide prints: eligible, Solana left out, the rest quarantined. */
export interface Tally { total: number; eligible: number; solana: number; quarantined: number; stale: number; parts: { key: string; n: number }[] }
export function statusTally(counts: Record<string, number> | null | undefined): Tally {
  const c = counts ?? {};
  const n = (k: string) => Number(c[k] ?? 0) || 0;
  const total = Object.values(c).reduce((s, v) => s + (Number(v) || 0), 0);
  const eligible = n('eligible');
  const solana = n('solana-venue') + n('solana-identity');
  const parts = Object.entries(c).filter(([k, v]) => !['eligible', 'solana-venue', 'solana-identity'].includes(k) && Number(v) > 0)
    .map(([key, v]) => ({ key, n: Number(v) })).sort((a, b) => b.n - a.n);
  return { total, eligible, solana, quarantined: total - eligible - solana, stale: n('stale-age') + n('flag-stale'), parts };
}

/** Constituent prices as bps from the fair price, split into the venues that vote and the Solana venues left out; clipped to ±range. */
export interface Dot { bps: number; w: number; clipped: -1 | 0 | 1 }
export function venueSpread(rows: { price: number; status: string; weight: number | null; class?: string }[] | null | undefined, P: number | null | undefined, range = 80) {
  const out = { eligible: [] as Dot[], solana: [] as Dot[] };
  if (!rows || !P || !(P > 0)) return out;
  for (const r of rows) {
    if (!(r.price > 0)) continue;
    const raw = (r.price / P - 1) * 1e4;
    const clipped: Dot['clipped'] = raw > range ? 1 : raw < -range ? -1 : 0;
    const d: Dot = { bps: Math.max(-range, Math.min(range, raw)), w: r.weight ?? 0, clipped };
    if (r.status === 'eligible') out.eligible.push(d);
    else if (r.status === 'solana-venue' || r.status === 'solana-identity') out.solana.push(d);
  }
  return out;
}

/** Signed gap between two prices in bps (ours vs theirs). */
export const bpsVs = (ours: number | null | undefined, theirs: number | null | undefined) =>
  ours != null && theirs != null && theirs > 0 ? (ours / theirs - 1) * 1e4 : null;

/** Does a live re-run say what the pinned fixture says? Same verdict, gap equal to the cent of a bps. */
export function sameCall(pinned: { verdict: string; gap_bps: number | null }, live: { verdict?: string; gap_bps?: number | null } | null | undefined): boolean {
  if (!live || live.verdict !== pinned.verdict) return false;
  if (pinned.gap_bps == null || live.gap_bps == null) return pinned.gap_bps == live.gap_bps;
  return Math.abs(pinned.gap_bps - live.gap_bps) < 0.005;
}

/** `/api/verify` checks → "n / m". */
export function checksTally(checks: { pass: boolean }[] | null | undefined) {
  const c = checks ?? [];
  return { pass: c.filter((x) => x.pass).length, total: c.length };
}

/** The NYSE regular session in UTC for the week ribbon (US standard time: 09:30–16:00 ET = 14:30–21:00 UTC), Mon = 0. */
export const SESSION_UTC = { from: 14.5, to: 21, days: [0, 1, 2, 3, 4] } as const;
/** Monday-based weekday + fractional UTC hour of an instant. */
export function weekPos(d: Date): { day: number; hour: number } {
  return { day: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours() + d.getUTCMinutes() / 60 };
}
export function inSession(d: Date): boolean {
  const { day, hour } = weekPos(d);
  return (SESSION_UTC.days as readonly number[]).includes(day) && hour >= SESSION_UTC.from && hour < SESSION_UTC.to;
}

/** Count-up formats shared by server and client (a function cannot cross the server/client boundary; a key can). */
export type NumFmt = 'int' | 'usd' | 'usd0' | 'dec1' | 'dec2';
export function fmtNum(x: number, f: NumFmt): string {
  const neg = x < 0 ? '−' : '';
  const a = Math.abs(x);
  switch (f) {
    case 'int': return `${neg}${Math.round(a).toLocaleString('en-US')}`;
    case 'usd': return `${neg}$${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case 'usd0': return `${neg}$${Math.round(a).toLocaleString('en-US')}`;
    case 'dec1': return `${neg}${a.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;
    case 'dec2': return `${neg}${a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
}
