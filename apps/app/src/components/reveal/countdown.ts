/**
 * The time until the teams of a season open, as one number and its word (docs/slices/P1-24.md, section 3): days, then
 * hours, then minutes. The page of the server writes it and ./clock.ts keeps it moving with the same rule, so that the
 * number does not jump when the script begins. It is a picture of the time: the server alone says when it has come.
 */

export type Unit = 'day' | 'hour' | 'minute';

export interface Left {
  count: number;
  unit: Unit;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whole days from two of them on, whole hours from two of them on, then the minute that runs counted in. */
export function leftOf(milliseconds: number): Left | undefined {
  if (!(milliseconds > 0)) return undefined;
  if (milliseconds >= 2 * DAY) return { count: Math.floor(milliseconds / DAY), unit: 'day' };
  if (milliseconds >= 2 * HOUR) return { count: Math.floor(milliseconds / HOUR), unit: 'hour' };
  return { count: Math.ceil(milliseconds / MINUTE), unit: 'minute' };
}

/** How long the number stays as it is, so that a script looks again when it changes, at least once a minute. */
export function staysFor(milliseconds: number): number {
  const left = leftOf(milliseconds);
  if (left === undefined) return 0;
  const until =
    left.unit === 'minute'
      ? milliseconds - (left.count - 1) * MINUTE
      : Math.min(milliseconds - left.count * (left.unit === 'day' ? DAY : HOUR) + 1, milliseconds);
  return Math.min(MINUTE, Math.max(1, until));
}

/** Over how long the phones of a season ask again once the hour has come, and how often after that. */
export const SPREAD_MS = 20_000;
const AGAIN_MS = 60_000;
/** A page that was left open asks no more often than this in one hour, and then waits for its person. */
export const ASKS = 10;

/**
 * How long the ask number `asked`, counted from nought, waits after the one before it. `chance` is from 0 to 1 and
 * differs from phone to phone: hundreds of them have the same hour and do not ask at the same moment.
 */
export function askAfter(asked: number, chance: number): number | undefined {
  if (asked >= ASKS) return undefined;
  return Math.round((asked === 0 ? 1000 : AGAIN_MS) + chance * SPREAD_MS);
}
