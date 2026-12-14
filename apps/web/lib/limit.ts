export const LIMIT_DEFAULT = 160;
export const LIMIT_MIN = 10;
export const LIMIT_MAX = 400;
/** How many of a `view=flags` window sit after the latest flag: up to 40, never more than half, so both halves stay non-negative. */
export const flagSplit = (limit: number) => { const after = Math.min(40, Math.floor(limit / 2)); return { after, before: limit - after }; };

/** `?limit=` → an integer in [LIMIT_MIN, LIMIT_MAX]; absent/empty → the default; anything that is not a finite number → null (the route answers 400). */
export function parseLimit(raw: string | null): number | null {
  if (raw == null || raw.trim() === '') return LIMIT_DEFAULT;
  const x = Number(raw);
  if (!Number.isFinite(x)) return null;
  return Math.min(LIMIT_MAX, Math.max(LIMIT_MIN, Math.trunc(x)));
}
