/**
 * How the lists of Messages say when something came (docs/slices/P1-23.md, the picture 31-messages), the inbox and "For
 * me" alike, at the end of a row.
 */
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { dayOf, hourText } from '../audit/words.ts';
import { shortDay } from '../portal/words.ts';

const DAY = 86_400_000;

/** The hour of today, "Yesterday", a weekday of the days before, then the day, with the year of another one. */
export function rowTime(locale: Locale, at: Date, now: Date = new Date()): string {
  const day = dayOf(at);
  const passed = Math.round((Date.parse(dayOf(now)) - Date.parse(day)) / DAY);
  if (passed <= 0) return hourText(locale, at);
  const zone = siteDateLocale(locale);
  const words =
    passed === 1
      ? new Intl.RelativeTimeFormat(zone, { numeric: 'auto' }).format(-1, 'day')
      : passed < 7
        ? new Intl.DateTimeFormat(zone, { weekday: 'long', timeZone: 'UTC' }).format(new Date(day))
        : shortDay(day, locale);
  const year = day.slice(0, 4);
  return year === dayOf(now).slice(0, 4) || passed < 7
    ? `${words.charAt(0).toLocaleUpperCase(zone)}${words.slice(1)}`
    : `${words} ${year}`;
}
