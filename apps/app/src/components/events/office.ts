/**
 * The office's calendar as its screen draws it (docs/slices/P1-23.md, picture 33; docs/slices/P1-22.md, 3.3): what the
 * address says of it, and the season's events, its own days, its tasks and the arrivals as the entries of each day. An
 * hour is written in the event's own zone, which is named when it is not the season's. Pure: the page passes the day it is.
 */
import type { Locale, Translate } from '@platform/i18n';
import { plural } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';
import {
  eventDays,
  type Month,
  monthOfDay,
  monthText,
  readMonth,
  wordsIn,
  wordsLang,
} from '@platform/season/events/calendar';
import { isSeasonDate, type SeasonDate } from '@platform/season/events/dates';
import type { EventRow } from '@platform/season/events/events';
import { readDay, type Words as Texts } from '@platform/season/events/input';
import type { OwnEvent } from '@platform/season/events/portal';
import type { ListedTask } from '@platform/season/tasks/tasks';
import { normalId } from '@platform/core/access/scopes';

import { countText } from '../applications/words.ts';
import type { TeamColour } from '../panel/faces.ts';
import { withQuery } from '../staff/paths.ts';
import { linesOf } from '../tasks/lists.ts';

import { CALENDAR_PATH } from './paths.ts';
import { joinOf } from './view.ts';

/** Where the screen stands in the frame, whatever its address says (src/shell/places.ts). */
export const OFFICE_CALENDAR = '/admin/events';

/** Six weeks a month, so that the page keeps its height, and what begins right after a month is seen with it. */
export const WEEKS = 6;

/** What of the calendar can be left out, by the word of `?without=`. */
export const PARTS = ['season', 'other', 'tasks'] as const;
export type Part = (typeof PARTS)[number];

/** The questions about an event, by the word of `?ask=`. */
export const ASKS = ['cancel', 'restore', 'remove', 'newsletter'] as const;
export type Ask = (typeof ASKS)[number];

/** `?add=event`: the sheet of a new event; its title is where the address leads (src/shell/make.ts). */
export const ADD_PARAMETER = 'add';
export const ADD_EVENT = 'event';
export const NEW_TITLE = 'event-new';

/** What an address of the calendar says. */
export interface OfficeView {
  month: Month | undefined;
  /** The day whose sheet is open, or the day of a new event. */
  day: string | undefined;
  /** The event whose sheet is open. */
  event: string | undefined;
  ask: Ask | undefined;
  adds: boolean;
  /** Another day's programme is being chosen for `day`. */
  takes: boolean;
  without: ReadonlySet<Part>;
  /** The list of days begins before today. */
  earlier: boolean;
}

function isOneOf<T extends string>(words: readonly T[], value: string | null): value is T {
  return (words as readonly (string | null)[]).includes(value);
}

export function readView(url: URL): OfficeView {
  const { searchParams: said } = url;
  const ask = said.get('ask');
  return {
    month: readMonth(said.get('month')),
    day: readDay(said.get('day')),
    event: normalId(said.get('event') ?? ''),
    ask: isOneOf(ASKS, ask) ? ask : undefined,
    adds: said.get(ADD_PARAMETER) === ADD_EVENT,
    takes: said.get('take') === 'yes',
    without: new Set(
      (said.get('without') ?? '').split(',').filter((each): each is Part => isOneOf(PARTS, each)),
    ),
    earlier: said.get('earlier') === 'yes',
  };
}

/** The sheet an address opens, and what it says once. */
export type Opens = Readonly<Record<string, string>>;

/** What a link changes of the calendar as it is looked at, and another address to post it to. */
interface Changes {
  month?: Month;
  without?: ReadonlySet<Part>;
  earlier?: boolean;
  path?: string;
}

/**
 * The addresses of the calendar as it is looked at: each keeps the month, unless it is the one drawn unasked for what it
 * opens, what is left out and the days before today. A form posts to one of them with `path`, and is led back by it.
 */
export type To = (opens?: Opens, changes?: Changes) => string;

