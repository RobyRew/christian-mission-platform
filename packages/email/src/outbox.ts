/**
 * The outbox (docs/slices/P0-08.md, migrations/0010_email.sql): a message is written into `email_outbox`
 * as it will be sent, by the code that causes it, and the worker's mail lane sends it later.
 *
 * `enqueue` is called by that code inside its own context: the database takes who queued the message from
 * the context, and `app_rw` may insert but read nothing back, so the id is made here. The lane's statements
 * run under the system context `mail-delivery`, on the client `withContext` gives, with the lane's clock
 * `now` in place of the database's, so that a test sets the time. No statement here carries a caller's
 * value in its text: every such value is bound.
 */
import { createHmac, randomUUID } from 'node:crypto';

import type { Queryable } from '@platform/db/context';

import { EmailError } from './errors.ts';
import { parseQueuedMessage, PRIORITIES, type Priority, type QueuedMessage } from './message.ts';
import { TEMPLATES } from './templates/catalogue.ts';

// --- constants (decisions 7, 8 and 12) ---------------------------------------------------------------

/** Minutes before the next attempt after attempts 1 to 5, each with up to a tenth more at random. */
export const RETRY_MINUTES = [1, 5, 15, 60, 240] as const;
/** After this many attempts a message that has not gone is `failed`. The table holds the same bound. */
export const MAX_ATTEMPTS = 6;
/** How long a claim holds a row in `sending` before another step may take it again. */
export const LEASE_SECONDS = 300;
/** The most rows one step claims. */
export const BATCH = 20;
/** The most messages to one address in 24 hours; a row over it is `limited`. */
export const RECIPIENT_DAILY_LIMIT = 20;

/**
 * The key of the session lock a step of the lane holds from its first statement to its last
 * (docs/slices/P0-08.md, "After the review", ruling 2), so that one step runs at a time on a database:
 * two steps at once would each count the day's sends and an address's sends without the other's, and
 * pass the daily budget and the per-recipient limit between them. Different from the other advisory locks
 * of the repository (the migration runner, the seed, the public store of media, the local bootstrap); the
 * number has no meaning of its own.
 */
export const LANE_LOCK = '6157230841';

/** The bytes of `MAIL_ADDRESS_SECRET` and of a recipient's key (migrations/0022_mail_c3_recipient.sql). */
export const ADDRESS_KEY_BYTES = 32;

/** The class of a row's recipient: `C3` for a guardian's address (docs/slices/P1-12.md, decision 21). */
export type RecipientClass = 'C2' | 'C3';

/** What `enqueue` takes beside the message. */
export interface EnqueueOptions {
  /**
   * `MAIL_ADDRESS_SECRET`, 32 bytes: the key of a message to a C3 address is the HMAC of its address under
   * it. Without it, or with any other length, such a message is refused.
   */
  addressSecret?: Uint8Array | undefined;
  /**
   * The act the message tells of, when it can be taken back (migrations/0085_answer_undone.sql). The database
   * then sets the message's earliest hour 30 seconds later, and whoever undoes the act recalls it meanwhile.
   */
  act?: string | undefined;
}

/** Whether `secret` is a secret for addresses: 32 bytes. */
export function isAddressSecret(secret: unknown): secret is Uint8Array {
  return secret instanceof Uint8Array && secret.length === ADDRESS_KEY_BYTES;
}

/**
 * The key of an address (docs/slices/P1-12.md, decision 21): HMAC-SHA256 of the address, trimmed and in
 * lower case, under `secret`. The same address gives the same 32 bytes, and the bytes give no address
 * back, so the per-recipient limit and the suppression check compare it where the address is gone. A
 * secret of another length is a `RangeError` that names neither the secret nor the address.
 */
export function addressKey(secret: Uint8Array, address: string): Buffer {
  if (!isAddressSecret(secret)) throw new RangeError('The secret for addresses is not 32 bytes');
  return createHmac('sha256', secret).update(address.trim().toLowerCase()).digest();
}

/** The final states a claimed row is put in by `markFinal`; `sent` has `markSent`. */
export type FinalState = 'failed' | 'suppressed' | 'limited' | 'bounced';

