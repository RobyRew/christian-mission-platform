/**
 * The season's dates as a calendar file (docs/slices/P1-12.md, part 3, ruling 49), written by the released
 * generator. The file holds the season's name and its days and nothing of the person who asks for it, so it
 * is the same file for everyone who reads it in one language.
 */
import { seasonText } from '@platform/apply/application';
import { type Locale, translate } from '@platform/i18n';
import { type CalendarEvent, generateICS } from '@robyrew/ics-generator';

import type { ApplySeason } from '../apply/season.ts';

import { type SeasonDate, seasonDates } from './days.ts';

/** The product the file names as its writer. */
const PRODUCT = '-//Christian mission platform//Season dates//EN';

/** Midnight UTC of the day after `day` (`YYYY-MM-DD`): an all-day event ends before it. */
function dayAfter(day: string): string {
  const at = new Date(`${day}T00:00:00.000Z`);
  at.setUTCDate(at.getUTCDate() + 1);
  return at.toISOString();
}

/**
 * One date as an all-day event. Its days are written as days, so the zone named here only reads them back
 * from the two moments and is not in the file. The id is made of the season, the date's own name and the
 * host of this service: a second download names the same event, whose days may have moved since.
 */
function eventOf(
  season: ApplySeason,
  date: SeasonDate,
  locale: Locale,
  host: string,
): CalendarEvent {
  return {
    uid: `season-${season.id}-${date.key}@${host}`,
    sequence: 0,
    summary: translate(locale, 'applicationPage.dates.event', {
      season: seasonText(season.name, locale),
      event: translate(locale, date.label),
    }),
    description: '',
    comment: '',
    startDate: `${date.from}T00:00:00.000Z`,
    endDate: dayAfter(date.to),
    allDay: true,
    timezone: 'UTC',
    status: 'CONFIRMED',
    classification: 'PUBLIC',
    // The last day of the registration takes no time of the day it falls on; the other dates do.
    transparency: date.key === 'registration-close' ? 'TRANSPARENT' : 'OPAQUE',
    location: null,
    organizer: null,
    attendees: [],
    recurrenceRule: null,
    recurrenceExceptions: [],
    recurrenceId: '',
    alarms: [],
    categories: [],
    color: '',
    priority: 0,
    url: '',
    attachments: [],
    relatedTo: '',
    resources: [],
    contact: '',
    created: '',
    lastModified: '',
    dtstamp: '',
    apple: {},
    google: {},
    microsoft: {},
    templateId: '',
    sourceFile: '',
    sourceCalendar: '',
  };
}

/** The file, or `undefined` for a season with no date set: a calendar holds one event at least. */
export function seasonCalendar(
  season: ApplySeason,
  locale: Locale,
  host: string,
): string | undefined {
  const dates = seasonDates(season);
  if (dates.length === 0) return undefined;
  return generateICS(
    dates.map((date) => eventOf(season, date, locale, host)),
    {
      prodId: PRODUCT,
      calendarName: seasonText(season.name, locale),
      method: 'PUBLISH',
      includeAppleExtensions: false,
      includeGoogleExtensions: false,
      includeMicrosoftExtensions: false,
    },
  );
}

/** The file's name, from the season's slug, whose letters a header carries as they are. */
export function calendarFileName(season: Pick<ApplySeason, 'slug'>): string {
  return `${season.slug}.ics`;
}
