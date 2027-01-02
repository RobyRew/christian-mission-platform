/**
 * The season's own days as entries of a calendar (docs/slices/P1-24.md, section 6): the last day to apply, the answers,
 * the training day, the hour the teams open, the season itself, the look back, the days for the contribution and the
 * travel details. Which of them are a person's is decided once, in `season_dates_for` of 0094_calendar_links.sql: their
 * calendar in the app reads it through `own_season_dates` and their link through `calendar_feed_dates`, by the one
 * query below, so that the two hold the same. The public file reads the seasons the site shows, without the hour
 * of the teams. Raw SQL with bound values only.
 *
 * An entry is an event of this package with its title made here, in every language; its id is made of the season and
 * of the day's own name, which never changes, so that a day that moves stays the same entry in every calendar.
 */
import type { Queryable } from '@platform/db/context';
import { type MessageKey, translate } from '@platform/i18n';

import { type CalendarEvent, eventDays } from './calendar.ts';
import type { Audience, EventKind, Words } from './input.ts';

/** The name of a day in the ids of the calendar files, which does not change. */
export type SeasonDateKey =
  | 'registration-open'
  | 'registration-close'
  | 'answers'
  | 'training'
  | 'teams'
  | 'mission'
  | 'evaluation'
  | 'contribution'
  | 'travel';

/** A day of a season as an entry of a calendar. */
export interface SeasonDate extends CalendarEvent {
  date: SeasonDateKey;
  /** The season's name: what the entry is told with where its title does not say it. */
  seasonName: Words;
  version: number;
  updatedAt: Date;
}

/** Whether an entry of a calendar is a day of a season, and no event somebody wrote. */
export function isSeasonDate<E extends object>(entry: E): entry is E & SeasonDate {
  return 'date' in entry;
}

/** What each day is: its kind, and its name; the season itself is called by its own. */
const DATES: Readonly<Record<SeasonDateKey, { kind: EventKind; title?: MessageKey }>> = {
  'registration-open': { kind: 'other', title: 'mission.date.registrationOpens' },
  'registration-close': { kind: 'deadline', title: 'applicationPage.dates.close' },
  answers: { kind: 'deadline', title: 'mission.date.answersBy' },
  training: { kind: 'training', title: 'applicationPage.dates.training' },
  teams: { kind: 'other', title: 'events.date.teams' },
  mission: { kind: 'other' },
  evaluation: { kind: 'meeting', title: 'mission.date.evaluationDay' },
  contribution: { kind: 'deadline', title: 'events.date.contribution' },
  travel: { kind: 'deadline', title: 'events.date.travel' },
};

/**
 * A row for each day that is set: whole days from midnight to the midnight after the last one, in the season's zone; the
 * training at its hour when it has one, which ends at no hour anybody said; the teams at their moment.
 */
function datesOf(source: string, own: boolean): string {
  const day = (key: SeasonDateKey, first: string, last = first): string =>
    `('${key}', d.${first}::timestamp at time zone d.time_zone,
      (coalesce(d.${last}, d.${first}) + 1)::timestamp at time zone d.time_zone, true,
      null::text, d.version, d.updated_at)`;
  const days = [
    ...(own ? [] : [day('registration-open', 'registration_opens_on')]),
    day('registration-close', 'registration_closes_on'),
    day('answers', 'answers_on'),
    `('training',
      (d.training_day + coalesce(d.training_hour, time '00:00')) at time zone d.time_zone,
      case when d.training_hour is null then (d.training_day + 1)::timestamp at time zone d.time_zone
           else (d.training_day + d.training_hour) at time zone d.time_zone end,
      d.training_hour is null, nullif(concat_ws(', ', d.training_venue, d.training_address), ''),
      d.version, d.updated_at)`,
    day('mission', 'starts_on', 'ends_on'),
    day('evaluation', 'evaluation_day'),
    day('contribution', 'contribution_due_on'),
    day('travel', 'travel_due_on'),
    ...(own
      ? [
          `('teams', d.teams_open_at, d.teams_open_at, false, null::text, d.teams_version,
      d.teams_updated_at)`,
        ]
      : []),
  ];
  return `select d.season::text as season, d.name, d.time_zone as "timeZone", v.date, v.starts_at as "startsAt",
       v.ends_at as "endsAt", v.all_day as "allDay", v.place, v.version, v.updated_at as "updatedAt"
  from ${source} d
 cross join lateral (values
    ${days.join(',\n    ')}
  ) as v (date, starts_at, ends_at, all_day, place, version, updated_at)
 where v.starts_at is not null`;
}

