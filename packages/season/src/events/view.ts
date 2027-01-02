/**
 * A calendar as its views draw it (docs/slices/P2-07.md, choices 3 and 9), for the portal and the public
 * site alike: each event in words of the page's language, the events grouped by the day they start on, and
 * the month's grid. Pure: the page passes the clock.
 */
import { dayIn } from '@platform/core/season/time';
import type { Locale, MessageKey, Translate } from '@platform/i18n';

import {
  type CalendarEvent,
  type DateBlock,
  dateBlock,
  dayTitle,
  eventDays,
  eventWhen,
  type EventWhen,
  type GridDay,
  type Month,
  monthGrid,
  wordsIn,
  wordsLang,
} from './calendar.ts';
import type { Audience, EventKind } from './input.ts';

/** The name of each kind of event. */
export const KIND_WORDS: Readonly<Record<EventKind, MessageKey>> = {
  meeting: 'events.kind.meeting',
  training: 'events.kind.training',
  deadline: 'events.kind.deadline',
  other: 'events.kind.other',
  programme: 'events.kind.programme',
};

/** The name of each audience. */
export const AUDIENCE_WORDS: Readonly<Record<Audience, MessageKey>> = {
  public: 'events.audience.public',
  season: 'events.audience.season',
  region: 'events.audience.region',
  team: 'events.audience.team',
  role: 'events.audience.role',
};

/** What a day of the grid shows of an event. */
export interface GridItem {
  id: string;
  title: string;
  /** `en` when the title is the English one standing in for the page's language. */
  lang?: 'en' | undefined;
  cancelled: boolean;
}

/** An event in words. */
export interface ViewEvent {
  id: string;
  title: string;
  titleLang: 'en' | undefined;
  when: EventWhen;
  /** The day it starts on, for a date block. */
  block: DateBlock;
  /** The kind in words. */
  kind: string;
  place: string | null;
  /** Who it is for, for an event of the portal; nothing for a public one. */
  audience: string | undefined;
  description: string | null;
  descriptionLang: 'en' | undefined;
  season: string | null;
  cancelled: boolean;
  days: string[];
}

/** One event in the words of `locale`, its dates with the day first. */
export function viewEvent(
  event: CalendarEvent & { visibility?: Audience },
  locale: Locale,
  t: Translate,
): ViewEvent {
  const when = eventWhen(event, locale);
  return {
    id: event.id,
    title: wordsIn(event.title, locale),
    titleLang: wordsLang(event.title, locale),
    when,
    block: dateBlock(when.day, locale),
    kind: t(KIND_WORDS[event.kind]),
    place: event.place,
    audience:
      event.visibility === undefined || event.visibility === 'public'
        ? undefined
        : t(AUDIENCE_WORDS[event.visibility]),
    description: event.description === null ? null : wordsIn(event.description, locale),
    descriptionLang: event.description === null ? undefined : wordsLang(event.description, locale),
    season: event.seasonName === null ? null : wordsIn(event.seasonName, locale),
    cancelled: event.cancelled,
    days: eventDays(event),
  };
}

/** A day with the events that start on it. */
export interface DayGroup {
  day: string;
  title: string;
  events: ViewEvent[];
}

/** The events grouped by the day each starts on, in the order given. */
export function byDay(events: readonly ViewEvent[], locale: Locale): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const event of events) {
    const last = groups[groups.length - 1];
    if (last?.day === event.when.day) last.events.push(event);
    else
      groups.push({
        day: event.when.day,
        title: dayTitle(event.when.day, locale),
        events: [event],
      });
  }
  return groups;
}

/** The month's grid of events, today marked by the day in `zone` at `now`. */
export function gridOf(
  month: Month,
  events: readonly ViewEvent[],
  now: Date,
  zone: string,
): GridDay<GridItem>[][] {
  const items = events.map((event) => ({
    item: { id: event.id, title: event.title, lang: event.titleLang, cancelled: event.cancelled },
    days: event.days,
  }));
  const grid = monthGrid(month, items, (entry) => entry.days, dayIn(now, zone));
  return grid.map((week) =>
    week.map((day) => ({ ...day, items: day.items.map((entry) => entry.item) })),
  );
}
