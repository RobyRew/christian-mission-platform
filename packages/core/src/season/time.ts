/**
 * The time left until a season starts (docs/slices/P1-01.md, decision 15, SEA-09), which the server's day
 * count and the public script's countdown both read, and the calendar day of an instant in a zone
 * (docs/slices/P1-S2.md, decision 8).
 */

export interface Remaining {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * The whole days, hours, minutes and seconds from `now` to `startsAt`, or null at or past the instant (or
 * when either date is invalid). Counted in elapsed milliseconds, so a day is 24 hours of real time and a
 * daylight-saving change between the two instants moves no count.
 */
export function remaining(startsAt: Date, now: Date): Remaining | null {
  const left = startsAt.getTime() - now.getTime();
  if (!Number.isFinite(left) || left <= 0) return null;
  const total = Math.floor(left / 1000);
  return {
    days: Math.floor(total / 86_400),
    hours: Math.floor((total % 86_400) / 3_600),
    minutes: Math.floor((total % 3_600) / 60),
    seconds: total % 60,
  };
}

/**
 * The calendar day `YYYY-MM-DD` that `at` falls on in `timeZone`, or null when `at` is not a valid date or
 * the zone is not one `Intl` knows. Two days written so compare as texts in the order of the calendar. The
 * zone of the process is not read.
 */
export function dayIn(at: Date, timeZone: string): string | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(at);
  } catch (error) {
    // `Intl` answers an unknown zone and an invalid date with a RangeError.
    if (error instanceof RangeError) return null;
    throw error;
  }
  const part = (type: 'year' | 'month' | 'day'): string =>
    parts.find((one) => one.type === type)?.value ?? '';
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}
