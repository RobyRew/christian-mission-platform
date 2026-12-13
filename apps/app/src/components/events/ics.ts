/**
 * Events as a calendar file (docs/slices/P2-07.md, choices 3, 5, 7 and 8), written by the released generator
 * as `components/application/calendar.ts` writes a season's dates. The file holds each event's title,
 * description, place and times in one language and nothing of the person who asks for it. A cancelled event
 * is written as cancelled, so a subscribed calendar learns of it; the id of each event is the same in every
 * file, so a second download or a refresh names the same events.
 */
import { type Locale, translate } from '@platform/i18n';
import { wordsIn } from '@platform/season/events/calendar';
import type { EventKind, Words } from '@platform/season/events/input';
import { type CalendarEvent, generateICS } from '@robyrew/ics-generator';

/** What a calendar file needs of an event. */
export interface FileEvent {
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
  /** Raised by each change; 0 where the reading gives none. */
  version?: number;
  updatedAt: Date;
}

/** The product the file names as its writer. */
const PRODUCT = '-//Christian mission platform//Events//EN';

/** How often a subscribed calendar is asked to read the feed again. */
const REFRESH = 'PT6H';

function eventOf(event: FileEvent, locale: Locale, host: string): CalendarEvent {
  const kind = translate(locale, `events.kind.${event.kind}`);
  const description = event.description === null ? '' : wordsIn(event.description, locale);
  return {
    uid: `event-${event.id}@${host}`,
    sequence: Math.max(0, (event.version ?? 1) - 1),
    summary: wordsIn(event.title, locale),
    description,
    comment: '',
    startDate: event.startsAt.toISOString(),
    // A moment is written with its start as its end: the generator needs both.
    endDate: event.endsAt.toISOString(),
    allDay: event.allDay,
    timezone: event.timeZone,
    status: event.cancelled ? 'CANCELLED' : 'CONFIRMED',
    classification: 'PUBLIC',
    transparency: event.kind === 'deadline' ? 'TRANSPARENT' : 'OPAQUE',
    location: event.place === null ? null : { text: event.place },
    organizer: null,
    attendees: [],
    recurrenceRule: null,
    recurrenceExceptions: [],
    recurrenceId: '',
    alarms: [],
    categories: [kind],
    color: '',
    priority: 0,
    url: '',
    attachments: [],
    relatedTo: '',
    resources: [],
    contact: '',
    created: '',
    lastModified: event.updatedAt.toISOString(),
    dtstamp: event.updatedAt.toISOString(),
    apple: {},
    google: {},
    microsoft: {},
    templateId: '',
    sourceFile: '',
    sourceCalendar: '',
  };
}

/**
 * The file of `events` in `locale`, named `name`; `host` is this service's, which makes each event's id. A
 * file without events is a calendar with none, which a subscribed calendar reads as empty.
 */
export function eventsFile(
  events: readonly FileEvent[],
  options: { locale: Locale; host: string; name: string },
): string {
  return generateICS(
    events.map((event) => eventOf(event, options.locale, options.host)),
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
}
