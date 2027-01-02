/**
 * The key dates of the public site (docs/slices/P1-S2.md, decisions 4 to 9 and 11): what Get ready lists of
 * every public season, the featured one first, and the loader of the page `/calendar` it replaced. The public events join them
 * (docs/slices/P2-07.md, choices 8 and 9) in one agenda: the key dates and the events alike, by month, with
 * the ones already gone apart; or a month's grid of the same, as the address asks.
 *
 * A day is the season's own calendar day, written in no zone as the Mission page writes it (decision 6).
 * Only the start day carries an hour: the season's start instant, in the season's zone with the zone named
 * (decision 7). A day is past when it is earlier than today where the season is (decision 8).
 *
 * The functions are pure apart from the readers and the clock, which a test replaces.
 */
import { siteDateLocale } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { dayIn, organisationDay } from '@platform/core/season/time';
import { seasonValues } from '@platform/core/season/variables';
import { textIn } from '@platform/forms/definition';
import { startTime } from '@platform/home/countdown';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import {
  type DateBlock,
  dateBlock,
  isPast,
  type Month,
  monthOfDay,
  monthSpan,
  monthText,
  monthTitle,
  readMonth,
} from '@platform/season/events/calendar';
import type { PublicEvent } from '@platform/season/events/public';
import { viewEvent } from '@platform/season/events/view';
import { factsOf, type PublicSeason } from '@platform/season/public';

import {
  type ContentPageReaders,
  type ContentPageResult,
  loadContentPage,
  readersFor,
} from './content-page.ts';
import { pageContent } from './content.ts';
import { EventReadError, type EventSpan, publicEvents } from './events.ts';
import { SEASON_DAYS } from './mission.ts';
import { featuredSeason, publicSeasons, SeasonReadError } from './season.ts';

/** One key date of a season, as the list draws it. */
export interface KeyDate {
  /** `YYYY-MM-DD`, the season's calendar day. */
  day: string;
  label: MessageKey;
  /** The values of `season.<day>` and `season.<day>.weekday` in the locale. */
  date: string;
  weekday: string;
  /** Earlier than today in the season's zone (decision 8). */
  past: boolean;
  /** On the start day only, when the season has a start instant (decision 7). */
  start?: {
    /** The instant in ISO 8601, UTC. */
    instant: string;
    time: string;
    zone: string;
  };
  /** On the training day only, when the season says where or at what hour: as the Mission page has them. */
  training?: {
    /** `HH:MM`, the hour in the season's zone. */
    time: string | null;
    /** The venue and its address, those that are given. */
    place: string[];
  };
}

/** A public season with its key dates. */
export interface SeasonKeyDates {
  id: string;
  slug: string;
  /** In the locale, else English. */
  name: string;
  /** `en` when the name is the English one standing in for the locale's (the element's `lang`). */
  nameLang?: 'en';
  featured: boolean;
  /** The IANA zone the season's days and hours are in. */
  timeZone: string;
  /** Sorted by day; days that fall on one date keep the order of `SEASON_DAYS`; missing days are omitted. */
  dates: KeyDate[];
}

/** Where and at what hour the training is, when the season says either. */
function trainingOf(season: PublicSeason): Pick<KeyDate, 'training'> {
  const place = [season.trainingVenue ?? '', season.trainingAddress ?? ''].filter(
    (part) => part !== '',
  );
  if (place.length === 0 && season.trainingHour === null) return {};
  return { training: { time: season.trainingHour, place } };
}

