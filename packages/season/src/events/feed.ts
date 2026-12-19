/**
 * A person's feed link (docs/slices/P2-07.md, choice 7; POR-05): one live link a person, made, shown once and
 * revoked in their own context; only the SHA-256 of its token is kept (`calendar_feed_token` of
 * 0038_events.sql). A feed is read by the token alone (`calendar_feed_locale`, `calendar_feed_events`), with
 * no session, under the system context `calendar-feed`: the two functions answer nothing outside it, and
 * nothing for a suspended person (0072_feed_suspension.sql). Raw SQL with bound values only.
 *
 * A token is 32 random bytes written as 43 characters of base64url, as the guardian's link is.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { isLocale, type Locale } from '@platform/i18n';

import { EventError } from './errors.ts';
import type { EventKind, Words } from './input.ts';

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

/** The person's live link: when it was made; null without one. */
export async function readFeedLink(client: Queryable): Promise<{ createdAt: Date } | null> {
  const [row] = rowsOf<{ createdAt: Date }>(
    await client.query(
      `select created_at as "createdAt" from calendar_feed_token
        where person_id = ctx_person() and revoked_at is null`,
    ),
  );
  return row ?? null;
}

/** Revokes the person's live link; whether there was one. */
async function revokeLive(client: Queryable): Promise<boolean> {
  const [row] = rowsOf<{ id: string }>(
    await client.query(
      `update calendar_feed_token set revoked_at = now()
        where person_id = ctx_person() and revoked_at is null
        returning id::text as id`,
    ),
  );
  if (row === undefined) return false;
  await recordChange(client, {
    action: 'calendar_feed.revoke',
    entity: 'calendar_feed_token',
    entityId: row.id,
    fields: ['revoked_at'],
  });
  return true;
}

/**
 * Makes the person's link, revoking the one before, and gives its token: the only time the token exists
 * outside the address the person keeps.
 */
export async function issueFeedLink(client: Queryable): Promise<string> {
  await revokeLive(client);
  const { token, hash } = newFeedToken();
  const [row] = rowsOf<{ id: string }>(
    await client.query(
      `insert into calendar_feed_token (token_hash) values ($1) returning id::text as id`,
      [Buffer.from(hash)],
    ),
  );
  if (row === undefined) throw new EventError('not_found');
  await recordChange(client, {
    action: 'calendar_feed.issue',
    entity: 'calendar_feed_token',
    entityId: row.id,
    fields: ['token_hash'],
  });
  return token;
}

/** Revokes the person's live link; `not_found` without one. */
export async function revokeFeedLink(client: Queryable): Promise<void> {
  if (!(await revokeLive(client))) throw new EventError('not_found');
}

/** An event of a feed, with what a calendar file names of it. */
export interface FeedEvent {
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
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The feed of a live token's digest: the person's language and their events; null for a digest of no live
 * token, for a suspended person's, and outside the system context `calendar-feed`, which the caller sets on
 * `client`: the token is the key.
 */
export async function readFeed(
  client: Queryable,
  hash: Uint8Array,
): Promise<{ locale: Locale; events: FeedEvent[] } | null> {
  if (!(hash instanceof Uint8Array) || hash.length !== 32) return null;
  const key = Buffer.from(hash);
  const [owner] = rowsOf<{ locale: string | null }>(
    await client.query(`select calendar_feed_locale($1) as locale`, [key]),
  );
  if (owner?.locale === null || owner?.locale === undefined) return null;
  const events = rowsOf<FeedEvent>(
    await client.query(
      `select id::text as id, kind, title, description, place, starts_at as "startsAt", ends_at as "endsAt",
              all_day as "allDay", time_zone as "timeZone", cancelled, version, created_at as "createdAt",
              updated_at as "updatedAt"
         from calendar_feed_events($1)`,
      [key],
    ),
  );
  return { locale: isLocale(owner.locale) ? owner.locale : 'en', events };
}
