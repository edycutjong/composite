// Regime buckets (architecture §Guard maths), UTC, NYSE in EST (Dec 2026: regular session 14:30–21:00 UTC).
//   regular       Mon–Fri 14:30–21:00   (NYSE open — the reference is not the product's job then)
//   after-hours   Mon–Fri 21:00 → next day 01:00   (US extended session still trading)
//   weekend-dark  Sat 01:00 → Mon 01:00            (no US session anywhere)
//   pre-open      Mon–Fri 01:00–14:30              (US overnight + pre-market sessions)
// Exchange holidays are not modelled (none fall in the 11–16 Dec 2026 window).
export type Regime = 'regular' | 'after-hours' | 'weekend-dark' | 'pre-open';

export function regimeOf(t: Date | string | number): Regime {
  const d = new Date(t);
  const dow = d.getUTCDay(); // 0 Sun … 6 Sat
  const min = d.getUTCHours() * 60 + d.getUTCMinutes();
  const weekday = dow >= 1 && dow <= 5;
  if (min < 60) {
    // 00:00–01:00 belongs to the previous day's evening: after-hours if that day was Mon–Fri, else weekend-dark.
    const prev = (dow + 6) % 7;
    return prev >= 1 && prev <= 5 ? 'after-hours' : 'weekend-dark';
  }
  if (!weekday) return 'weekend-dark';
  if (min < 14 * 60 + 30) return 'pre-open';
  if (min < 21 * 60) return 'regular';
  return 'after-hours';
}

/** The pre-registered calibration window: the first 4 h of weekend-dark (Sat 01:00–05:00 UTC), extendable once to 09:00. */
export const CALIBRATION = {
  from: '2026-12-12T01:00:00Z',
  to: '2026-12-12T05:00:00Z',
  extended_to: '2026-12-12T09:00:00Z',
  min_quiet_quote_minutes: 60,
} as const;
