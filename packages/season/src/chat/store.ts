/**
 * What the platform's side of the chat reads and writes (docs/slices/P2-14.md), each function under the
 * context its caller opened, which the policies of 0047_chat.sql read:
 *
 * - in the person's own context: a ticket issued, the unread total, the seasons whose chat waits for a
 *   guardian's consent;
 * - under `chat-service` (`app`): a ticket redeemed;
 * - under `chat-service` (the worker): the seasons served, their rosters, what was sent, the reset requests
 *   waiting, the unread totals, the old tickets;
 * - under `chat.reset_access`: what was sent, the people the chat serves, the reset requests, a new request.
 */
import { createHash, randomBytes } from 'node:crypto';

import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import type { TeamFunction } from '../teams/input.ts';
import { ChatError } from './errors.ts';
import {
  type ChatGate,
  type ChatStaffRole,
  gateOf,
  type RosterCounts,
  type RosterRow,
  type SeasonName,
  type SeasonOfChat,
} from './roster.ts';
import type { UnreadTotal, WireFailure } from './wire.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

// --- the ticket ---------------------------------------------------------------------------------------------

/** A ticket as the frame's address carries it: 32 random bytes in base64url, without padding. */
export const TICKET_FORM = /^[A-Za-z0-9_-]{43}$/;

/** How long a ticket stands, as the table's check holds it. */
export const TICKET_SECONDS = 60;

function digestOf(ticket: string): Buffer {
  return createHash('sha256').update(ticket, 'utf8').digest();
}

/**
 * Issues a ticket for the context's person, in their own context, and gives it; the database keeps its
 * SHA-256 alone (choice 1).
 */
export async function issueTicket(client: Queryable, person: string): Promise<string> {
  if (!isId(person)) throw new ChatError('invalid');
  const ticket = randomBytes(32).toString('base64url');
  await client.query(`insert into chat_ticket (person_id, digest) values ($1, $2)`, [
    person,
    digestOf(ticket),
  ]);
  return ticket;
}

export type Redemption = { kind: 'redeemed'; person: string } | { kind: 'unknown' };

/**
 * Redeems a ticket under `chat-service`: marks it used and gives its person, once, within its 60 seconds.
 * A ticket out of form, unknown, used or past its end is `unknown`, all alike.
 */
export async function redeemTicket(client: Queryable, ticket: unknown): Promise<Redemption> {
  if (typeof ticket !== 'string' || !TICKET_FORM.test(ticket)) return { kind: 'unknown' };
  const [row] = rowsOf<{ person_id: string }>(
    await client.query(
      `update chat_ticket set used_at = now()
        where digest = $1 and used_at is null and expires_at > now()
        returning person_id`,
      [digestOf(ticket)],
    ),
  );
  return row === undefined ? { kind: 'unknown' } : { kind: 'redeemed', person: row.person_id };
}

/** Removes the tickets an hour past their end, under `chat-service` (the worker); gives how many. */
export async function sweepTickets(client: Queryable): Promise<number> {
  const result = await client.query(
    `delete from chat_ticket where expires_at < now() - interval '1 hour'`,
  );
  return (result as { rowCount?: number | null }).rowCount ?? 0;
}

// --- the person's own -----------------------------------------------------------------------------------------

/** The context's person's unread total in the chat, in their own context: 0 without a row. */
export async function ownUnread(client: Queryable): Promise<number> {
  const [row] = rowsOf<{ unread: number }>(
    await client.query(`select unread from chat_unread limit 1`),
  );
  return row?.unread ?? 0;
}

/** A season whose chat the person may not enter yet, and why. */
export interface OwnGate {
  season: string;
  slug: string;
  name: SeasonName;
  gate: Exclude<ChatGate, 'open'>;
}

