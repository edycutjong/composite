export const fx = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? '–' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const sg = (x: number | null | undefined, d = 1) => (x == null || !Number.isFinite(x) ? '–' : `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(d)}`);
export const usd = (x: number | null | undefined, d = 2) => (x == null || !Number.isFinite(x) ? '–' : `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const usd0 = (x: number) => `$${x.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
export const hhmmss = (iso: string) => iso.slice(11, 19);
export const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

const REASON: Record<string, string> = {
  'beyond-usual-line': 'this route is dearer than its usual cost over the fair price, beyond the reference’s own uncertainty and latest move',
  'snapshot-age': 'the stored fair price is older than 150 s — the collector has paused, so the live guard will not arm (use Replay)',
  'quote-age': 'the Jupiter quote is older than 30 s',
  'ref-age': 'the venues behind the fair price last traded more than 240 s ago',
  'reference-moving': 'the reference moved more than 50 bps in the last minute',
  'move-unknown': 'no previous minute to measure the reference’s move',
  'venues-disagree': 'the venues disagree by more than 50 bps — no single fair price',
  thin: 'too few independent venues', 'thin-n-eff': 'too few effective venues (n_eff < 4)', 'perp-cap': 'perp indices would carry more than a third of the price',
  'unstable-estimate': 'the fair price is unstable when one venue is dropped', 'uncalibrated-size': 'this size has no calibrated usual cost',
  'reference-verdict': 'the stored reference is not usable this minute', 'params-mismatch': 'snapshot and guard use different frozen params',
};
export function reasonText(r: string): string {
  if (r.startsWith('strict-tolerance')) return 'Strict policy: no premium beyond the fair price’s uncertainty and its latest move';
  if (r.startsWith('cap ')) return `above your cap of ${r.slice(4)} bps`;
  return REASON[r] ?? r;
}

/** The usual-cost term, always with its sign (P1e copy rule). */
export function usualText(bps: number | null, size: number): string {
  if (bps == null) return 'no calibrated usual cost at this size';
  const at = `at ${usd0(size)}`;
  if (bps < 0) return `Solana is usually ${Math.abs(bps).toFixed(2)} bps cheaper than the reference ${at}`;
  if (bps === 0) return `this route usually trades at the reference ${at}`;
  return `this route usually costs ${bps.toFixed(2)} bps over the reference ${at}`;
}