/** The key dates of `season` in `locale`, as they stand at `now` (decisions 5 to 8). */
export function keyDates(season: PublicSeason, locale: Locale, now: Date): SeasonKeyDates {
  const values = seasonValues(factsOf(season), locale);
  const today = dayIn(now, season.timeZone);

  const dates = SEASON_DAYS.flatMap(({ variable, label, field }): KeyDate[] => {
    const day = season[field];
    const date = values.get(variable);
    const weekday = values.get(`${variable}.weekday`);
    if (day === null || date === undefined || weekday === undefined) return [];
    return [
      {
        day,
        label,
        date,
        weekday,
        // Days written YYYY-MM-DD compare as texts in the order of the calendar.
        past: today !== null && day < today,
        ...(field === 'startsOn' && season.startsAt !== null
          ? {
              start: {
                instant: season.startsAt.toISOString(),
                ...startTime(season.startsAt, season.timeZone, locale),
              },
            }
          : {}),
        ...(field === 'trainingDay' ? trainingOf(season) : {}),
      },
    ];
  });
  // The sort is stable, so days that fall on one date stay in the order of `SEASON_DAYS`.
  dates.sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? -1 : 1));

  const nameLang = fallbackLang(season.name, locale);
  return {
    id: season.id,
    slug: season.slug,
    name: textIn(season.name, locale),
    ...(nameLang === undefined ? {} : { nameLang }),
    featured: season.featured,
    timeZone: season.timeZone,
    dates,
  };
}

/** The key dates of each of `seasons`, in the order given: the reader's, the featured season first. */
export function calendarSeasons(
  seasons: readonly PublicSeason[],
  locale: Locale,
  now: Date,
): SeasonKeyDates[] {
  return seasons.map((season) => keyDates(season, locale, now));
}

/** What the page reads: a content page's readings, every public season and the public events. */
export interface CalendarReaders extends ContentPageReaders {
  publicSeasons(): Promise<PublicSeason[]>;
  /** The public events that touch a span (docs/slices/P2-07.md); a reader without it finds none. */
  publicEvents?(span: EventSpan): Promise<PublicEvent[]>;
}

const DEFAULT_READERS: CalendarReaders = {
  pageContent,
  featuredSeason,
  publicSeasons,
  publicEvents,
};

/**
 * The readers of this process for one request: the featured season through `readersFor`, so the page, its
 * values and the frame's apply action read it once.
 */
export function calendarReadersFor(locals: Pick<App.Locals, 'featured'>): CalendarReaders {
  return { ...readersFor(locals), publicSeasons, publicEvents };
}

/** What the page shows (docs/slices/P2-07.md, choice 9): the list of what is to come, or one month. */
export type CalendarView = { view: 'list' } | { view: 'month'; month: Month };

/**
 * The view an address asks for: `?view=month`, or a month `?month=YYYY-MM`, is a month (the month of `now`
 * where the organisation is without one); anything else is the list.
 */
export function calendarViewOf(url: URL, now: Date): CalendarView {
  const month = readMonth(url.searchParams.get('month'));
  if (month !== undefined) return { view: 'month', month };
  if (url.searchParams.get('view') === 'month') {
    return { view: 'month', month: monthOfDay(organisationDay(now)) };
  }
  return { view: 'list' };
}

const DAY_MS = 86_400_000;

/** How far back the list reads the events it folds under "Earlier": a year. */
const EARLIER_MS = 365 * DAY_MS;

/**
 * The span of instants a view reads events for. The list reads the past year too, for what it folds under
 * "Earlier". A month reads from its first day or from now, whichever is sooner, with no end: the page then
 * knows the month's events and the next date after an empty one.
 */
function spanOf(view: CalendarView, now: Date): EventSpan {
  if (view.view === 'list') return { from: new Date(now.getTime() - EARLIER_MS), to: null };
  const { from } = monthSpan(view.month);
  return { from: from < now ? from : now, to: null };
}

export type CalendarPage =
  | { state: 'failed' }
  | { state: 'empty'; result: ContentPageResult }
  | {
      state: 'published';
      result: ContentPageResult;
      seasons: SeasonKeyDates[];
      /** The public events the view is drawn from (`spanOf`), soonest first (docs/slices/P2-07.md). */
      events: PublicEvent[];
      view: CalendarView;
    };

/**
 * The page `/calendar` as it was (decisions 9 to 11), which nothing of the site calls since that address leads on
 * (src/moved.ts): the blocks of the page key `calendar`, the key dates of every public season and the public events
 * of the view (docs/slices/P2-07.md). A public season or a public event counts as content, so the page is empty
 * only with neither a published revision, a public season nor an event.
 */
