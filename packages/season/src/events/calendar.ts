/**
 * The views of a calendar as data (docs/slices/P2-07.md, choices 3 and 9): the days an event falls on in its
 * own zone, a month as weeks from Monday, the month an address names, and an event's day and hours in words
 * with its zone named. Pure: no database and no clock but the one a caller passes; the public site and the
 * portal draw from the same functions.
 */
import { dayIn } from '@platform/core/season/time';
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import type { EventKind, Words } from './input.ts';

/** An event as a calendar draws it. */
export interface CalendarEvent {
  id: string;
  kind: EventKind;
  title: Words;
  description: Words | null;
  place: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string;
  cancelled: boolean;
  /** The season's name, for an event of one. */
  seasonName: Words | null;
  /** The region's name, for an event of one. */
  regionName: Words | null;
}

/** A month as an address writes it: `YYYY-MM`. */
export interface Month {
  year: number;
  /** 1 to 12. */
  month: number;
}

const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;

/** The month a text names (`2027-07`), years 1900 to 9999; `undefined` for anything else. */
export function readMonth(value: string | null | undefined): Month | undefined {
  const match = MONTH.exec(value ?? '');
  if (match === null) return undefined;
  const year = Number(match[1]);
  return year < 1900 ? undefined : { year, month: Number(match[2]) };
}

/** `YYYY-MM`. */
export function monthText(month: Month): string {
  return `${String(month.year).padStart(4, '0')}-${String(month.month).padStart(2, '0')}`;
}

/** The month a day `YYYY-MM-DD` is in. */
export function monthOfDay(day: string): Month {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
}

/** The month before or after `month` by `step` months. */
export function shiftMonth(month: Month, step: number): Month {
  const index = month.year * 12 + (month.month - 1) + step;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The day `YYYY-MM-DD` of a moment counted in UTC, as the grid counts its days. */
function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

/**
 * The span of instants a reader asks for a month: a day before its first day and a day after its last, in
 * UTC, so that an event of any zone that falls on one of its days is in it. The grid then keeps the days.
 */
export function monthSpan(month: Month): { from: Date; to: Date } {
  const first = Date.UTC(month.year, month.month - 1, 1);
  const next = Date.UTC(month.year, month.month, 1);
  return { from: new Date(first - DAY_MS), to: new Date(next + DAY_MS) };
}

/** The most days an event is drawn on; a longer one is drawn on its first days. */
const MOST_DAYS = 62;

/**
 * The days `YYYY-MM-DD` an event falls on in its own zone: from the day of its start to the day of its end;
 * an all-day event ends at the midnight after its last day, which is not one of its days.
 */
export function eventDays(
  event: Pick<CalendarEvent, 'startsAt' | 'endsAt' | 'allDay' | 'timeZone'>,
): string[] {
  const first = dayIn(event.startsAt, event.timeZone);
  const lastAt =
    event.allDay && event.endsAt.getTime() > event.startsAt.getTime()
      ? new Date(event.endsAt.getTime() - 1)
      : event.endsAt;
  const last = dayIn(lastAt, event.timeZone) ?? first;
  if (first === null || last === null) return [];
  const days: string[] = [];
  let at = Date.parse(`${first}T00:00:00.000Z`);
  const end = Date.parse(`${last}T00:00:00.000Z`);
  while (at <= end && days.length < MOST_DAYS) {
    days.push(utcDay(at));
    at += DAY_MS;
  }
  return days;
}

/** One day of a month's grid. */
export interface GridDay<T> {
  day: string;
  /** Whether the day is of the month drawn, not of the weeks around it. */
  inMonth: boolean;
  today: boolean;
  items: T[];
}

/**
 * The weeks of `month`, Monday first, each of seven days, the days of the months around it filling the first
 * and the last week; each day holds the items `dayOf` puts on it, in the order given. With `least` the weeks after the
 * month are drawn until there are as many, so that one month is as high as another.
 */
export function monthGrid<T>(
  month: Month,
  items: readonly T[],
  daysOf: (item: T) => readonly string[],
  today: string | null,
  least = 0,
): GridDay<T>[][] {
  const first = Date.UTC(month.year, month.month - 1, 1);
  const next = Date.UTC(month.year, month.month, 1);
  // getUTCDay counts Sunday as 0; a week here starts on Monday.
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const days = lead + (next - first) / DAY_MS;
  const drawn = Math.max(least, Math.ceil(days / 7)) * 7;
  const byDay = new Map<string, T[]>();
  for (const item of items) {
    for (const day of daysOf(item)) {
      const list = byDay.get(day) ?? [];
      list.push(item);
      byDay.set(day, list);
    }
  }
  const weeks: GridDay<T>[][] = [];
  let week: GridDay<T>[] = [];
  for (let at = first - lead * DAY_MS; at < first + (drawn - lead) * DAY_MS; at += DAY_MS) {
    const day = utcDay(at);
    week.push({
      day,
      inMonth: at >= first && at < next,
      today: day === today,
      items: byDay.get(day) ?? [],
    });
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  return weeks;
}

/**
 * The names of the weekdays in `locale`, Monday first: short for the grid's head, one letter for a head with
 * no room, long for its labels.
 */
export function weekdayNames(locale: Locale): { short: string; narrow: string; long: string }[] {
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, index) => {
    const at = new Date(Date.UTC(2024, 0, 1 + index));
    return {
      short: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(at),
      narrow: new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }).format(at),
      long: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(at),
    };
  });
}

