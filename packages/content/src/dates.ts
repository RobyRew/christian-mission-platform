/**
 * How the sites write a day and an hour: the rule of `@platform/i18n/dates`, under the name they import it by,
 * and the calendar days of a season as text. The days were written here from `packages/home/src/facts.ts`
 * (docs/slices/P1-21.md), because the pictures of a season say them as the home page does.
 */
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

export { siteDateLocale };

/** The calendar day `YYYY-MM-DD` as its midnight in UTC, or null when it is not a day. */
export function dayOf(day: string | null): Date | null {
  if (day === null) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const date = Number(match[3]);
  // setUTCFullYear keeps a year below 100 as written, which Date.UTC would move into the 1900s.
  const at = new Date(0);
  at.setUTCFullYear(year, month, date);
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month || at.getUTCDate() !== date) {
    return null;
  }
  return at;
}

/**
 * A calendar day is formatted in UTC from its UTC midnight, so no zone moves it to another day; in the
 * site's date locale, the day before the month in every language (`siteDateLocale`).
 */
export function dayFormat(locale: Locale): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle: 'long', timeZone: 'UTC' });
}

/**
 * The calendar days from `startsOn` to `endsOn` as one range in `locale` (`formatRange`, which leaves out
 * the month and the year the two days share). Throws a RangeError when either is not a day `YYYY-MM-DD`.
 */
export function dayRange(startsOn: string, endsOn: string, locale: Locale): string {
  const start = dayOf(startsOn);
  const end = dayOf(endsOn);
  if (start === null || end === null) {
    throw new RangeError('A day range takes two calendar days as YYYY-MM-DD');
  }
  // The earlier day first, so a range written backwards still reads forwards.
  const [first, last] = start.getTime() <= end.getTime() ? [start, end] : [end, start];
  return dayFormat(locale).formatRange(first, last);
}

/** One calendar day in `locale`, or null when it is not a day `YYYY-MM-DD`. */
export function dayText(day: string | null, locale: Locale): string | null {
  const at = dayOf(day);
  return at === null ? null : dayFormat(locale).format(at);
}

/**
 * The days of a season as one text: from the start day to the end day, or the start day alone without an end
 * day; null without a start day.
 */
export function daysText(
  startsOn: string | null,
  endsOn: string | null,
  locale: Locale,
): string | null {
  if (startsOn === null || dayOf(startsOn) === null) return null;
  if (endsOn === null || dayOf(endsOn) === null) return dayText(startsOn, locale);
  return dayRange(startsOn, endsOn, locale);
}