export function addressesOf(url: URL, view: OfficeView, shown: Month, today: string): To {
  return (opens = {}, changes = {}) => {
    const { month = shown, without = view.without, earlier = view.earlier } = changes;
    const { day, event } = opens;
    // The day of a sheet draws its own month; that of an event is known once it is read, so its address says it.
    const unasked = event !== undefined ? undefined : monthText(monthOfDay(day ?? today));
    return withQuery(changes.path ?? CALENDAR_PATH, url, {
      ...(monthText(month) === unasked ? {} : { month: monthText(month) }),
      ...(without.size === 0
        ? {}
        : { without: PARTS.filter((part) => without.has(part)).join(',') }),
      ...(earlier ? { earlier: 'yes' } : {}),
      ...opens,
    });
  };
}

/** What an address of the calendar keeps on its way to another one: how it is looked at, and the day it was opened from. */
const KEPT = ['month', 'day', 'without', 'earlier'] as const;

/** The calendar as the address of a post, or one of before, says it was looked at, with what it opens or says now. */
export function backTo(url: URL, says: Opens = {}): string {
  const kept = KEPT.flatMap((name) => {
    const value = url.searchParams.get(name);
    return value === null ? [] : [[name, value] as const];
  });
  return withQuery(CALENDAR_PATH, url, { ...Object.fromEntries(kept), ...says });
}

/** The address of a day's month, for what was added to it or moved there while another month was looked at. */
export function onMonthOf(url: URL, day: string | undefined): Opens {
  return day === undefined || url.searchParams.has('day') ? {} : { month: day.slice(0, 7) };
}

// ---------------------------------------------------------------------------------------------------------
// Days and hours in words
// ---------------------------------------------------------------------------------------------------------

const inUtc = (day: string): Date => new Date(`${day}T12:00:00.000Z`);

const formats = new Map<string, Intl.DateTimeFormat>();