export async function loadCalendarPage(options: {
  locale: Locale;
  organisation: string;
  /** The moment the past days are marked at; the process's clock by default. */
  now?: Date;
  readers?: CalendarReaders;
  /** The list unless told otherwise. */
  view?: CalendarView;
}): Promise<CalendarPage> {
  const { locale, organisation, now = new Date(), view = { view: 'list' } } = options;
  const readers = options.readers ?? DEFAULT_READERS;

  let seasons: PublicSeason[];
  let events: PublicEvent[];
  try {
    seasons = await readers.publicSeasons();
    events =
      readers.publicEvents === undefined ? [] : await readers.publicEvents(spanOf(view, now));
  } catch (failure) {
    // The reader has logged its failure by its name and code; the page answers with the error page.
    if (failure instanceof SeasonReadError || failure instanceof EventReadError) {
      return { state: 'failed' };
    }
    throw failure;
  }

  const result = await loadContentPage({
    key: 'calendar',
    name: 'nav.calendar',
    locale,
    organisation,
    ownContent: seasons.length > 0 || events.length > 0,
    readers,
  });
  if (result.state === 'failed') return { state: 'failed' };
  if (result.state === 'empty') return { state: 'empty', result };
  return {
    state: 'published',
    result,
    seasons: calendarSeasons(seasons, locale, now),
    events,
    view,
  };
}

/** The id of the row of a key date: `date-<season>-<day>`. */
export function dateId(slug: string, label: MessageKey): string {
  return `date-${slug}-${label.slice(label.lastIndexOf('.') + 1)}`;
}

/** One row of the agenda: a key date of a season or a public event, written the same way. */
export interface AgendaItem {
  /**
   * The row's id in the page, and the name of its calendar file (`/calendar/<id>.ics`): `event-<id>`, or
   * `date-<season>-<day>`.
   */
  id: string;
  kind: 'event' | 'date';
  title: string;
  /** `en` when the title is the English one standing in for the page's language. */
  titleLang?: 'en' | undefined;
  /** The days `YYYY-MM-DD` it falls on; never empty. */
  days: string[];
  day: string;
  block: DateBlock;
  /** "10–12 Jul", for more than one day. */
  span: string | null;
  /** The hours in the zone of the event or the season, and that zone's offset; both or neither. */
  time: string | null;
  zone: string | null;
  /** The zone by its name ("Eastern European Time"), for the one line that names it for the page. */
  zoneName: string | null;
  /** Said for an event of a whole day; a key date is a day by itself. */
  allDay: boolean;
  /** The first instant, ISO 8601, when it has an hour. */
  instant: string | null;
  /** The place in its parts, as they were written: one text, or a venue and its address; none without one. */
  place: string[];
  /** Where a map finds the place; nothing for one that is on line. */
  map: string | null;
  /** The season a key date is of; nothing for an event. */
  season: string | null;
  seasonLang?: 'en' | undefined;
  /** Whether the row names its season: only beside the dates of another one. */
  seasonNamed: boolean;
  /** What kind of event it is; nothing for a key date, whose title says it. */
  note: string | null;
  description: string | null;
  descriptionLang?: 'en' | undefined;
  cancelled: boolean;
  past: boolean;
}

/** The words of a place that is no address, in the three languages. */
const ON_LINE = /\b(?:on-?line|en l[ií]nea|zoom|google meet|microsoft teams|youtube|whatsapp)\b/iu;

