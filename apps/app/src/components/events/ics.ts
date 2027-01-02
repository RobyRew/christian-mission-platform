/**
 * A calendar as a calendar file (docs/slices/P2-07.md, choices 3, 5, 7 and 8; docs/slices/P1-24.md, section 6), written
 * by the released generator as `components/application/calendar.ts` writes a season's dates. The file holds each
 * entry's title, description, place and times in one language and nothing of the person who asks for it. A cancelled
 * event is written as cancelled, so a subscribed calendar learns of it; the id of each entry is the same in every
 * file, and so is its stamp until the entry changes, so a second download or a refresh names the same entries.
 *
 * An event of a team is its kind, its hours and an address in the app: whoever has the link reads the file, and the
 * maker of the calendar keeps a copy, so its words and its place stay behind the sign-in, before the teams are out
 * and after.
 *
 * Two things are written over what the generator gives, as RFC 5545 asks for them (3.6.1 and 3.6): an event without an
 * end carries no DTEND, and a calendar without an event carries one time zone, for a calendar with no component is no
 * calendar. No alarm is written: whoever keeps the calendar sets their own.
 */
import { type Locale, type MessageKey, translate } from '@platform/i18n';
import { dayIn } from '@platform/core/season/time';
import { wordsIn } from '@platform/season/events/calendar';
import { isSeasonDate, type SeasonDate } from '@platform/season/events/dates';
import type { Audience, EventKind, Words } from '@platform/season/events/input';
import { type CalendarEvent, generateICS } from '@robyrew/ics-generator';

/** What a calendar file needs of an event. */
export interface FileEvent {
  id: string;
  kind: EventKind;
  /** Left out where every event is public. */
  visibility?: Audience;
  /** Null for an event of a team (`calendar_feed_events` of 0094_calendar_links.sql). */
  title: Words | null;
  description: Words | null;
  place: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string;
  cancelled: boolean;
  /** Raised by each change; 0 where the reading gives none. */
  version?: number;
  updatedAt: Date;
}

export interface FileOptions {
  locale: Locale;
  /** The host of this service, which makes each entry's id. */
  host: string;
  name: string;
  /** The address of the calendar in the app, where an event of a team has its words. */
  page?: string;
}

/** The product the file names as its writer. */
const PRODUCT = '-//Christian mission platform//Events//EN';

/** How often a subscribed calendar is asked to read the feed again. */
const REFRESH = 'PT1H';

/** What an event of a team is called outside the app. */
const TEAM_WORDS: Readonly<Record<EventKind, MessageKey>> = {
  meeting: 'events.yourTeam.meeting',
  training: 'events.yourTeam.training',
  deadline: 'events.yourTeam.deadline',
  // The programme of a day stands in no file (0101_day_programme.sql).
  programme: 'events.yourTeam.other',
  other: 'events.yourTeam.other',
};

/** The words of an entry: its title, what is said under it, where it is and where more stands. */
function wordsOf(
  entry: FileEvent | SeasonDate,
  options: FileOptions,
): { summary: string; description: string; place: string | null; url: string } {
  const { locale, page } = options;
  if (isSeasonDate(entry)) {
    const summary = wordsIn(entry.title, locale);
    const season = wordsIn(entry.seasonName, locale);
    return { summary, description: season === summary ? '' : season, place: entry.place, url: '' };
  }
  if (entry.visibility === 'team' || entry.title === null) {
    const day = dayIn(entry.startsAt, entry.timeZone);
    return {
      summary: translate(locale, TEAM_WORDS[entry.kind]),
      description: translate(locale, 'events.yourTeam.text'),
      place: null,
      url:
        page === undefined || day === null
          ? ''
          : `${page}?month=${day.slice(0, 7)}#event-${entry.id}`,
    };
  }
  return {
    summary: wordsIn(entry.title, locale),
    description: entry.description === null ? '' : wordsIn(entry.description, locale),
    place: entry.place,
    url: '',
  };
}

function entryOf(entry: FileEvent | SeasonDate, options: FileOptions): CalendarEvent {
  const { summary, description, place, url } = wordsOf(entry, options);
  return {
    uid: `${isSeasonDate(entry) ? '' : 'event-'}${entry.id}@${options.host}`,
    sequence: Math.max(0, (entry.version ?? 1) - 1),
    summary,
    description,
    comment: '',
    startDate: entry.startsAt.toISOString(),
    // A moment is given with its start as its end, which the generator needs; `asAsked` takes it away again.
    endDate: entry.endsAt.toISOString(),
    allDay: entry.allDay,
    timezone: entry.timeZone,
    status: entry.cancelled ? 'CANCELLED' : 'CONFIRMED',
    classification: 'PUBLIC',
    transparency: entry.kind === 'deadline' ? 'TRANSPARENT' : 'OPAQUE',
    location: place === null ? null : { text: place },
    organizer: null,
    attendees: [],
    recurrenceRule: null,
    recurrenceExceptions: [],
    recurrenceId: '',
    alarms: [],
    categories: isSeasonDate(entry) ? [] : [translate(options.locale, `events.kind.${entry.kind}`)],
    color: '',
    priority: 0,
    url,
    attachments: [],
    relatedTo: '',
    resources: [],
    contact: '',
    created: '',
    lastModified: entry.updatedAt.toISOString(),
    dtstamp: entry.updatedAt.toISOString(),
    apple: {},
    google: {},
    microsoft: {},
    templateId: '',
    sourceFile: '',
    sourceCalendar: '',
  };
}

const LINE = '\r\n';

/** The one component of a calendar that holds no event. */
const NO_EVENT = [
  'BEGIN:VTIMEZONE',
  'TZID:UTC',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0000',
  'TZOFFSETTO:+0000',
  'TZNAME:UTC',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/**
 * The generator's file as RFC 5545 asks for it: an event whose end is its start loses the end, and a calendar without
 * an event gets its one component. Only the lines of the two properties are read: a text that is folded goes on after
 * a space, so no words of an event begin a line.
 */
function asAsked(file: string, entries: number): string {
  const lines = file.split(LINE);
  if (entries === 0) lines.splice(lines.lastIndexOf('END:VCALENDAR'), 0, ...NO_EVENT);
  let start: string | undefined;
  return lines
    .filter((line) => {
      if (line.startsWith('DTSTART')) start = line.slice('DTSTART'.length);
      return !(line.startsWith('DTEND') && line.slice('DTEND'.length) === start);
    })
    .join(LINE);
}

/** The file of `entries`, in the language and under the name of `options`. */
export function eventsFile(
  entries: readonly (FileEvent | SeasonDate)[],
  options: FileOptions,
): string {
  const file = generateICS(
    entries.map((entry) => entryOf(entry, options)),
    {
      prodId: PRODUCT,
      calendarName: options.name,
      method: 'PUBLISH',
      refreshInterval: REFRESH,
      includeAppleExtensions: false,
      includeGoogleExtensions: false,
      includeMicrosoftExtensions: false,
      stripAlarms: true,
    },
  );
  return asAsked(file, entries.length);
}

/**
 * What a link that opens nothing answers, whatever the reason: a calendar without an event, called by the
 * organisation's name, the same bytes each time. A calendar that still reads a stopped link empties itself by it.
 */
export function emptyFile(options: { host: string; organisation: string }): string {
  return eventsFile([], { locale: 'en', host: options.host, name: options.organisation });
}