/** The seasons served whose chat waits for the context's person's guardian's consent (A-24). */
export async function ownGates(client: Queryable): Promise<OwnGate[]> {
  const rows = rowsOf<{
    season: string;
    slug: string;
    name: SeasonName;
    minor: boolean;
    guardian_chat: boolean;
  }>(await client.query(`select season, slug, name, minor, guardian_chat from chat_own_gates()`));
  return rows.flatMap((row) => {
    const gate = gateOf(row.minor, row.guardian_chat);
    return gate === 'open'
      ? []
      : [{ season: row.season, slug: row.slug, name: row.name, gate: 'guardian_consent' as const }];
  });
}

// --- the worker ---------------------------------------------------------------------------------------------

/** The seasons the chat serves. */
export async function chatSeasons(client: Queryable): Promise<SeasonOfChat[]> {
  const rows = rowsOf<{
    season: string;
    slug: string;
    name: SeasonName;
    writable_until: string | null;
  }>(await client.query(`select season, slug, name, writable_until::text from chat_seasons()`));
  return rows.map((row) => ({
    season: row.season,
    slug: row.slug,
    name: row.name,
    writableUntil: row.writable_until,
  }));
}

/** The rows of a season's roster, under `chat-service`. */
export async function rosterRows(client: Queryable, season: string): Promise<RosterRow[]> {
  const rows = rowsOf<{
    person: string;
    given_name: string;
    family_name: string;
    locale: 'en' | 'ro' | 'es';
    minor: boolean;
    guardian_chat: boolean;
    team: string | null;
    team_name: string | null;
    function: TeamFunction | null;
    staff: ChatStaffRole | null;
  }>(
    await client.query(
      `select person, given_name, family_name, locale, minor, guardian_chat, team, team_name, function, staff
         from chat_roster($1)`,
      [season],
    ),
  );
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
    locale: row.locale,
    minor: row.minor,
    guardianChat: row.guardian_chat,
    team: row.team,
    teamName: row.team_name,
    function: row.function,
    staff: row.staff,
  }));
}

/** What was last sent of a season. */
export interface SentState {
  digest: string | null;
  sentAt: Date | null;
}

/** What was last sent of each season, by season. */
export async function sentStates(client: Queryable): Promise<Map<string, SentState>> {
  const rows = rowsOf<{ season_id: string; digest: string | null; sent_at: Date | null }>(
    await client.query(`select season_id, digest, sent_at from chat_roster_sync`),
  );
  return new Map(
    rows.map((row) => [row.season_id, { digest: row.digest, sentAt: row.sent_at }] as const),
  );
}

/** How long a roster the service took stands before it is sent again unchanged (choice 4). */
export const RESEND_AFTER_MS = 24 * 60 * 60 * 1000;

/** Whether a season's roster is sent: it changed, or a day went by since the service took it. */
export function needsSending(state: SentState | undefined, digest: string, now: Date): boolean {
  if (state?.digest !== digest || state.sentAt === null) return true;
  return now.getTime() - state.sentAt.getTime() >= RESEND_AFTER_MS;
}

/**
 * Writes what became of a season's roster: its counts and the moment of the try, and the digest and moment
 * the service took it, or the failure, which keeps what was taken before.
 */
export async function recordSync(
  client: Queryable,
  season: string,
  counts: RosterCounts,
  outcome: { kind: 'sent'; digest: string } | { kind: 'failed'; failure: WireFailure },
): Promise<void> {
  const sent = outcome.kind === 'sent';
  await client.query(
    `insert into chat_roster_sync
            (season_id, digest, people, conversations, closed, gated, supervised, tried_at, sent_at, failure)
     values ($1, $2, $3, $4, $5, $6, $7, now(), case when $8 then now() end, $9)
     on conflict (season_id) do update
        set people = excluded.people,
            conversations = excluded.conversations,
            closed = excluded.closed,
            gated = excluded.gated,
            supervised = excluded.supervised,
            tried_at = excluded.tried_at,
            digest = case when $8 then excluded.digest else chat_roster_sync.digest end,
            sent_at = case when $8 then excluded.sent_at else chat_roster_sync.sent_at end,
            failure = excluded.failure`,
    [
      season,
      sent ? outcome.digest : null,
      counts.people,
      counts.conversations,
      counts.closed,
      counts.gated,
      counts.supervised,
      sent,
      sent ? null : outcome.failure,
    ],
  );
}

