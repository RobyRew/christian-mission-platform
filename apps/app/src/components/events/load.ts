/**
 * What the events' pages read (docs/slices/P2-07.md), each in one transaction: under `events.manage` for the
 * panel, whose rows the database gives by the reader's reach; in the person's own context for the portal's
 * calendar and calendar links; by a token's digest, under the system context `calendar-feed`, for a feed; and the
 * views of public events and of public seasons' days for the public file. The rules are `@platform/season/events/*`; nothing here decides access.
 */
import type { Actor } from '@platform/core/access/authorize';
import { withContext } from '@platform/db/context';
import {
  type EventChoices,
  eventChoices,
  type EventFilter,
  type EventRecord,
  type EventRow,
  listEvents,
  readEvent,
} from '@platform/season/events/events';
import {
  readOwnSeasonDates,
  readPublicSeasonDates,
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
import { type EventNotice, readEventNotice } from '@platform/season/events/newsletter';
import { type OwnEvent, readOwnEvents } from '@platform/season/events/portal';
import { type PublicEvent, readPublicEvents } from '@platform/season/events/public';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { DEFAULT_TIME_ZONE } from '../season-editor/values.ts';

export interface EventsPage {
  events: EventRow[];
  choices: EventChoices;
}

/** The events within the actor's reach as the filter asks, and the seasons to filter by. */
export async function loadEventsPage(
  pool: pg.Pool,
  actor: Actor,
  filter: EventFilter,
): Promise<EventsPage> {
  return asStaff(pool, actor, 'events.manage', async (client) => ({
    events: await listEvents(client, filter),
    choices: await eventChoices(client),
  }));
}

/** What a new event's form offers. */
export async function loadChoices(pool: pg.Pool, actor: Actor): Promise<EventChoices> {
  return asStaff(pool, actor, 'events.manage', (client) => eventChoices(client));
}

/** One event within reach and what its form offers; `not_found` otherwise. */
export async function loadEventPage(
  pool: pg.Pool,
  actor: Actor,
  id: string,
): Promise<{ event: EventRecord; choices: EventChoices; notice: EventNotice | null }> {
  return asStaff(pool, actor, 'events.manage', async (client) => {
    const event = await readEvent(client, id);
    return {
      event,
      choices: await eventChoices(client, event.season),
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

/** The events the person may see that touch the span, in their own context. */
export async function loadOwnCalendar(
  pool: pg.Pool,
  person: string,
  span: { from: Date; to: Date },
): Promise<OwnEvent[]> {
  return asOwn(pool, person, (client) => readOwnEvents(client, span));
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
    withSeasonDates(await readOwnEvents(client, span), await readOwnSeasonDates(client, span)),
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