const TOUCHING = `
   and ($1::timestamptz is null or v.ends_at >= $1::timestamptz)
   and ($2::timestamptz is null or v.starts_at < $2::timestamptz)
 order by v.starts_at, d.season, v.date`;

interface DateRow {
  season: string;
  name: Words;
  timeZone: string;
  date: SeasonDateKey;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  place: string | null;
  version: number;
  updatedAt: Date;
}

/** The days that touch the span, soonest first. */
export interface DateSpan {
  from: Date | null;
  to: Date | null;
}

function titleOf(key: SeasonDateKey, season: Words): Words {
  const { title } = DATES[key];
  return title === undefined
    ? season
    : { en: translate('en', title), ro: translate('ro', title), es: translate('es', title) };
}

function entryOf(row: DateRow): SeasonDate {
  const { season, name, ...rest } = row;
  return {
    ...rest,
    id: `season-${season}-${row.date}`,
    kind: DATES[row.date].kind,
    title: titleOf(row.date, name),
    description: null,
    cancelled: false,
    seasonName: name,
    regionName: null,
  };
}

async function read(client: Queryable, text: string, values: unknown[]): Promise<SeasonDate[]> {
  return ((await client.query(text, values)) as { rows: DateRow[] }).rows.map(entryOf);
}

/** The days of the seasons the person of the context has to do with. */
export async function readOwnSeasonDates(client: Queryable, span: DateSpan): Promise<SeasonDate[]> {
  return read(client, datesOf('own_season_dates()', true) + TOUCHING, [span.from, span.to]);
}

/** The same of the person of a live link, under the system context `calendar-feed`. */
export async function readFeedSeasonDates(
  client: Queryable,
  hash: Uint8Array,
  span: DateSpan,
): Promise<SeasonDate[]> {
  return read(client, datesOf('calendar_feed_dates($3)', true) + TOUCHING, [
    span.from,
    span.to,
    Buffer.from(hash),
  ]);
}

/**
 * The days of one season as its office reads them, whatever its state: the season's own row, which every staff context
 * reads. The hour the teams open is not among them: it is told on the page of the teams.
 */
export async function readSeasonDays(
  client: Queryable,
  season: string,
  span: DateSpan,
): Promise<SeasonDate[]> {
  return read(
    client,
    datesOf('(select s.*, s.id as season from season s where s.id = $3::uuid)', false) + TOUCHING,
    [span.from, span.to, season],
  );
}

/** The days of the seasons the public site shows, for the public file of `app`. */
export async function readPublicSeasonDates(
  client: Queryable,
  span: DateSpan,
): Promise<SeasonDate[]> {
  return read(client, datesOf('season_dates_public', false) + TOUCHING, [span.from, span.to]);
}

/** What decides whether an event is the season's training day written once more. */
type Mate = Pick<
  CalendarEvent,
  'id' | 'kind' | 'cancelled' | 'startsAt' | 'endsAt' | 'allDay' | 'timeZone'
> & { visibility?: Audience };

/**
 * The events and the days of the seasons as one calendar, soonest first. Staff often write the training day as an event
 * too, with its place and its hours: where such an event is for the whole season on that day, it stands alone.
 */
export function withSeasonDates<E extends Mate>(
  events: readonly E[],
  dates: readonly SeasonDate[],
): (E | SeasonDate)[] {
  const trainings = new Set(
    events
      .filter(
        ({ kind, cancelled, visibility = 'public' }) =>
          kind === 'training' && !cancelled && (visibility === 'public' || visibility === 'season'),
      )
      .map((event) => eventDays(event)[0]),
  );
  const own = dates.filter(
    (entry) => entry.date !== 'training' || !trainings.has(eventDays(entry)[0]),
  );
  return [...events, ...own].sort(
    (one, other) =>
      one.startsAt.getTime() - other.startsAt.getTime() || (one.id < other.id ? -1 : 1),
  );
}