/** A reset request waiting to be sent. */
export interface WaitingReset {
  id: string;
  person: string;
  requestedBy: string;
  requestedAt: Date;
}

/** The most requests one round sends. */
const RESETS_PER_ROUND = 20;

/** The requests waiting to be sent, the oldest first. */
export async function waitingResets(client: Queryable): Promise<WaitingReset[]> {
  const rows = rowsOf<{ id: string; person_id: string; requested_by: string; requested_at: Date }>(
    await client.query(
      `select id, person_id, requested_by, requested_at
         from chat_reset_request
        where sent_at is null and tries < 10
        order by requested_at, id
        limit $1`,
      [RESETS_PER_ROUND],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    person: row.person_id,
    requestedBy: row.requested_by,
    requestedAt: row.requested_at,
  }));
}

/** Writes what the service answered to a request: when it takes effect, or a failed try. */
export async function recordReset(
  client: Queryable,
  id: string,
  outcome: { kind: 'sent'; effectiveAt: Date } | { kind: 'failed'; failure: WireFailure },
): Promise<void> {
  if (outcome.kind === 'sent') {
    await client.query(
      `update chat_reset_request set sent_at = now(), effective_at = $2, failure = null
        where id = $1 and sent_at is null`,
      [id, outcome.effectiveAt],
    );
    return;
  }
  await client.query(
    `update chat_reset_request set failure = $2, tries = least(tries + 1, 10)
      where id = $1 and sent_at is null`,
    [id, outcome.failure],
  );
}

/**
 * Replaces the unread totals with the service's answer: a person it does not name has none. The caller
 * gives the totals of people of the rosters alone, so that every id names a person of the database.
 */
export async function replaceUnread(
  client: Queryable,
  totals: readonly UnreadTotal[],
): Promise<void> {
  const people = totals.map((total) => total.person);
  await client.query(`delete from chat_unread where not (person_id = any ($1::uuid[]))`, [people]);
  if (totals.length === 0) return;
  await client.query(
    `insert into chat_unread (person_id, unread, updated_at)
     select t.person, t.unread, now()
       from unnest($1::uuid[], $2::integer[]) as t (person, unread)
     on conflict (person_id) do update
        set unread = excluded.unread, updated_at = excluded.updated_at
      where chat_unread.unread <> excluded.unread`,
    [people, totals.map((total) => total.unread)],
  );
}

// --- the control panel ------------------------------------------------------------------------------------------

/** A season served, with what was last sent of it. */
export interface RosterState extends SeasonOfChat {
  counts: RosterCounts | null;
  triedAt: Date | null;
  sentAt: Date | null;
  failure: WireFailure | null;
}

/** The seasons the chat serves and what was last sent of each, under `chat.reset_access`. */
export async function rosterStates(client: Queryable): Promise<RosterState[]> {
  const rows = rowsOf<{
    season: string;
    slug: string;
    name: SeasonName;
    writable_until: string | null;
    people: number | null;
    conversations: number | null;
    closed: number | null;
    gated: number | null;
    supervised: number | null;
    tried_at: Date | null;
    sent_at: Date | null;
    failure: WireFailure | null;
  }>(
    await client.query(
      `select season, slug, name, writable_until::text, people, conversations, closed, gated, supervised,
              tried_at, sent_at, failure
         from chat_roster_states()`,
    ),
  );
  return rows.map((row) => ({
    season: row.season,
    slug: row.slug,
    name: row.name,
    writableUntil: row.writable_until,
    counts:
      row.tried_at === null
        ? null
        : {
            people: row.people ?? 0,
            conversations: row.conversations ?? 0,
            closed: row.closed ?? 0,
            gated: row.gated ?? 0,
            supervised: row.supervised ?? 0,
          },
    triedAt: row.tried_at,
    sentAt: row.sent_at,
    failure: row.failure,
  }));
}

/** A person the chat serves, found by name. */
export interface ChatPerson {
  person: string;
  givenName: string;
  familyName: string;
}