/** A row the lane claimed: the message as it is to be sent, and the attempt this claim counted. */
export interface ClaimedRow {
  id: string;
  priority: Priority;
  kind: string;
  recipient: string;
  replyTo: string | undefined;
  subject: string;
  text: string;
  html: string;
  listUnsubscribe: string | undefined;
  /** The attempts made with this one, which the claim counted. */
  attempts: number;
  /** `C3` for a message to a guardian's address, whose row loses its address at its final state. */
  recipientClass: RecipientClass;
  /** The key of the address, written with a C3 row; `undefined` for a C2 row. */
  recipientKey: Buffer | undefined;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The number of rows a statement changed, as the driver reports it. */
function countOf(result: unknown): number {
  const { rowCount } = result as { rowCount?: number | null };
  return typeof rowCount === 'number' ? rowCount : 0;
}

const PRIORITY_NAMES = new Map<number, Priority>(
  (Object.entries(PRIORITIES) as [Priority, number][]).map(([name, value]) => [value, name]),
);

function priorityName(value: number): Priority {
  // The table holds 0, 1 or 2 only (its check), each of which has a name.
  return PRIORITY_NAMES.get(value) ?? 'transactional';
}

// --- queueing -----------------------------------------------------------------------------------------

/** The kind of an invitation to a season that goes to a parent (invitation.ts), whose address is C3. */
export const GUARDIAN_INVITATION = 'season.invitation_guardian';

/**
 * The class of a kind's recipient: `C3` for a key of the catalogue marked so and for the invitation of a parent, `C2` for
 * any other kind.
 */
export function recipientClassOf(kind: string): RecipientClass {
  if (kind === GUARDIAN_INVITATION) return 'C3';
  if (!Object.hasOwn(TEMPLATES, kind)) return 'C2';
  return TEMPLATES[kind as keyof typeof TEMPLATES].recipient;
}

/**
 * Writes a message into the outbox and returns its id. It parses the message first, so a message out of
 * form throws `EmailError('invalid', <field>)` before anything is sent to the database.
 *
 * A message whose kind is a key of the catalogue marked as going to a C3 address (a guardian's) is written
 * with `recipient_class = 'C3'` and `recipient_key`, the key of its address under `options.addressSecret`
 * (docs/slices/P1-12.md, decision 21): the database then empties its address at its final state, and the
 * lane counts it by the key. Without the secret it is `EmailError('invalid', 'recipient')` before any
 * statement, whatever built the message (docs/slices/P1-14.md, decision 27 and the review's ruling 6):
 * `renderDefault` gives such a message without passing `sendTemplate`. Any other message is written as a
 * C2 row, with neither column named.
 *
 * It is called on the client `withContext` gives: the row records that context (`queued_by_person` or
 * `queued_by_system`, which no service can name). Outside a context, or under `mail-delivery` or
 * `mail-webhook`, the database refuses the row. The insert has no `returning`: `app_rw` reads nothing of
 * the outbox.
 *
 * With `options.act` the row names the act that caused it. How long it then waits is the database's to say
 * and not the caller's: no service holds a right to the hour. Only a C2 message takes one.
 */
export async function enqueue(
  client: Queryable,
  message: QueuedMessage,
  options: EnqueueOptions = {},
): Promise<string> {
  const parsed = parseQueuedMessage(message);
  const id = randomUUID();
  const values = [
    id,
    PRIORITIES[parsed.priority],
    parsed.kind,
    parsed.recipient,
    parsed.locale,
    parsed.replyTo ?? null,
    parsed.subject,
    parsed.text,
    parsed.html,
    parsed.listUnsubscribe ?? null,
  ];
  if (recipientClassOf(parsed.kind) === 'C3') {
    const secret = options.addressSecret;
    if (!isAddressSecret(secret)) throw new EmailError('invalid', 'recipient');
    if (options.act !== undefined) throw new EmailError('invalid', 'act');
    await client.query(
      `insert into email_outbox
         (id, priority, kind, recipient, locale, reply_to, subject, body_text, body_html, list_unsubscribe,
          recipient_class, recipient_key)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'C3', $11::bytea)`,
      [...values, addressKey(secret, parsed.recipient)],
    );
    return id;
  }
  if (options.act !== undefined) {
    await client.query(
      `insert into email_outbox
         (id, priority, kind, recipient, locale, reply_to, subject, body_text, body_html, list_unsubscribe, act)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::uuid)`,
      [...values, options.act],
    );
    return id;
  }
  await client.query(
    `insert into email_outbox
       (id, priority, kind, recipient, locale, reply_to, subject, body_text, body_html, list_unsubscribe)
     values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    values,
  );
  return id;
}

// --- arithmetic of the lane ---------------------------------------------------------------------------

/**
 * When a message is tried again after `attempts` attempts (decision 8): 1, 5, 15, 60 or 240 minutes after
 * attempts 1 to 5, each with up to a tenth more from `random` (a value from 0 to 1). `undefined` once
 * `attempts` reaches `MAX_ATTEMPTS`: the message is then `failed`.
 */
export function nextAttemptAt(
  attempts: number,
  now: Date,
  random: () => number = Math.random,
): Date | undefined {
  if (attempts >= MAX_ATTEMPTS) return undefined;
  // An attempt is counted when its row is claimed, so a retry follows attempt 1 at the earliest.
  const index = Math.min(Math.max(Math.floor(attempts), 1), RETRY_MINUTES.length) - 1;
  const minutes = RETRY_MINUTES[index] ?? RETRY_MINUTES[0];
  const share = Math.min(Math.max(random(), 0), 1);
  return new Date(now.getTime() + minutes * 60_000 * (1 + share / 10));
}

/**
 * How many messages a step may still claim today (decision 13): the cap less the reserve kept for the
 * identity provider's sign-in codes less the messages sent since 00:00 UTC. `Infinity` without a cap; never
 * below 0.
 */
export function budgetLeft(sentToday: number, cap: number | undefined, reserve: number): number {
  if (cap === undefined) return Infinity;
  return Math.max(0, cap - reserve - sentToday);
}

// --- the lane's lock ----------------------------------------------------------------------------------

/**
 * Tries the lane's lock (`pg_try_advisory_lock`) on `client`, a connection the step keeps for itself and
 * runs nothing else on, outside any transaction: the lock is the session's, so it lasts until
 * `unlockLane` or until the connection ends, and a worker that dies gives it up with its connection.
 * True when this session holds it now; false when another session does. It waits for nothing.
 */
export async function tryLaneLock(client: Queryable): Promise<boolean> {
  const rows = rowsOf<{ locked: boolean }>(
    await client.query('select pg_try_advisory_lock($1::bigint) as locked', [LANE_LOCK]),
  );
  return rows[0]?.locked === true;
}

/** Gives back the lane's lock held by the session of `client`. False when that session did not hold it. */
export async function unlockLane(client: Queryable): Promise<boolean> {
  const rows = rowsOf<{ unlocked: boolean }>(
    await client.query('select pg_advisory_unlock($1::bigint) as unlocked', [LANE_LOCK]),
  );
  return rows[0]?.unlocked === true;
}

// --- the lane's statements, each under `mail-delivery` ------------------------------------------------

/** How many messages went out at or after `since`: the count of the daily budget. */
export async function sentSince(client: Queryable, since: Date): Promise<number> {
  const rows = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count from email_outbox
       where sent_at is not null and sent_at >= $1::timestamptz`,
      [since.toISOString()],
    ),
  );
  return rows[0]?.count ?? 0;
}

