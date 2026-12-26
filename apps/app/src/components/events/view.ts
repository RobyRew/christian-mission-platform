/**
 * The portal's calendar as its list draws it (docs/slices/P2-07.md, choice 9; docs/plan/05-design.md §7): the events
 * and the days of the seasons as rows under the name of their month, each with its day as a block, its hours and place on
 * one line (the days it spans and the hour it begins, for one of several days), and what opening it offers (a map, the
 * call to join). A cancelled event follows the next one that stands. Pure: the page passes the clock.
 */
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, type Translate, translator } from '@platform/i18n';
import { monthOfDay, monthText, monthTitle } from '@platform/season/events/calendar';
import { isSeasonDate, type SeasonDate } from '@platform/season/events/dates';
import type { OwnEvent } from '@platform/season/events/portal';
import { viewEvent, type ViewEvent } from '@platform/season/events/view';

import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

/** An entry of the calendar: an event the person may see, or a day of their season. */
export type OwnEntry = OwnEvent | SeasonDate;

/** One entry of the list. */
export interface EventRow {
  event: ViewEvent;
  /** The day it starts on: "Sat" over "16". */
  weekday: string;
  number: string;
  /** Its day in short, for a line of its own: "Sat, 19 Dec". */
  short: string;
  /** Its day, or its days, in full, with the hours of the first and the last when it has hours. */
  date: string;
  /**
   * "10:00–13:00", or the words for a whole day; "26–28 Feb, 18:00" for one of several days, whose first hour and
   * last hour are of two days and are not joined, and "2–13 Aug" for whole ones. The zone's offset when it is not the
   * organisation's.
   */
  time: string;
  place: string | undefined;
  /** Where a map finds the place; nothing for one on line. */
  map: string | undefined;
  /** The call of an event on line: the first address its place or its description gives. */
  join: string | undefined;
  /** "Today" or "Tomorrow". */
  soon: string | undefined;
  /**
   * What closes an open row: the kind of an event, who it is for, and its season on a calendar of more than one; the
   * season of one of its own days, which says all of that by its name.
   */
  facts: string[];
}

/** The events of a month, under its name. */
export interface MonthOfEvents {
  month: string;
  title: string;
  rows: EventRow[];
}

/** The words of a place that is no address, in the three languages. */
const ON_LINE =
  /\b(?:on-?line|en l[ií]nea|zoom|google meet|microsoft teams|youtube|whatsapp)\b|https?:\/\//iu;

const ADDRESS = /https:\/\/[^\s<>"')\]]+/u;

/** Where a map looks for `place`, or nothing for a meeting on line. */
export function mapOf(place: string | null): string | undefined {
  if (place === null || ON_LINE.test(place)) return undefined;
  const query = new URLSearchParams({ api: '1', query: place });
  return `https://www.google.com/maps/search/?${query.toString()}`;
}

/** The first `https:` address of the texts given, without the full stop a sentence ends with. */
export function joinOf(...texts: readonly (string | null)[]): string | undefined {
  for (const text of texts) {
    const found = text === null ? null : ADDRESS.exec(text);
    if (found !== null) return found[0].replace(/[.,;:!?]+$/u, '');
  }
  return undefined;
}

/** The hour an event begins and the one it ends, in its own zone, on a clock of 24 hours. */
function hoursOf(event: OwnEntry, locale: Locale): { start: string; end: string } {
  const clock = new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: event.timeZone,
  });
  return { start: clock.format(event.startsAt), end: clock.format(event.endsAt) };
}

function dayPart(day: string, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00.000Z`),
  );
}

const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' } as const;
const LONG_DATE = { ...LONG_DAY, year: 'numeric' } as const;

/** Two days as one short range: "26–28 Feb". */
function rangeOf(first: string, last: string, locale: Locale): string {
  const range = new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).formatRange(new Date(`${first}T00:00:00.000Z`), new Date(`${last}T00:00:00.000Z`));
  // Two numbers of one month stand together, as two hours of one day do.
  return range.replace(/(\d)\s*–\s*(\d)/u, '$1–$2');
}

/** The day `YYYY-MM-DD` after `day`. */
function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
}

function factsOf(event: OwnEntry, view: ViewEvent, seasons: number): string[] {
  const facts = isSeasonDate(event)
    ? // The season itself has its name for a title.
      [event.date === 'mission' ? undefined : view.season]
    : [view.kind, view.audience, seasons > 1 ? view.season : undefined];
  return facts.filter((fact) => fact !== undefined && fact !== null);
}

function rowOf(
  event: OwnEntry,
  options: { locale: Locale; t: Translate; today: string; seasons: number },
): EventRow {
  const { locale, t, today, seasons } = options;
  const view = viewEvent(event, locale, t);
  const { day } = view.when;
  const last = view.days.length > 1 ? view.days.at(-1) : undefined;
  const { start, end } = hoursOf(event, locale);
  const hours = event.allDay
    ? t('events.allDay')
    : last !== undefined || start === end
      ? start
      : `${start}–${end}`;
  const zoned =
    event.allDay || event.timeZone === DEFAULT_TIME_ZONE || view.when.zone === null
      ? hours
      : t('events.time', { time: hours, zone: view.when.zone });
  const link = joinOf(view.place, view.description);
  const online = view.place === null || ON_LINE.test(view.place);
  return {
    event: view,
    weekday: dayPart(day, locale, { weekday: 'short' }),
    number: String(Number(day.slice(8, 10))),
    short:
      last === undefined
        ? dayPart(day, locale, { weekday: 'short', day: 'numeric', month: 'short' })
        : rangeOf(day, last, locale),
    date:
      last === undefined
        ? dayPart(day, locale, LONG_DATE)
        : event.allDay
          ? view.when.date
          : `${dayPart(day, locale, LONG_DAY)}, ${start} – ${dayPart(last, locale, LONG_DATE)}, ${end}`,
    time:
      last === undefined
        ? zoned
        : event.allDay
          ? rangeOf(day, last, locale)
          : `${rangeOf(day, last, locale)}, ${zoned}`,
    place:
      view.place === null
        ? undefined
        : joinOf(view.place) === undefined
          ? view.place
          : t('events.online'),
    map: mapOf(view.place),
    join: online ? link : undefined,
    soon:
      day === today
        ? t('events.today')
        : day === dayAfter(today)
          ? t('events.tomorrow')
          : undefined,
    facts: factsOf(event, view, seasons),
  };
}

/**
 * The events, soonest first, as rows under their months. A cancelled one stands right after the next that is not,
 * so that it is never the first thing a person reads; with none after it, it closes the list.
 */
export function monthsOf(
  events: readonly OwnEntry[],
  options: { locale: Locale; today: string },
): MonthOfEvents[] {
  const { locale, today } = options;
  const t = translator(locale);
  const seasons = new Set(
    events.flatMap((event) => (event.seasonName === null ? [] : [event.seasonName.en])),
  ).size;
  const rows = events.map((event) => rowOf(event, { locale, t, today, seasons }));
  const ordered: EventRow[] = [];
  let off: EventRow[] = [];
  for (const row of rows) {
    if (row.event.cancelled) off.push(row);
    else {
      ordered.push(row, ...off);
      off = [];
    }
  }
  ordered.push(...off);

  const months: MonthOfEvents[] = [];
  for (const row of ordered) {
    const month = monthOfDay(row.event.when.day);
    const last = months.at(-1);
    if (last !== undefined && (row.event.cancelled || last.month === monthText(month))) {
      last.rows.push(row);
    } else {
      months.push({ month: monthText(month), title: monthTitle(month, locale), rows: [row] });
    }
  }
  return months;
}
