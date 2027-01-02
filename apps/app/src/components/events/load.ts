/**
 * What the events' pages read (docs/slices/P2-07.md), each in one transaction: under `events.manage` for the
 * panel, whose rows the database gives by the reader's reach; in the person's own context for the portal's
 * calendar and calendar links; by a token's digest, under the system context `calendar-feed`, for a feed; and the
 * views of public events and of public seasons' days for the public file. The rules are `@platform/season/events/*`; nothing here decides access.
 */
import { type Actor, authorize, isPlain, plainContext } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import { type ArrivalCount, countArrivals } from '@platform/season/events/arrivals';
import {
  type EventChoices,
  eventChoices,
  type EventRecord,
  type EventRow,
  listCalendar,
  readEvent,
} from '@platform/season/events/events';
import {
  readOwnSeasonDates,
  readPublicSeasonDates,
  readSeasonDays,
  type SeasonDate,
  withSeasonDates,
} from '@platform/season/events/dates';
import {
  type Feed,
  FEED_BACK_MS,
  type FeedLink,
  readFeed,
  readFeedLinks,
} from '@platform/season/events/feed';
import type { Audience } from '@platform/season/events/input';
import { type EventNotice, readEventNotice } from '@platform/season/events/newsletter';
import { type OwnEvent, readOwnEvents } from '@platform/season/events/portal';
import { programmeDays } from '@platform/season/events/programme';
import { type PublicEvent, readPublicEvents } from '@platform/season/events/public';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

import { seenEvent } from './office.ts';

/** A span of moments; without an end, whatever comes after. */
interface Span {
  from: Date;
  to: Date | null;
}

/** The office's calendar of a season: the month drawn, and the days of its list. */
export interface OfficeCalendar {
  /** The events and the season's own days that touch the month. */
  month: (EventRow | SeasonDate)[];
  /** Those that touch the days of the list. */
  list: (EventRow | SeasonDate)[];
  choices: FormChoices;
  /** The days that have a programme, with how many things each holds. */
  programmes: { day: string; count: number }[];
}

/** Where a span without an end stops for a reader who asks for one: the last day an event may be on. */
const LAST_MOMENT = new Date('9999-12-31T23:59:59Z');

/**
 * What whoever keeps the events of a season or of a region alone sees beside those: the events of their own calendar
 * that are of the season in hand or of none, by the rule of who sees an event. Nothing for whoever keeps them all.
 */
async function seenBeside(
  pool: pg.Pool,
  actor: Actor,
  season: string | null,
  spans: readonly Span[],
): Promise<OwnEvent[][]> {
  if (plainContext(actor, 'events.manage').permissions.length > 0) return spans.map(() => []);
  return asOwn(pool, actor.person, async (client) => {
    const read: OwnEvent[][] = [];
    for (const { from, to } of spans) {
      const events = await readOwnEvents(client, { from, to: to ?? LAST_MOMENT });
      read.push(withoutProgramme(events).filter((event) => (event.season ?? season) === season));
    }
    return read;
  });
}

/** Every answer to whom an event is for, from those who come to everybody. */
const EVERY_AUDIENCE: readonly Audience[] = ['season', 'team', 'region', 'role', 'public'];

/** What a form of an event offers its reader. */
export interface FormChoices extends EventChoices {
  audiences: readonly Audience[];
}

/**
 * What the form offers within the actor's reach, as `event_in_reach` of 0038_events.sql draws it: whoever keeps the events
 * of a region writes for its people, or for everybody in its name, and whoever keeps those of a season writes in that
 * season. Any other answer would be refused once it is posted.
 */
export function choicesOf(
  actor: Actor,
  choices: EventChoices,
  keep: string | null = null,
): FormChoices {
  const { permissions, seasons, regions } = plainContext(actor, 'events.manage');
  if (permissions.length === 0 && seasons.length === 0) {
    return {
      ...choices,
      regions: choices.regions.filter(({ id }) => regions.includes(id)),
      audiences: ['region', 'public'],
    };
  }
  const inAll = permissions.length > 0 || regions.length > 0;
  return {
    ...choices,
    seasons: inAll
      ? choices.seasons
      : choices.seasons.filter(({ id }) => id === keep || seasons.includes(id)),
    audiences: EVERY_AUDIENCE,
  };
}

/**
 * The events of `season` within the actor's reach, those of no season, and the season's own days, for the two spans;
 * without a season the events of none alone. What the actor sees and does not keep is among them (`seenBeside`). An
 * event for the training day of the whole season stands for that date, as in everybody's own calendar.
 */