/**
 * Claims up to `limit` due rows, and at most `BATCH`, in the lane's order: the lowest priority number, then
 * the earliest due, then the earliest queued. A row is due when it is `queued` and its next attempt has come,
 * or when it is `sending` past its lease (a worker stopped mid-send). Each claimed row becomes `sending` with
 * a lease of `LEASE_SECONDS` from `now`, and its attempts grow by one.
 *
 * First it marks `failed` the rows whose lease ran out with `MAX_ATTEMPTS` attempts: a claim would be one
 * attempt more than the table allows. `for update skip locked`, so two lanes never claim one row.
 */
export async function claimDue(client: Queryable, limit: number, now: Date): Promise<ClaimedRow[]> {
  const at = now.toISOString();
  await client.query(
    `update email_outbox set state = 'failed', locked_until = null
     where state = 'sending' and locked_until < $1::timestamptz and attempts >= $2`,
    [at, MAX_ATTEMPTS],
  );
  const take = Math.min(Math.floor(limit), BATCH);
  if (!(take >= 1)) return [];
  const lockedUntil = new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString();
  const rows = rowsOf<{
    id: string;
    priority: number;
    kind: string;
    recipient: string;
    reply_to: string | null;
    subject: string;
    body_text: string;
    body_html: string;
    list_unsubscribe: string | null;
    attempts: number;
    recipient_class: RecipientClass;
    recipient_key: Buffer | null;
  }>(
    await client.query(
      `with due as (
         select id from email_outbox
         where attempts < $2
           and ((state = 'queued' and next_attempt_at <= $1::timestamptz)
             or (state = 'sending' and locked_until < $1::timestamptz))
         order by priority, next_attempt_at, created_at
         limit $3
         for update skip locked
       ), claimed as (
         update email_outbox as outbox
         set state = 'sending', attempts = outbox.attempts + 1, locked_until = $4::timestamptz
         from due
         where outbox.id = due.id
         returning outbox.id, outbox.priority, outbox.kind, outbox.recipient, outbox.reply_to,
                   outbox.subject, outbox.body_text, outbox.body_html, outbox.list_unsubscribe,
                   outbox.attempts, outbox.recipient_class, outbox.recipient_key,
                   outbox.next_attempt_at, outbox.created_at
       )
       select id::text as id, priority, kind, recipient, reply_to, subject, body_text, body_html,
              list_unsubscribe, attempts, recipient_class, recipient_key
       from claimed
       order by priority, next_attempt_at, created_at`,
      [at, MAX_ATTEMPTS, take, lockedUntil],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    priority: priorityName(row.priority),
    kind: row.kind,
    recipient: row.recipient,
    replyTo: row.reply_to ?? undefined,
    subject: row.subject,
    text: row.body_text,
    html: row.body_html,
    listUnsubscribe: row.list_unsubscribe ?? undefined,
    attempts: row.attempts,
    recipientClass: row.recipient_class,
    recipientKey: row.recipient_key ?? undefined,
  }));
}

