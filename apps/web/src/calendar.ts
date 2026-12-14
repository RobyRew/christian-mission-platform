/**
 * The key dates of the public site (docs/slices/P1-S2.md, decisions 4 to 9 and 11): what `/calendar` lists of
 * every public season, the featured one first, and the page's loader. The public events join them
 * (docs/slices/P2-07.md, choices 8 and 9): a list of the events to come, or a month's grid of events and key
 * dates, as the address asks.
 *
 * A day is the season's own calendar day, written in no zone as the Mission page writes it (decision 6).
 * Only the start day carries an hour: the season's start instant, in the season's zone with the zone named
 * (decision 7). A day is past when it is earlier than today where the season is (decision 8).
 *
 * The functions are pure apart from the readers and the clock, which a test replaces.
 */
import { siteDateLocale } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { dayIn } from '@platform/core/season/time';
import { seasonValues } from '@platform/core/season/variables';
import { textIn } from '@platform/forms/definition';
import { startTime } from '@platform/home/countdown';
import { type Locale, type MessageKey, translate } from '@platform/i18n';
import { type Month, monthOfDay, monthSpan, readMonth } from '@platform/season/events/calendar';
import type { PublicEvent } from '@platform/season/events/public';
import type { ViewEvent } from '@platform/season/events/view';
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
  /** Sorted by day; days that fall on one date keep the order of `SEASON_DAYS`; missing days are omitted. */
  dates: KeyDate[];
}

/** The key dates of `season` in `locale`, as they stand at `now` (decisions 5 to 8). */
export function keyDates(season: PublicSeason, locale: Locale, now: Date): SeasonKeyDates {
  const values = seasonValues(factsOf(season), locale, { dateLocale: siteDateLocale(locale) });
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
 * in UTC without one); anything else is the list.
 */
export function calendarViewOf(url: URL, now: Date): CalendarView {
  const month = readMonth(url.searchParams.get('month'));
  if (month !== undefined) return { view: 'month', month };
  if (url.searchParams.get('view') === 'month') {
    return { view: 'month', month: monthOfDay(now.toISOString().slice(0, 10)) };
  }
  return { view: 'list' };
}

/** The span of instants a view reads events for: from now on for the list, the month's for a month. */
function spanOf(view: CalendarView, now: Date): EventSpan {
  return view.view === 'month' ? monthSpan(view.month) : { from: now, to: null };
}

export type CalendarPage =
  | { state: 'failed' }
  | { state: 'empty'; result: ContentPageResult }
  | {
      state: 'published';
      result: ContentPageResult;
      seasons: SeasonKeyDates[];
      /** The public events of the view, soonest first (docs/slices/P2-07.md). */
      events: PublicEvent[];
      view: CalendarView;
    };

/**
 * The page `/calendar` (decisions 9 to 11): the blocks of the page key `calendar`, the key dates of every
 * public season and the public events of the view (docs/slices/P2-07.md). A public season or a public event
 * counts as content, so the page is empty only with neither a published revision, a public season nor an
 * event.
 */
export async function loadCalendarPage(options: {
  locale: Locale;
  origin: string;
  organisation: string;
  /** The moment the past days are marked at; the process's clock by default. */
  now?: Date;
  readers?: CalendarReaders;
  /** The list unless told otherwise. */
  view?: CalendarView;
}): Promise<CalendarPage> {
  const { locale, origin, organisation, now = new Date(), view = { view: 'list' } } = options;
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
    origin,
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

/** What a day of the month's grid shows (docs/slices/P2-07.md, choice 9): a public event or a key date. */
export interface MonthEntry {
  id: string;
  title: string;
  /** `en` when the title is the English one standing in for the page's language. */
  lang?: 'en' | undefined;
  /** A key date of a season, not an event. */
  date: boolean;
  cancelled: boolean;
  /** The days `YYYY-MM-DD` it falls on. */
  days: string[];
}

/**
 * The entries of the month's grid: each event on the days it falls on in its own zone, and each key date of
 * the seasons on its day, named by its label and its season.
 */
export function monthEntries(
  seasons: readonly SeasonKeyDates[],
  events: readonly ViewEvent[],
  locale: Locale,
): MonthEntry[] {
  return [
    ...events.map((event) => ({
      id: event.id,
      title: event.title,
      lang: event.titleLang,
      date: false,
      cancelled: event.cancelled,
      days: event.days,
    })),
    ...seasons.flatMap((season) =>
      season.dates.map((entry) => ({
        id: `${season.id}-${entry.label}`,
        title: `${translate(locale, entry.label)} · ${season.name}`,
        lang: season.nameLang,
        date: true,
        cancelled: false,
        days: [entry.day],
      })),
    ),
  ];
}