export async function loadOfficeCalendar(
  pool: pg.Pool,
  actor: Actor,
  { season, month, list }: { season: string | null; month: Span; list: Span },
): Promise<OfficeCalendar> {
  const [monthSeen = [], listSeen = []] = await seenBeside(pool, actor, season, [month, list]);
  return asStaff(pool, actor, 'events.manage', async (client) => {
    const read = async (
      span: Span,
      seen: readonly OwnEvent[],
    ): Promise<(EventRow | SeasonDate)[]> => {
      const kept = await listCalendar(client, { season, ...span });
      const ids = new Set(kept.map(({ id }) => id));
      return withSeasonDates(
        [...kept, ...seen.filter(({ id }) => !ids.has(id)).map(seenEvent)],
        season === null ? [] : await readSeasonDays(client, season, span),
      );
    };
    return {
      month: await read(month, monthSeen),
      list: await read(list, listSeen),
      choices: choicesOf(actor, await eventChoices(client, season)),
      programmes: season === null ? [] : await programmeDays(client, season),
    };
  });
}

/**
 * How many arrive on the days `from` to `to`, for whoever reads the applications of the season; none for anybody
 * else.
 */
export async function loadArrivalCounts(
  pool: pg.Pool,
  actor: Actor,
  span: { season: string; from: string; to: string },
): Promise<ArrivalCount[]> {
  if (!isPlain(authorize(actor, 'applications.read', { season: span.season }))) return [];
  return asStaff(pool, actor, 'applications.read', (client) => countArrivals(client, span));
}

/** One event within reach and what its form offers; `not_found` otherwise. */
export async function loadEventPage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<{ event: EventRecord; choices: FormChoices; notice: EventNotice | null }> {
  return asStaff(pool, actor, 'events.manage', async (client) => {
    const event = await readEvent(client, id);
    return {
      event,
      choices: choicesOf(actor, await eventChoices(client, event.season), event.season),
      // The newsletter's notice of a public event (docs/slices/P4-07.md, choice 9).
      notice: event.visibility === 'public' ? await readEventNotice(client, id) : null,
    };
  });
}

/**
 * Whether the page offers to tell the newsletter's subscribers of the event: a public one, not cancelled and
 * not begun, not told yet. The database decides again when it is asked, the season's state with it.
 */
export function offersNotice(
  event: Pick<EventRecord, 'visibility' | 'cancelled' | 'startsAt'>,
  notice: EventNotice | null,
  now: Date = new Date(),
): boolean {
  return (
    event.visibility === 'public' &&
    !event.cancelled &&
    event.startsAt.getTime() > now.getTime() &&
    notice === null
  );
}

/** The events without the programme of the days, which is the day at camp's (docs/slices/P1-22.md, question 7). */
function withoutProgramme(events: OwnEvent[]): OwnEvent[] {
  return events.filter((event) => event.kind !== 'programme');
}

/**
 * The events the person may see that touch the span, in their own context; with `programme` the things of their days
 * too, which the day at camp says and no other list of dates does.
 */
export async function loadOwnCalendar(
  pool: pg.Pool,
  person: string,
  span: { from: Date; to: Date },
  { programme = false }: { programme?: boolean } = {},
): Promise<OwnEvent[]> {
  const events = await asOwn(pool, person, (client) => readOwnEvents(client, span));
  return programme ? events : withoutProgramme(events);
}

/**
 * The whole calendar of the person where it touches the span: those events and the days of their seasons, by the same
 * two rules as their link. Today and My trip draw the days of the season themselves and read the events alone.
 */
export async function loadCalendarPage(
  pool: pg.Pool,
  person: string,
  span: { from: Date; to: Date },
): Promise<(OwnEvent | SeasonDate)[]> {
  return asOwn(pool, person, async (client) =>
    withSeasonDates(
      withoutProgramme(await readOwnEvents(client, span)),
      await readOwnSeasonDates(client, span),
    ),
  );
}

/** The person's live calendar links, in their own context, the oldest first. */
export async function loadFeedLinks(pool: pg.Pool, person: string): Promise<FeedLink[]> {
  return asOwn(pool, person, (client) => readFeedLinks(client));
}

/**
 * The feed of a token's digest, read under the system context `calendar-feed`, which the feed's functions
 * ask for (the hardening review H5, P2-07.3), and marked as read today; null for no live token.
 */
export async function loadFeed(
  pool: pg.Pool,
  hash: Uint8Array,
  now: Date = new Date(),
): Promise<Feed | null> {
  return withContext(pool, { system: 'calendar-feed' }, (client) =>
    readFeed(client, hash, { zone: DEFAULT_TIME_ZONE, now }),
  );
}

/** The public events and the days of the public seasons, from 90 days back, for the public file. */
export async function loadPublicFile(
  pool: pg.Pool,
  now: Date,
): Promise<{ events: PublicEvent[]; dates: SeasonDate[] }> {
  const span = { from: new Date(now.getTime() - FEED_BACK_MS), to: null };
  return {
    events: await readPublicEvents(pool, span),
    dates: await readPublicSeasonDates(pool, span),
  };
}