/** Where a map looks for `place`, or nothing without one and for a meeting held on line. */
export function mapHref(place: string): string | null {
  if (place === '' || ON_LINE.test(place)) return null;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: place }).toString()}`;
}

/** The name of a zone in the language of the page. */
function longZone(timeZone: string, at: Date, dateLocale: string): string {
  const parts = new Intl.DateTimeFormat(dateLocale, {
    timeZone,
    timeZoneName: 'longGeneric',
  }).formatToParts(at);
  return parts.find((part) => part.type === 'timeZoneName')?.value ?? timeZone;
}

/** The first and the last day of `days` in short ("10–12 Jul"), or nothing for one day. */
function spanText(days: readonly string[], dateLocale: string): string | null {
  const [first] = days;
  const last = days.at(-1);
  if (first === undefined || last === undefined || first === last) return null;
  return new Intl.DateTimeFormat(dateLocale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).formatRange(new Date(`${first}T00:00:00.000Z`), new Date(`${last}T00:00:00.000Z`));
}

/** From how far away a day is written with its year: eleven months. */
const FAR_MS = 335 * DAY_MS;

/**
 * The days from `first` to `last` in words, "31 May" or "2–13 August", for a reader on the day `today`: with the
 * year when they lie eleven months away or more, and with the weekday, "Saturday 16 January", when it is asked for.
 * A `last` before `first`, or none, is one day.
 */
export function daysInWords(
  first: string,
  last: string | null,
  locale: Locale,
  options: { today: string; weekday?: boolean },
): string {
  const at = (day: string): Date => new Date(`${day}T00:00:00.000Z`);
  const far = Math.abs(at(first).getTime() - at(options.today).getTime()) > FAR_MS;
  const format = new Intl.DateTimeFormat(siteDateLocale(locale), {
    ...(options.weekday === true ? { weekday: 'long' } : {}),
    day: 'numeric',
    month: 'long',
    ...(far ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
  return last === null || last <= first
    ? format.format(at(first))
    : format.formatRange(at(first), at(last));
}

/** How far the clocks of `timeZone` stand from UTC at `at`, in milliseconds. */
function offsetAt(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((one) => one.type === type)?.value);
  const read = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'));
  return read - Math.floor(at.getTime() / 60_000) * 60_000;
}

/**
 * The instant the clocks of `timeZone` read `time` (`HH:MM`) on `day`: the training has its hour apart from
 * its day, and no instant of its own. The offset is read twice, since the first reading may stand on the
 * other side of a change of the clocks.
 */
function instantIn(day: string, time: string, timeZone: string): Date {
  const read = Date.parse(`${day}T${time.slice(0, 5)}:00.000Z`);
  const near = new Date(read - offsetAt(new Date(read), timeZone));
  return new Date(read - offsetAt(near, timeZone));
}

/**
 * The rows of the calendar: every key date of `seasons` and every one of `events`, by day, a key date before
 * the events of its day. The days are written with the day first (`siteDateLocale`), for both alike.
 */
export function agendaItems(
  seasons: readonly SeasonKeyDates[],
  events: readonly PublicEvent[],
  options: { locale: Locale; now: Date; t: Translate },
): AgendaItem[] {
  const { locale, now, t } = options;
  const dateLocale = siteDateLocale(locale);
  const several = seasons.filter((season) => season.dates.length > 0).length > 1;
  const dates = seasons.flatMap((season) =>
    season.dates.map((entry): AgendaItem => {
      const place = entry.training?.place ?? [];
      const hour = entry.training?.time ?? null;
      const at = hour === null ? null : instantIn(entry.day, hour, season.timeZone);
      const start =
        entry.start ??
        (at === null
          ? null
          : { instant: at.toISOString(), ...startTime(at, season.timeZone, locale) });
      return {
        id: dateId(season.slug, entry.label),
        kind: 'date',
        title: t(entry.label),
        days: [entry.day],
        day: entry.day,
        block: dateBlock(entry.day, locale),
        span: null,
        time: start?.time ?? null,
        zone: start?.zone ?? null,
        zoneName:
          start === null ? null : longZone(season.timeZone, new Date(start.instant), dateLocale),
        allDay: false,
        instant: start?.instant ?? null,
        place,
        map: mapHref(place.join(', ')),
        season: season.name,
        seasonLang: season.nameLang,
        seasonNamed: several,
        note: null,
        description: null,
        cancelled: false,
        past: entry.past,
      };
    }),
  );
  const drawn = events.map((event): AgendaItem => {
    const view = viewEvent(event, locale, t);
    return {
      id: `event-${view.id}`,
      kind: 'event',
      title: view.title,
      titleLang: view.titleLang,
      days: view.days.length === 0 ? [view.when.day] : view.days,
      day: view.when.day,
      block: view.block,
      span: spanText(view.days, dateLocale),
      time: view.when.time,
      zone: view.when.zone,
      zoneName: event.allDay ? null : longZone(event.timeZone, event.startsAt, dateLocale),
      allDay: event.allDay,
      instant: event.allDay ? null : event.startsAt.toISOString(),
      place: view.place === null ? [] : [view.place],
      map: mapHref(view.place ?? ''),
      season: null,
      seasonNamed: false,
      note: view.kind,
      description: view.description,
      descriptionLang: view.descriptionLang,
      cancelled: view.cancelled,
      past: isPast(event, now),
    };
  });
  // Days written YYYY-MM-DD compare as texts, and the sort is stable: the events keep the order of their hours.
  return [...dates, ...drawn].sort((a, b) => (a.day === b.day ? 0 : a.day < b.day ? -1 : 1));
}

/** A month of the agenda: its name and its rows. */
export interface AgendaMonth {
  /** `YYYY-MM`. */
  key: string;
  title: string;
  items: AgendaItem[];
}

/** `items` by the month each begins in, in the order given. */
export function byMonth(items: readonly AgendaItem[], locale: Locale): AgendaMonth[] {
  const months: AgendaMonth[] = [];
  for (const item of items) {
    const key = item.day.slice(0, 7);
    const last = months.at(-1);
    if (last?.key === key) last.items.push(item);
    else {
      const title = monthTitle(monthOfDay(item.day), locale);
      months.push({ key, title, items: [item] });
    }
  }
  return months;
}

/** Whether `item` falls on a day of `month`. */
export function inMonth(item: AgendaItem, month: Month): boolean {
  return item.days.some((day) => day.startsWith(`${monthText(month)}-`));
}

/**
 * The month `?view=month` opens on: the first from the month of `now` that holds something still to come, or
 * the month of `now` when nothing is.
 */
export function openingMonth(items: readonly AgendaItem[], now: Date): Month {
  const present = monthOfDay(organisationDay(now));
  const next = items.find((item) => !item.past);
  if (next === undefined) return present;
  const month = monthOfDay(next.day);
  return monthText(month) < monthText(present) ? present : month;
}

/** The first row after `month`, or else the first still to come: where an empty month leads. */
export function nextAfter(items: readonly AgendaItem[], month: Month): AgendaItem | undefined {
  const key = monthText(month);
  return (
    items.find((item) => item.day.slice(0, 7) > key) ??
    items.find((item) => !item.past && item.day.slice(0, 7) !== key)
  );
}

/** A day of the mission itself, between the day it begins and the day it ends. */
export interface MissionDay {
  /** The id of the row its day of the grid leads to: the beginning, or the end in a month without it. */
  id: string;
  /** The season's name. */
  name: string;
  nameLang?: 'en' | undefined;
}

/**
 * The days of `month` between the first and the last of each season's mission, by day, so that the grid does
 * not show them as free. The first and the last have rows of their own.
 */
export function missionDays(
  seasons: readonly SeasonKeyDates[],
  month: Month,
): ReadonlyMap<string, MissionDay> {
  const days = new Map<string, MissionDay>();
  const key = `${monthText(month)}-`;
  for (const season of seasons) {
    const begins = season.dates.find((entry) => entry.label === 'mission.date.start');
    const ends = season.dates.find((entry) => entry.label === 'mission.date.end');
    if (begins === undefined || ends === undefined) continue;
    const near = [begins, ends].find((entry) => entry.day.startsWith(key));
    if (near === undefined) continue;
    const last = Date.parse(`${ends.day}T00:00:00.000Z`);
    for (let at = Date.parse(`${begins.day}T00:00:00.000Z`) + DAY_MS; at < last; at += DAY_MS) {
      const day = new Date(at).toISOString().slice(0, 10);
      if (day.startsWith(key) && !days.has(day)) {
        days.set(day, {
          id: dateId(season.slug, near.label),
          name: season.name,
          nameLang: season.nameLang,
        });
      }
    }
  }
  return days;
}