/**
 * Whether `address`, as the outbox keeps it, is on the suppression list. It only reads: the lane asks it
 * for a C3 recipient too, and a C3 address is never written to the list (docs/slices/P1-12.md, decision 21).
 */
export async function isSuppressed(client: Queryable, address: string): Promise<boolean> {
  const rows = rowsOf<{ found: boolean }>(
    await client.query(
      'select exists (select 1 from email_suppression where address = $1) as found',
      [address],
    ),
  );
  return rows[0]?.found === true;
}

/**
 * How many messages went to `address` at or after `since`: the count of the per-recipient limit (P-146).
 * With `key`, the rows that carry that key count too (docs/slices/P1-12.md, decision 21), so a message to a
 * C3 address still counts after the database emptied its address; without it, the rows of that address
 * alone.
 */
export async function sentToRecipient(
  client: Queryable,
  address: string,
  since: Date,
  key?: Uint8Array,
): Promise<number> {
  if (key === undefined) {
    const rows = rowsOf<{ count: number }>(
      await client.query(
        `select count(*)::int as count from email_outbox
         where recipient = $1 and sent_at is not null and sent_at >= $2::timestamptz`,
        [address, since.toISOString()],
      ),
    );
    return rows[0]?.count ?? 0;
  }
  const rows = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count from email_outbox
       where (recipient = $1 or recipient_key = $3::bytea)
         and sent_at is not null and sent_at >= $2::timestamptz`,
      [address, since.toISOString(), Buffer.from(key)],
    ),
  );
  return rows[0]?.count ?? 0;
}

/**
 * Marks a claimed row `sent` at `now` with the provider's id for it. The database clears the subject and
 * the bodies (email_outbox_clear). False when the row was no longer `sending`.
 */
export async function markSent(
  client: Queryable,
  id: string,
  providerId: string,
  now: Date,
): Promise<boolean> {
  const result = await client.query(
    `update email_outbox
     set state = 'sent', provider_id = $2, sent_at = $3::timestamptz, locked_until = null
     where id = $1::uuid and state = 'sending'`,
    [id, providerId, now.toISOString()],
  );
  return countOf(result) > 0;
}

/**
 * Puts a claimed row back to `queued` after a transient fault, due at `nextAt`, with the fault's short
 * form (decision 19). The attempt stays counted. False when the row was no longer `sending`.
 */
export async function markRetry(
  client: Queryable,
  id: string,
  error: string,
  nextAt: Date,
): Promise<boolean> {
  const result = await client.query(
    `update email_outbox
     set state = 'queued', last_error = $2, next_attempt_at = $3::timestamptz, locked_until = null
     where id = $1::uuid and state = 'sending'`,
    [id, error, nextAt.toISOString()],
  );
  return countOf(result) > 0;
}

/**
 * Puts a claimed row in a final state other than `sent`. The database clears the subject and the bodies.
 * With `error`, the fault's short form is kept; without one, `last_error` stays as it was. False when the
 * row was no longer `sending`.
 */
export async function markFinal(
  client: Queryable,
  id: string,
  state: FinalState,
  error?: string,
): Promise<boolean> {
  const result = await client.query(
    `update email_outbox
     set state = $2, last_error = coalesce($3, last_error), locked_until = null
     where id = $1::uuid and state = 'sending'`,
    [id, state, error ?? null],
  );
  return countOf(result) > 0;
}

/**
 * Gives back claimed rows the step did not reach (decision 9): `queued` again, the attempt the claim
 * counted taken off, no lease. Rows no longer `sending` are left alone.
 */
export async function release(client: Queryable, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await client.query(
    `update email_outbox
     set state = 'queued', attempts = greatest(attempts - 1, 0), locked_until = null
     where id = any($1::uuid[]) and state = 'sending'`,
    [[...ids]],
  );
}
