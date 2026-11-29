/**
 * The time left until a season starts (docs/slices/P1-01.md, decision 15, SEA-09). The server's day count
 * and the public script's countdown both read this rule.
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