/** The shortest and longest search the panel takes, in characters, as `chat_people` holds them. */
export const SEARCH_LENGTH = { least: 2, most: 100 } as const;

/**
 * The people the chat serves whose name holds `query`, at most 20, under `chat.reset_access`; records the
 * read by its count. A query shorter than two characters finds no one and reads nothing.
 */
export async function searchPeople(client: Queryable, query: string): Promise<ChatPerson[]> {
  const trimmed = query.trim();
  if (trimmed.length < SEARCH_LENGTH.least || trimmed.length > SEARCH_LENGTH.most) return [];
  const rows = rowsOf<{ person: string; given_name: string; family_name: string }>(
    await client.query(`select person, given_name, family_name from chat_people($1)`, [trimmed]),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'chat.people',
    filter: { query: true },
    rowCount: rows.length,
  });
  return rows.map((row) => ({
    person: row.person,
    givenName: row.given_name,
    familyName: row.family_name,
  }));
}

/** The state of a reset request, as the panel names it. */
export type ResetState = 'waiting' | 'sent' | 'given_up';

export interface ResetRow {
  id: string;
  person: string;
  name: string;
  requestedBy: string;
  requestedAt: Date;
  state: ResetState;
  effectiveAt: Date | null;
  failure: WireFailure | null;
}

/** The state of a request from its columns: sent, given up after ten failed tries, or waiting. */
export function resetStateOf(sentAt: Date | null, tries: number): ResetState {
  if (sentAt !== null) return 'sent';
  return tries >= 10 ? 'given_up' : 'waiting';
}

/** The newest 50 reset requests, under `chat.reset_access`; records the read by its count. */
export async function listResets(client: Queryable): Promise<ResetRow[]> {
  const rows = rowsOf<{
    id: string;
    person: string;
    given_name: string;
    family_name: string;
    by_given_name: string;
    by_family_name: string;
    requested_at: Date;
    sent_at: Date | null;
    effective_at: Date | null;
    failure: WireFailure | null;
    tries: number;
  }>(await client.query(`select * from chat_resets()`));
  await recordAccess(client, { kind: 'read', subject: 'chat.resets', rowCount: rows.length });
  return rows.map((row) => ({
    id: row.id,
    person: row.person,
    name: `${row.given_name} ${row.family_name}`,
    requestedBy: `${row.by_given_name} ${row.by_family_name}`,
    requestedAt: row.requested_at,
    state: resetStateOf(row.sent_at, row.tries),
    effectiveAt: row.effective_at,
    failure: row.failure,
  }));
}

/** The constraint that holds one waiting request per person. */
const WAITING_INDEX = 'chat_reset_request_waiting';

function isWaitingConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const refusal = error as { code?: unknown; constraint?: unknown };
  return refusal.code === '23505' && refusal.constraint === WAITING_INDEX;
}

/**
 * Asks for a reset of a person's chat access, under `chat.reset_access` (CHT-12, choice 8), and records
 * the request in the audit trail. Refuses `invalid` for an id out of form, `outside_chat` for a person in
 * no roster the chat serves (or no person at all), and `waiting` when a request for them waits already.
 */
export async function requestReset(client: Queryable, person: string): Promise<string> {
  if (!isId(person)) throw new ChatError('invalid');
  const [served] = rowsOf<{ served: boolean }>(
    await client.query(`select chat_in_roster($1) as served`, [person]),
  );
  if (served?.served !== true) throw new ChatError('outside_chat');
  await client.query('savepoint chat_reset');
  let id: string | undefined;
  try {
    const [row] = rowsOf<{ id: string }>(
      await client.query(`insert into chat_reset_request (person_id) values ($1) returning id`, [
        person,
      ]),
    );
    id = row?.id;
  } catch (error) {
    await client.query('rollback to savepoint chat_reset');
    if (isWaitingConflict(error)) throw new ChatError('waiting');
    throw error;
  }
  await client.query('release savepoint chat_reset');
  if (id === undefined) throw new ChatError('invalid');
  await recordChange(client, {
    action: 'chat.reset_request',
    entity: 'person',
    entityId: person,
  });
  return id;
}