/** The one format of a locale, a zone and its options: a season has hundreds of events, and to make a format is slow. */
function formatOf(
  locale: string,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale} ${timeZone} ${JSON.stringify(options)}`;
  const known = formats.get(key);
  if (known !== undefined) return known;
  const made = new Intl.DateTimeFormat(locale, { ...options, timeZone });
  formats.set(key, made);
  return made;
}

function dayIn(day: string, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  return formatOf(siteDateLocale(locale), 'UTC', options).format(inUtc(day));
}

/** "Saturday 10 July", with its year when it is not that of `today`. */
export function dayName(day: string, locale: Locale, today: string): string {
  return dayIn(day, locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  });
}

/** "10 July". */
export function dayShort(day: string, locale: Locale): string {
  return dayIn(day, locale, { day: 'numeric', month: 'long' });
}

/** What follows the number of a day in its name: " July", with its year when it is not that of `today`. */
export function afterNumber(day: string, locale: Locale, today: string): string {
  return dayIn(day, locale, {
    day: 'numeric',
    month: 'long',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  }).replace(/^\p{N}+/u, '');
}

/** "Sat". */
export function weekdayShort(day: string, locale: Locale): string {
  return dayIn(day, locale, { weekday: 'short' });
}

/** "July". */
export function monthName(day: string, locale: Locale): string {
  return dayIn(day, locale, { month: 'long' });
}

/** A heading begins with a capital, where the language writes its days and months small. */
export function headed(text: string, locale: Locale): string {
  return `${text.slice(0, 1).toLocaleUpperCase(siteDateLocale(locale))}${text.slice(1)}`;
}

/** Two days as a range: "2 to 13 August", as the language writes it. */
export function rangeText(t: Translate, first: string, last: string, locale: Locale): string {
  const from =
    first.slice(0, 7) === last.slice(0, 7)
      ? dayIn(first, locale, { day: 'numeric' })
      : dayShort(first, locale);
  return t('events.hours', { from, to: dayShort(last, locale) });
}

export function dayAfter(day: string, days = 1): string {
  const at = inUtc(day);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------------------------------------
// The entries
// ---------------------------------------------------------------------------------------------------------

/**
 * An event the reader sees and does not keep: whoever keeps the events of a season or of a region alone has in their
 * calendar what they would see without keeping any, and changes none of it.
 */
export interface SeenEvent extends EventRow {
  seen: true;
  description: Texts | null;
}

export const isSeen = (event: EventRow | SeasonDate): event is SeenEvent => 'seen' in event;

/** An event of the person's own calendar as one of the office's, which says of its team no more than that it is one's. */
export function seenEvent(event: OwnEvent): SeenEvent {
  return {
    ...event,
    season: event.season ?? null,
    team: null,
    teams: [],
    teamName: null,
    role: null,
    version: 0,
    replaces: null,
    seen: true,
  };
}

/** How many arrive at an hour of a day; the hour is null for those who said none. */
export interface Arrival {
  day: string;
  hour: string | null;
  count: number;
}

/** Whom an event is for, in the words of the calendar. */
export interface ForWhom {
  text: string;
  colour: TeamColour | undefined;
  /** It is of one team, whose colour its ground takes. */
  team: boolean;
}

/** One thing of a day. */
export interface Entry {
  key: string;
  kind: 'event' | 'date' | 'programme' | 'task' | 'arrival';
  title: string;
  /** `en` when the title is the English one standing in for the page's language. */
  lang: 'en' | undefined;
  /** "18:00", "All day" or nothing. */
  hour: string | undefined;
  /** "10:00 to 17:00", its hours in full; nothing where there are none. */
  hours: string | undefined;
  /** The hour it ends on its last day. */
  end: string | undefined;
  /** What stands before its hours: how many things a programme has. */
  note: string | undefined;
  place: string | undefined;
  /** "Until Sunday 11 July", for one of several days. */
  until: string | undefined;
  cancelled: boolean;
  /** `big` for the training, `team` for one team's, `other` for what is of no season. */
  look: 'plain' | 'big' | 'team' | 'other' | 'arrival' | 'date';
  whom: ForWhom | undefined;
  /** The days it is on, soonest first. */
  days: readonly string[];
  /** The event it is, for whoever moves it: its id and the version read. */
  event: { id: string; version: number } | undefined;
  /** The id of an event that is seen and not kept: it opens, and is not moved. */
  seen: string | undefined;
  task: ListedTask | undefined;
  /** A programme in one entry: its things in their order. */
  things: readonly Entry[];
  /** What orders the entries of a day: those without an hour come first. */
  order: string;
}

/** What the entries are made from. */
export interface OfficeDays {
  events: readonly (EventRow | SeasonDate)[];
  tasks: readonly ListedTask[];
  arrivals: readonly Arrival[];
  colours: ReadonlyMap<string, TeamColour>;
  /** The zone of the season in hand, or the organisation's. */
  timeZone: string;
}

export interface Words {
  locale: Locale;
  t: Translate;
  today: string;
}

function clockOf(at: Date, timeZone: string, locale: Locale): string {
  return formatOf(siteDateLocale(locale), timeZone, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(at);
}

/** The offset of a zone at a moment, "GMT+3". */
function offsetOf(at: Date, timeZone: string, locale: Locale): string {
  return (
    formatOf(locale, timeZone, { timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((part) => part.type === 'timeZoneName')?.value ?? timeZone
  );
}

function whomOf(
  event: EventRow,
  colours: OfficeDays['colours'],
  { locale, t }: Words,
): ForWhom | undefined {
  const only = (text: string): ForWhom => ({ text, colour: undefined, team: false });
  if (event.teams.length > 1) {
    const count = event.teams.length;
    return only(
      t(plural(locale, 'events.programme.teams', count), { count: countText(locale, count) }),
    );
  }
  switch (event.visibility) {
    case 'team':
      return event.teamName === null
        ? only(t('events.who.team'))
        : {
            text: event.teamName,
            colour: event.team === null ? undefined : colours.get(event.team),
            team: true,
          };
    case 'region':
      return only(
        event.regionName === null ? t('events.who.region') : wordsIn(event.regionName, locale),
      );
    case 'role':
      return only(t('events.who.role'));
    case 'season':
      return only(t('events.who.season'));
    case 'public':
      return only(t('events.who.public'));
  }
}

export function eventEntry(
  event: EventRow | SeasonDate,
  { colours, timeZone }: Pick<OfficeDays, 'colours' | 'timeZone'>,
  words: Words,
): Entry {
  const { locale, t, today } = words;
  const own = isSeasonDate(event);
  const days = eventDays(event);
  const last = days.at(-1);
  const start = clockOf(event.startsAt, event.timeZone, locale);
  const end = clockOf(event.endsAt, event.timeZone, locale);
  const zoned = (time: string): string =>
    offsetOf(event.startsAt, event.timeZone, locale) === offsetOf(event.startsAt, timeZone, locale)
      ? time
      : t('events.time', { time, zone: offsetOf(event.startsAt, event.timeZone, locale) });
  const whom = own ? undefined : whomOf(event, colours, words);
  return {
    key: own ? event.id : `event-${event.id}`,
    kind: own ? 'date' : event.kind === 'programme' ? 'programme' : 'event',
    title: wordsIn(event.title, locale),
    lang: wordsLang(event.title, locale),
    hour: event.allDay ? undefined : zoned(start),
    hours: event.allDay
      ? undefined
      : zoned(
          start === end || days.length > 1 ? start : t('events.hours', { from: start, to: end }),
        ),
    end: event.allDay ? undefined : end,
    note: undefined,
    place:
      event.place === null
        ? undefined
        : joinOf(event.place) === undefined
          ? event.place
          : t('events.online'),
    until:
      days.length > 1 && last !== undefined
        ? t('events.until', { day: dayName(last, locale, today) })
        : undefined,
    cancelled: event.cancelled,
    look:
      event.kind === 'training'
        ? 'big'
        : own
          ? 'date'
          : whom?.team === true
            ? 'team'
            : event.season === null
              ? 'other'
              : 'plain',
    whom,
    days,
    event: own || isSeen(event) ? undefined : { id: event.id, version: event.version },
    seen: !own && isSeen(event) ? event.id : undefined,
    task: undefined,
    things: [],
    order: event.allDay ? '' : start,
  };
}

/** The programme of a day in one entry: "6 things", from the hour the first begins to the one the last ends. */
function programmeEntry(day: string, things: readonly Entry[], { locale, t }: Words): Entry {
  const standing = things.filter((each) => !each.cancelled);
  const from = standing.map((each) => each.order).sort()[0];
  const to = standing
    .flatMap((each) => each.end ?? [])
    .sort()
    .at(-1);
  const count = standing.length;
  return {
    key: `programme-${day}`,
    kind: 'programme',
    title: t('events.kind.programme'),
    lang: undefined,
    hour: from,
    hours:
      from === undefined || to === undefined || from === to
        ? from
        : t('events.hours', { from, to }),
    end: to,
    note: t(plural(locale, 'events.things', count), { count: countText(locale, count) }),
    place: undefined,
    until: undefined,
    cancelled: false,
    look: 'plain',
    whom: undefined,
    days: [day],
    event: undefined,
    seen: undefined,
    task: undefined,
    things,
    order: from ?? '',
  };
}

function arrivalEntry(day: string, of: readonly Arrival[], { locale, t }: Words): Entry {
  const count = of.reduce((sum, each) => sum + each.count, 0);
  const hours = of.flatMap((each) => (each.hour === null ? [] : [each.hour]));
  return {
    key: `arrivals-${day}`,
    kind: 'arrival',
    title: t(plural(locale, 'events.arrive', count), { count: countText(locale, count) }),
    lang: undefined,
    hour: hours[0],
    hours: hours.length === 0 ? undefined : hours.join(', '),
    end: undefined,
    note: undefined,
    place: undefined,
    until: undefined,
    cancelled: false,
    look: 'arrival',
    whom: undefined,
    days: [day],
    event: undefined,
    seen: undefined,
    task: undefined,
    things: [],
    order: hours[0] ?? '',
  };
}

function taskEntry(task: ListedTask, colours: OfficeDays['colours']): Entry {
  return {
    key: `task-${task.id}`,
    kind: 'task',
    title: task.title,
    lang: undefined,
    hour: undefined,
    hours: undefined,
    end: undefined,
    note: undefined,
    place: undefined,
    until: undefined,
    cancelled: false,
    look: 'plain',
    whom: { text: task.teamName, colour: colours.get(task.team), team: true },
    days: task.dueOn === null ? [] : [task.dueOn],
    event: undefined,
    seen: undefined,
    task,
    things: [],
    // A task has a day and no hour: it closes the day.
    order: '~',
  };
}

/**
 * The line under a title: "18:00, online", or its hours in full where no place is said. That of one team says the team in
 * words, whose colour alone would not.
 */
export function lineOf(entry: Entry, { whom = true }: { whom?: boolean } = {}): string | undefined {
  const { hour, hours, note, place, until } = entry;
  const where =
    whom && entry.whom?.team === true && entry.kind !== 'task' ? entry.whom.text : place;
  const when = where === undefined ? (hours ?? hour) : hour;
  const line = [note, when, where, until].filter((said) => said !== undefined).join(', ');
  return line === '' ? undefined : line;
}

const inOrder = (one: Entry, other: Entry): number =>
  one.order === other.order
    ? one.title.localeCompare(other.title)
    : one.order < other.order
      ? -1
      : 1;

/** The whole of a season drawn over its days, and not on one of them: the mission itself. */
export const isMission = (event: EventRow | SeasonDate): event is SeasonDate =>
  isSeasonDate(event) && event.date === 'mission';

/**
 * The entries of the calendar but those `without` leaves out, soonest first. The programme of a day is one entry; the
 * days of the mission are drawn as a band and are not among them.
 */
export function entriesOf(read: OfficeDays, without: ReadonlySet<Part>, words: Words): Entry[] {
  const shows = (part: Part): boolean => !without.has(part);
  const programmes = new Map<string, Entry[]>();
  const entries: Entry[] = [];
  for (const event of read.events) {
    if (isMission(event)) continue;
    const part: Part = isSeasonDate(event) || event.season !== null ? 'season' : 'other';
    if (!shows(part)) continue;
    const entry = eventEntry(event, read, words);
    const [day] = entry.days;
    if (entry.kind === 'programme' && day !== undefined) {
      programmes.set(day, [...(programmes.get(day) ?? []), entry]);
    } else entries.push(entry);
  }
  for (const [day, things] of programmes) {
    if (things.some((each) => !each.cancelled)) entries.push(programmeEntry(day, things, words));
  }
  if (shows('season')) {
    const days = Map.groupBy(read.arrivals, (each) => each.day);
    for (const [day, of] of days) entries.push(arrivalEntry(day, of, words));
  }
  if (shows('tasks')) {
    for (const { task } of linesOf(read.tasks)) entries.push(taskEntry(task, read.colours));
  }
  return entries.sort((one, other) => {
    const [first = '', second = ''] = [one.days[0], other.days[0]];
    return first === second ? inOrder(one, other) : first < second ? -1 : 1;
  });
}

/** One of several days as each day after its first has it: its hour was said on the first, its end is on the last. */
function goingOn(entry: Entry, day: string): Entry {
  const { days, until } = entry;
  if (days.length < 2 || days[0] === day) return entry;
  return {
    ...entry,
    hour: undefined,
    hours: undefined,
    until: days.at(-1) === day ? undefined : until,
    order: '',
  };
}

/** The entries of one day, in the order of its hours. */
export function entriesOn(entries: readonly Entry[], day: string): Entry[] {
  return entries
    .filter((entry) => entry.days.includes(day))
    .map((entry) => goingOn(entry, day))
    .sort(inOrder);
}

/** A part of the mission's band in one week of the month: where it begins, how many days, and what of its ends it has. */
export interface Band {
  day: string;
  span: number;
  begins: boolean;
  ends: boolean;
}

/** The band of the days `first` to `last` over the weeks of a grid. */
export function bandOf(
  weeks: readonly (readonly { day: string }[])[],
  first: string,
  last: string,
): Band[] {
  return weeks.flatMap((week) => {
    const days = week.filter(({ day }) => day >= first && day <= last);
    const [from] = days;
    const to = days.at(-1);
    return from === undefined || to === undefined
      ? []
      : [{ day: from.day, span: days.length, begins: from.day === first, ends: to.day === last }];
  });
}

/** The hour the last thing of a day's programme ends, `HH:MM` in its own zone: where the next one begins. */
export function endOfProgramme(
  events: readonly (EventRow | SeasonDate)[],
  day: string,
): string | undefined {
  const ends = events.flatMap((event) =>
    event.kind === 'programme' && !event.cancelled && eventDays(event)[0] === day
      ? [clockOf(event.endsAt, event.timeZone, 'en')]
      : [],
  );
  return ends.sort().at(-1);
}