/**
 * A month's name and year in `locale`: "July 2027". This function and those below write a date as
 * `siteDateLocale` of `@platform/i18n/dates` has it, English with the day first.
 */
export function monthTitle(month: Month, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(month.year, month.month - 1, 1)));
}

/** A day `YYYY-MM-DD` in `locale`, with its weekday: "Saturday 10 July 2027". */
export function dayTitle(day: string, locale: Locale): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'full',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00.000Z`));
}

/** A day as a date block draws it: its number large, with the short weekday and the short month. */
export interface DateBlock {
  /** "10". */
  number: string;
  /** "Sat". */
  weekday: string;
  /** "Jul". */
  month: string;
}

/** The date block of a day `YYYY-MM-DD` in `locale`. */
export function dateBlock(day: string, locale: Locale): DateBlock {
  const at = new Date(`${day}T00:00:00.000Z`);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    new Intl.DateTimeFormat(siteDateLocale(locale), { ...options, timeZone: 'UTC' }).format(at);
  return {
    number: String(Number(day.slice(8, 10))),
    weekday: part({ weekday: 'short' }),
    month: part({ month: 'short' }),
  };
}

/** When an event is, in words of `locale`, in its own zone. */
export interface EventWhen {
  /** The first day, `YYYY-MM-DD`, for a `<time>`. */
  day: string;
  /** "Saturday 10 July 2027", or "10 – 12 July 2027" for more than one day. */
  date: string;
  /** "18:00 – 20:00", or "18:00" for a moment; nothing for an all-day event. */
  time: string | null;
  /** The zone's offset at the start ("GMT+3"); nothing for an all-day event. */
  zone: string | null;
}

/** The offset of `timeZone` at `at` as `Intl` names it in `locale` (`GMT+3`). */
function zoneName(at: Date, timeZone: string, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(at);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
}

/** The day and the hours of `event` in its zone, written in `locale` (choice 3). */
export function eventWhen(
  event: Pick<CalendarEvent, 'startsAt' | 'endsAt' | 'allDay' | 'timeZone'>,
  locale: Locale,
): EventWhen {
  const days = eventDays(event);
  const first = days[0] ?? event.startsAt.toISOString().slice(0, 10);
  const last = days[days.length - 1] ?? first;
  const date =
    first === last
      ? dayTitle(first, locale)
      : new Intl.DateTimeFormat(siteDateLocale(locale), {
          dateStyle: 'long',
          timeZone: 'UTC',
        }).formatRange(new Date(`${first}T00:00:00.000Z`), new Date(`${last}T00:00:00.000Z`));
  if (event.allDay) return { day: first, date, time: null, zone: null };
  const clock = new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: event.timeZone,
  });
  const start = clock.format(event.startsAt);
  const time =
    event.endsAt.getTime() === event.startsAt.getTime()
      ? start
      : `${start} – ${clock.format(event.endsAt)}`;
  return { day: first, date, time, zone: zoneName(event.startsAt, event.timeZone, locale) };
}

/** Whether an event has ended at `now`: its end is before `now`. */
export function isPast(event: Pick<CalendarEvent, 'endsAt'>, now: Date): boolean {
  return event.endsAt.getTime() < now.getTime();
}

/** A text of `words` in `locale`, else English. */
export function wordsIn(words: Words, locale: Locale): string {
  return words[locale] ?? words.en;
}

/** `en` when the English text stands in for the locale's (the element's `lang`), else nothing. */
export function wordsLang(words: Words, locale: Locale): 'en' | undefined {
  return locale !== 'en' && words[locale] === undefined ? 'en' : undefined;
}
