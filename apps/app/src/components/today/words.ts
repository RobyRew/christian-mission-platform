/**
 * The words of the office's Today (docs/slices/P1-22.md, 3.3): days without their year, since the season's name says
 * which, how long something waits, and the names of the people one row is about.
 */
import { type Locale, plural, type Translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import type { Named } from '../../panel/queue/rows.ts';

import { countText } from '../applications/words.ts';
import { dayOf } from '../audit/words.ts';
import { shortDay } from '../portal/words.ts';

const DAY = 86_400_000;

const numberOf = (day: string): number => Date.parse(`${day}T00:00:00Z`) / DAY;

/** The days from `one` to `other`, both `YYYY-MM-DD`; below zero when `other` is before. */
export function daysBetween(one: string, other: string): number {
  return numberOf(other) - numberOf(one);
}

/** "31 May". */
export function dayText(locale: Locale, day: string): string {
  return shortDay(day, locale);
}

/** "2 – 13 August": the days of the mission, as the language writes a stretch of them. */
export function daysText(locale: Locale, first: string, last: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).formatRange(new Date(`${first}T00:00:00Z`), new Date(`${last}T00:00:00Z`));
}

/** "Thursday 17 June", as a title or a line of its own begins. */
export function weekdayText(locale: Locale, day: string): string {
  const text = new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
  return begun(locale, text);
}

/** The number of a day and the name of its month, for a date that is drawn large. */
export function largeDay(locale: Locale, day: string): { number: string; month: string } {
  const at = new Date(`${day}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat(siteDateLocale(locale), { ...options, timeZone: 'UTC' }).format(at);
  return { number: part({ day: 'numeric' }), month: part({ month: 'long' }) };
}

const begun = (locale: Locale, text: string): string =>
  text.charAt(0).toLocaleUpperCase(siteDateLocale(locale)) + text.slice(1);

/** How long something waits: "Today", "Yesterday", then in days. */
export function sinceText(t: Translate, locale: Locale, at: Date, now: Date = new Date()): string {
  const days = daysBetween(dayOf(at), dayOf(now));
  if (days > 1) return daysCount(t, locale, days);
  return begun(
    locale,
    new Intl.RelativeTimeFormat(siteDateLocale(locale), { numeric: 'auto' }).format(
      -Math.max(days, 0),
      'day',
    ),
  );
}

/** "9 days". */
export function daysCount(t: Translate, locale: Locale, days: number): string {
  return t(plural(locale, 'panel.today.days', days), { count: countText(locale, days) });
}

export function nameOf(person: Named): string {
  return `${person.givenName} ${person.familyName}`;
}

/** "Carmen, Ilinca, Mihai and 2 more": the first by their given names, the others counted. */
export function namesText(
  t: Translate,
  locale: Locale,
  people: readonly Named[],
  count: number,
): string {
  const names = people.map(({ givenName }) => givenName);
  const more = count - names.length;
  return more > 0
    ? t(plural(locale, 'history.names', more), {
        names: names.join(', '),
        count: countText(locale, more),
      })
    : new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(names);
}
