/**
 * Age on a day, in calendar days (docs/slices/P1-12.md, decision 11), as `application_derive` computes the
 * flag `minor` in `0021_application.sql`: full years, a birthday of 29 February turning on 1 March in a
 * common year. Days are the text `YYYY-MM-DD`; no `Date` is made, so no time zone moves a day.
 */
import type { Queryable } from '@platform/db/context';
import { isCalendarDate } from '@platform/forms/definition';

import type { FieldError } from './core.ts';

/** The age of majority (APL-08). */
export const ADULT_AGE = 18;

function parts(day: string): [number, number, number] {
  if (!isCalendarDate(day)) throw new RangeError('A day is written YYYY-MM-DD');
  return [Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10))];
}

/**
 * The full years from `birthDate` to `day`. The birthday of the year is reached when the month and day of
 * `day` are on or after those of the birth; a birth on 29 February is therefore reached on 1 March of a
 * common year (02-29 compares after 02-28). A `day` before the birth gives a negative count. Throws a
 * `RangeError`, naming no value, when either text is not a calendar day.
 */
export function ageAt(birthDate: string, day: string): number {
  const [bornYear, bornMonth, bornDay] = parts(birthDate);
  const [year, month, date] = parts(day);
  let age = year - bornYear;
  if (month < bornMonth || (month === bornMonth && date < bornDay)) age -= 1;
  return age;
}

/** True when the person born on `birthDate` is not yet 18 on `startsOn`, the season's first day. */
export function isMinor(birthDate: string, startsOn: string): boolean {
  return ageAt(birthDate, startsOn) < ADULT_AGE;
}

/** The fault of a birth date the season does not take, under the code whose sentence names the stated age. */
const TOO_YOUNG: FieldError = { field: 'birthDate', code: 'too_young' };

/** The constraint of the trigger that asks again when an application is written (`0088_season_promises.sql`). */
const LOWEST_AGE = 'application_lowest_age';

/**
 * The fault of `birthDate` when the season does not take someone of that age on its first day
 * (docs/slices/P1-22.md, P-297), or `undefined`. The one place that asks: the form, a stale form, a post by hand
 * and a save of what was sent all come here, before anything of the post is kept. The database answers yes or no
 * (`season_takes_age`), so the lowest age is never read outside it. A text that is no day is another check's.
 */
export async function ageFault(
  client: Queryable,
  a: { season: string; birthDate: unknown },
): Promise<FieldError | undefined> {
  if (typeof a.birthDate !== 'string' || !isCalendarDate(a.birthDate)) return undefined;
  const { rows } = (await client.query(`select season_takes_age($1, $2::date) as taken`, [
    a.season,
    a.birthDate,
  ])) as { rows: { taken: boolean }[] };
  return rows[0]?.taken === false ? TOO_YOUNG : undefined;
}

/** The same fault for the refusal of the database's own check, or `undefined` for any other error. */
export function ageRefusal(error: unknown): FieldError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  return (error as { constraint?: unknown }).constraint === LOWEST_AGE ? TOO_YOUNG : undefined;
}
