/**
 * Age on a day, in calendar days (docs/slices/P1-12.md, decision 11), as `application_derive` computes the
 * flag `minor` in `0021_application.sql`: full years, a birthday of 29 February turning on 1 March in a
 * common year. Days are the text `YYYY-MM-DD`; no `Date` is made, so no time zone moves a day.
 */
import { isCalendarDate } from '@platform/forms/definition';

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
