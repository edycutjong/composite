/** Weighted median: the smallest value whose cumulative weight reaches half the total. */
export function weightedMedian(items: { v: number; w: number }[]): number | null {
  const xs = items.filter((x) => Number.isFinite(x.v) && x.w > 0).sort((a, b) => a.v - b.v);
  if (xs.length === 0) return null;
  const total = xs.reduce((s, x) => s + x.w, 0);
  let cum = 0;
  for (const x of xs) {
    cum += x.w;
    if (cum >= total / 2 - 1e-12) return x.v;
  }
  return xs[xs.length - 1]!.v;
}

export function median(vs: number[]): number | null {
  const xs = vs.filter(Number.isFinite).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const m = xs.length >> 1;
  return xs.length % 2 ? xs[m]! : (xs[m - 1]! + xs[m]!) / 2;
}

export function quantile(vs: number[], q: number): number | null {
  const xs = vs.filter(Number.isFinite).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const i = Math.min(xs.length - 1, Math.max(0, Math.ceil(q * xs.length) - 1));
  return xs[i]!;
}

/**
 * Cap weights by iterative renormalisation. `caps[i]` is the maximum normalised share of item i;
 * `groups` optionally caps the total of a group (e.g. the perp class ≤ 33 %).
 * Excess is redistributed proportionally over items still below their cap.
 */
export function capWeights(raw: number[], itemCap: number, groupOf?: (i: number) => string | null, groupCaps?: Record<string, number>): number[] {
  const n = raw.length;
  let w = raw.map((x) => Math.max(0, x));
  const sum0 = w.reduce((a, b) => a + b, 0);
  if (sum0 <= 0) return w.map(() => 0);
  w = w.map((x) => x / sum0);
  for (let iter = 0; iter < 200; iter++) {
    let changed = false;
    // group caps
    if (groupOf && groupCaps) {
      for (const [g, cap] of Object.entries(groupCaps)) {
        const idx = [...Array(n).keys()].filter((i) => groupOf(i) === g);
        const gs = idx.reduce((s, i) => s + w[i]!, 0);
        const others = 1 - gs;
        if (gs > cap + 1e-12 && others > 1e-12) {
          const f = cap / gs, g2 = (1 - cap) / others;
          for (let i = 0; i < n; i++) w[i] = idx.includes(i) ? w[i]! * f : w[i]! * g2;
          changed = true;
        }
      }
    }
    // item caps
    const over = w.map((x) => x > itemCap + 1e-12);
    if (over.some(Boolean)) {
      const excess = w.reduce((s, x, i) => s + (over[i] ? x - itemCap : 0), 0);
      const freeSum = w.reduce((s, x, i) => s + (over[i] ? 0 : x), 0);
      if (freeSum <= 1e-12) break; // infeasible: every item at cap
      w = w.map((x, i) => (over[i] ? itemCap : x + (excess * x) / freeSum));
      changed = true;
    }
    if (!changed) break;
  }
  return w;
}
