/**
 * A person's calendar links (docs/slices/P2-07.md, choice 7; docs/slices/P1-24.md, section 6; POR-05): five live ones
 * at most, each made for a kind of calendar, shown once and stopped alone in the person's own context; only the SHA-256
 * of a token is kept, with the day it was last read (`calendar_feed_token` of 0038_events.sql and
 * 0094_calendar_links.sql). A feed is read by the token alone (`calendar_feed_locale`, `calendar_feed_events`,
 * `calendar_feed_dates`), with no session, under the system context `calendar-feed`: the functions answer nothing
 * outside it, and nothing for a suspended person. Raw SQL with bound values only.
 *
 * A token is 32 random bytes written as 43 characters of base64url, as the guardian's link is.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { isLocale, type Locale } from '@platform/i18n';

import { readFeedSeasonDates, type SeasonDate } from './dates.ts';
import { EventError, refusing } from './errors.ts';
import type { Audience, EventKind, Words } from './input.ts';

/** The kinds of calendar a link is made for, as the table's check has them. */
export const CALENDARS = ['apple', 'google', 'outlook', 'other'] as const;
export type CalendarMaker = (typeof CALENDARS)[number];

export function isCalendarMaker(value: unknown): value is CalendarMaker {
  return typeof value === 'string' && (CALENDARS as readonly string[]).includes(value);
}

/** The most live links a person has: the trigger `calendar_feed_token_count` holds the same. */
export const FEED_LINKS_MOST = 5;

/** How far back a calendar file goes: 90 days, as `calendar_feed_events` does. */
export const FEED_BACK_MS = 90 * 86_400_000;

const TOKEN_BYTES = 32;
const TOKEN_LETTERS = 43;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function digest(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(bytes).digest());
}

/** A new token and the digest the database keeps of it. */
export function newFeedToken(): { token: string; hash: Uint8Array } {
  const bytes = randomBytes(TOKEN_BYTES);
  try {
    return { token: bytes.toString('base64url'), hash: digest(bytes) };
  } finally {
    bytes.fill(0);
  }
}

/**
 * The SHA-256 of a token as an address presents it, or `undefined` for anything that is not 43 characters of
 * base64url in their one canonical spelling.
 */
export function feedTokenHash(token: string): Uint8Array | undefined {
  if (typeof token !== 'string' || token.length !== TOKEN_LETTERS || !BASE64URL.test(token)) {
    return undefined;
  }
  const bytes = Buffer.from(token, 'base64url');
  try {
    if (bytes.length !== TOKEN_BYTES || bytes.toString('base64url') !== token) return undefined;
    return digest(bytes);
  } finally {
    bytes.fill(0);
  }
}

/** A live link, as its owner sees it: never its address, of which only the digest is kept. */
export interface FeedLink {
  id: string;
  madeFor: CalendarMaker;
  createdAt: Date;
  /** The day it was last read, `YYYY-MM-DD` in the organisation's zone; null when no calendar has read it. */
  lastReadOn: string | null;
}

/** The person's live links, the oldest first. */
export async function readFeedLinks(client: Queryable): Promise<FeedLink[]> {
  return rowsOf<FeedLink>(
    await client.query(
      `select id::text as id, made_for as "madeFor", created_at as "createdAt",
              last_read_on::text as "lastReadOn"
         from calendar_feed_token
        where person_id = ctx_person() and revoked_at is null
        order by created_at, id`,
    ),
  );
}

/**
 * Makes a link for a kind of calendar beside those the person has, and gives its token: the only time the token exists
 * outside the address the person keeps. `too_many` with five live ones.
 */
export async function issueFeedLink(client: Queryable, madeFor: CalendarMaker): Promise<string> {
  const { token, hash } = newFeedToken();
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into calendar_feed_token (token_hash, made_for) values ($1, $2)
         returning id::text as id`,
        [Buffer.from(hash), madeFor],
      ),
    ),
  );
  if (row === undefined) throw new EventError('not_found');
  await recordChange(client, {
    action: 'calendar_feed.issue',
    entity: 'calendar_feed_token',
    entityId: row.id,
    fields: ['token_hash', 'made_for'],
  });
  return token;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Stops one live link of the person's own and leaves the others; `not_found` for anything else. */
export async function stopFeedLink(client: Queryable, id: string): Promise<void> {
  if (!UUID.test(id)) throw new EventError('not_found');
  const [row] = rowsOf<{ id: string }>(
    await client.query(
      `update calendar_feed_token set revoked_at = now()
        where id = $1 and person_id = ctx_person() and revoked_at is null
        returning id::text as id`,
      [id],
    ),
  );
  if (row === undefined) throw new EventError('not_found');
  await recordChange(client, {
    action: 'calendar_feed.revoke',
    entity: 'calendar_feed_token',
    entityId: row.id,
    fields: ['revoked_at'],
  });
}

/** An event of a feed, with what a calendar file names of it. */
export interface FeedEvent {
  id: string;
  kind: EventKind;
  visibility: Audience;
  /** Null for an event of a team, whose words and place stay behind the sign-in, as they do in the two below. */
  title: Words | null;
  description: Words | null;
  place: string | null;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  timeZone: string;
  cancelled: boolean;
  version: number;
  updatedAt: Date;
}

/** What a link brings: the person's language, the events they may see and the days of their seasons. */
export interface Feed {
  locale: Locale;
  events: FeedEvent[];
  dates: SeasonDate[];
}

/**
 * The feed of a live token's digest, and the mark that it was read today in `zone`, the organisation's; null for a
 * digest of no live token, for a suspended person's, and outside the system context `calendar-feed`, which the caller
 * sets on `client`: the token is the key.
 */
export async function readFeed(
  client: Queryable,
  hash: Uint8Array,
  options: { zone: string; now: Date },
): Promise<Feed | null> {
  if (!(hash instanceof Uint8Array) || hash.length !== 32) return null;
  const key = Buffer.from(hash);
  const [owner] = rowsOf<{ locale: string | null }>(
    await client.query(`select calendar_feed_locale($1) as locale`, [key]),
  );
  if (owner?.locale === null || owner?.locale === undefined) return null;
  const events = rowsOf<FeedEvent>(
    await client.query(
      `select id::text as id, kind, visibility, title, description, place, starts_at as "startsAt",
              ends_at as "endsAt", all_day as "allDay", time_zone as "timeZone", cancelled, version,
              updated_at as "updatedAt"
         from calendar_feed_events($1)`,
      [key],
    ),
  );
  const dates = await readFeedSeasonDates(client, hash, {
    from: new Date(options.now.getTime() - FEED_BACK_MS),
    to: null,
  });
  await client.query(`select calendar_feed_mark($1, $2)`, [key, options.zone]);
  return { locale: isLocale(owner.locale) ? owner.locale : 'en', events, dates };
}
