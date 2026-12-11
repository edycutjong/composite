import { createHash } from 'node:crypto';

/** Fixed-decimal string for hashing (architecture step 6: prices 6 dp, bps 2 dp, sizes 2 dp). null/non-finite → null. */
export const fx = (x: number | null | undefined, dp: number): string | null => (x == null || !Number.isFinite(x) ? null : x.toFixed(dp));

/** Byte-order (code-point) comparison — never locale-dependent, so the hash is identical on every machine. */
export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
