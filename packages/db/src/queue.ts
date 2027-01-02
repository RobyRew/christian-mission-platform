/**
 * The job queue (docs/slices/P0-09.md, migrations/0008_queue.sql): work the platform does later or on a
 * schedule, kept in the tables `job` and `job_schedule`. This module holds what `app` and `worker` share:
 * the payload builder, the catalogue of job kinds, the schedules' form, and the statements that queue,
 * claim, end and remove jobs. The loop that runs them is the worker's (apps/worker/src/queue/).
 *
 * A job is queued inside a context, and the database takes its actor from that context; a payload holds
 * ids and small values only; an error is kept as its name and code, never its message. No statement here
 * carries a caller's value in its text: every such value is bound.
 */
import { z } from 'zod';

import {
  PERMISSION_KEY,
  type Pool,
  type Queryable,
  SYSTEM_CONTEXTS,
  type SystemContext,
  withContext,
} from './context.ts';

// --- errors -------------------------------------------------------------------------------------------

export type QueueErrorCode = 'kind' | 'payload' | 'context' | 'schedule' | 'dedupe' | 'failed';

/**
 * A kind, a payload, a context, a schedule or a dedupe key the queue refuses, or a job it could not queue.
 * The message names the kind and the field at fault, never a value.
 */
export class QueueError extends Error {
  readonly code: QueueErrorCode;
  /** The name of the job kind at fault, or undefined when there is none or it is out of form. */
  readonly kind: string | undefined;

  constructor(code: QueueErrorCode, message: string, kind?: string) {
    super(message);
    this.name = 'QueueError';
    this.code = code;
    this.kind = kind;
  }
}

// --- payloads -----------------------------------------------------------------------------------------

const UUID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_FORM = /^[a-z][a-z0-9_-]{0,59}$/;

/** The schemas the field builder made, so that a payload is built of nothing else. */
const FIELDS = new WeakSet<z.ZodType>();
/**
 * The schemas `jobPayload` made, so that a kind takes no other (docs/slices/P0-09.md, "After the review" 7):
 * a schema made another way, or one extended from a payload's, could hold a field for text.
 */
const PAYLOADS = new WeakSet<z.ZodType>();

function made<S extends z.ZodType>(schema: S): S {
  FIELDS.add(schema);
  return schema;
}

/**
 * The only types a payload field may have: ids, whole numbers, booleans, dates, instants and keys from a
 * list. There is no field for text: names, addresses and messages stay in their tables, under row
 * security, and a handler reads them under its context.
 */
export const field = {
  /** A UUID, in any version. */
  uuid: () => made(z.string().regex(UUID_FORM)),
  /** A whole number, within the safe integers and the bounds given. */
  int: (bounds: { min?: number | undefined; max?: number | undefined } = {}) =>
    made(
      z
        .int()
        .min(bounds.min ?? Number.MIN_SAFE_INTEGER)
        .max(bounds.max ?? Number.MAX_SAFE_INTEGER),
    ),
  bool: () => made(z.boolean()),
  /** A calendar date, `YYYY-MM-DD`. */
  date: () => made(z.iso.date()),
  /** An ISO instant in UTC, ending in `Z`. */
  instant: () => made(z.iso.datetime()),
  /** One of the keys given, each lower-case letters, digits, underscores and hyphens. */
  oneOf: <const T extends readonly string[]>(values: T) => {
    if (values.length === 0 || !values.every((value) => KEY_FORM.test(value))) {
      throw new QueueError(
        'kind',
        'A payload list holds no key, or a key that is not lower-case letters, digits, underscores and hyphens, sixty at most',
      );
    }
    return made(z.enum(values));
  },
} as const;

function isField(schema: z.ZodType): boolean {
  if (FIELDS.has(schema)) return true;
  return schema instanceof z.ZodOptional && FIELDS.has(schema.unwrap() as z.ZodType);
}

/**
 * A payload's schema: an object of the fields given and no other key.
 *
 * It keeps a frozen copy of `fields`, not the caller's object ("A second reading" of P0-09): zod answers a
 * schema's shape from the object it was given until the shape is first read, so a field for text added to
 * that object afterwards would become part of the payload. The copy reads each field once, so the schema
 * the check passed is the one the payload holds, even from an object whose field is a getter. On the first
 * read of the shape zod copies it into an object it does not freeze, and the schema's `shape` then answers
 * from that object; it is read and frozen here, so that nothing can be added through `schema.shape`.
 */
export function jobPayload<S extends Record<string, z.ZodType>>(
  fields: S,
): z.ZodObject<S, z.core.$strict> {
  const copy: S = { ...fields };
  Object.freeze(copy);
  for (const [name, schema] of Object.entries(copy)) {
    if (!isField(schema)) {
      throw new QueueError('kind', `The payload field ${name} is not one the field builder makes`);
    }
  }
  const schema = z.strictObject(copy);
  Object.freeze(schema.shape);
  PAYLOADS.add(schema);
  return schema;
}

/** Where a payload is refused, by the names of its fields: never a value, nor an unknown key's name. */
function placeOf(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'the payload';
  if (issue.code === 'unrecognized_keys') return 'an unknown key';
  const path = issue.path.map((part) => (typeof part === 'symbol' ? '?' : String(part))).join('.');
  return path === '' ? 'the payload' : `the field ${path}`;
}

// --- kinds --------------------------------------------------------------------------------------------

export type JobRunsAs = 'person' | SystemContext;
export type JobTransaction = 'job' | 'own';

export interface JobKind<P> {
  kind: string;
  runsAs: JobRunsAs;
  /** The permission a person's job runs under; undefined for a system kind and for one's own data. */
  permission: string | undefined;
  payload: z.ZodType<P>;
  maxAttempts: number;
  leaseSeconds: number;
  /** `'job'`: the handler runs in the job's transaction; `'own'`: it commits transactions of its own. */
  transaction: JobTransaction;
}

const NAME_FORM = /^[a-z][a-z0-9-]{0,59}$/;
/** Read at run time too: a definition may come from code that is not type-checked. */
const TRANSACTIONS: readonly string[] = ['job', 'own'];

function isSystemContext(name: string): name is SystemContext {
  return SYSTEM_CONTEXTS.some((known) => known === name);
}

function wholeWithin(value: number, low: number, high: number): boolean {
  return Number.isInteger(value) && value >= low && value <= high;
}

/** A job kind, checked: it throws `QueueError('kind')` for a definition the queue cannot run. */
export function defineJob<P>(definition: {
  kind: string;
  runsAs: JobRunsAs;
  payload: z.ZodType<P>;
  permission?: string | undefined;
  maxAttempts?: number | undefined;
  leaseSeconds?: number | undefined;
  transaction?: JobTransaction | undefined;
}): JobKind<P> {
  const { kind, runsAs, payload, permission } = definition;
  if (typeof kind !== 'string' || !NAME_FORM.test(kind)) {
    throw new QueueError(
      'kind',
      'The name of a job kind is not lower-case letters, digits and hyphens, sixty at most',
    );
  }
  const refuse = (what: string): QueueError =>
    new QueueError('kind', `The job kind ${kind}: ${what}`, kind);
  if (runsAs !== 'person' && !isSystemContext(runsAs)) {
    throw refuse('runsAs is neither person nor a named system context');
  }
  if (!PAYLOADS.has(payload)) throw refuse('payload is not a schema jobPayload made');
  const maxAttempts = definition.maxAttempts ?? 5;
  if (!wholeWithin(maxAttempts, 1, 20))
    throw refuse('maxAttempts is not a whole number from 1 to 20');
  const leaseSeconds = definition.leaseSeconds ?? 300;
  if (!wholeWithin(leaseSeconds, 10, 3600)) {
    throw refuse('leaseSeconds is not a whole number from 10 to 3600');
  }
  if (permission !== undefined) {
    if (runsAs !== 'person')
      throw refuse('permission is given to a kind that runs as a system context');
    if (typeof permission !== 'string' || !PERMISSION_KEY.test(permission)) {
      throw refuse('permission is not of the form of a permission key');
    }
  }
  const transaction = definition.transaction ?? 'job';
  if (!TRANSACTIONS.includes(transaction)) throw refuse('transaction is neither job nor own');
  if (transaction === 'own' && runsAs === 'person') {
    throw refuse('transaction own is given to a kind that runs as a person');
  }
  return { kind, runsAs, permission, payload, maxAttempts, leaseSeconds, transaction };
}

/** The image pipeline (docs/slices/P1-03.md): each slot of its schedule is its retry. */
export const MEDIA_PROCESSING_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'media-processing',
  runsAs: 'media-processing',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 600,
  transaction: 'own',
});

/**
 * The auto-advance of seasons (docs/slices/P1-01.md, decision 8): each run compares every season's dates
 * with the moment, so each slot of its schedule is its retry.
 */
export const SEASON_ADVANCE_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'season-advance',
  runsAs: 'season-advance',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'own',
});

/**
 * The pictures of the featured season (docs/slices/P1-21.md, "The job"): each run draws what is missing or
 * different, for ten seconds at most, and the next slot of its schedule goes on.
 */
export const SEASON_PICTURES_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>(
  {
    kind: 'season-pictures',
    runsAs: 'season-pictures',
    payload: jobPayload({}),
    maxAttempts: 1,
    leaseSeconds: 300,
    transaction: 'own',
  },
);

/**
 * The daily digest of new applications (docs/slices/P1-14.md, decision 18): the messages, the row of the run
 * and the job's `done` commit together, so a failed attempt sends nothing and a retry sends once.
 */
export const APPLICATION_DIGEST_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'application-digest',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 3,
  leaseSeconds: 300,
  transaction: 'job',
});

/** The alerts of new contact messages (decision 21): the next slot of its schedule is its retry. */
export const CONTACT_ALERTS_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'contact-alerts',
  runsAs: 'contact-alert',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'job',
});

/**
 * The delivery of campaigns and newsletter notices (docs/slices/P2-08.md): each run starts what is due and
 * queues a batch of messages in the job's transaction; the next slot of its schedule is its retry.
 */
export const CAMPAIGN_DELIVERY_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'campaign-delivery',
  runsAs: 'campaign-delivery',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 300,
  transaction: 'job',
});

/**
 * The scheduled publications of pages (docs/slices/P2-10.md): each run publishes the drafts whose moment has
 * come, each in a transaction of its own; the next slot of its schedule is its retry.
 */
export const PAGE_SCHEDULE_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'page-schedule',
  runsAs: 'page-schedule',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'own',
});

/**
 * The confirmations of the newsletter box (docs/slices/P1-S3.md): each run turns the waiting requests of the
 * box into pending subscriptions and queues their confirmation emails, in the job's transaction, each request
 * behind a savepoint of its own; the next slot of its schedule is its retry.
 */
export const NEWSLETTER_CONFIRM_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'newsletter-confirm',
  runsAs: 'newsletter-confirm',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'job',
});

/**
 * The web push of notifications (docs/slices/P2-12.md): each run sends what is not pushed yet, a batch in a
 * transaction of its own; the next slot of its schedule is its retry.
 */
export const PUSH_DELIVERY_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'push-delivery',
  runsAs: 'push-delivery',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'own',
});

/**
 * The sync of the organisation's own social posts (docs/slices/P2-09.md): each run asks the provider's reader
 * for what is new and keeps it, storing pictures through the media store, which opens its own transactions;
 * the next slot of its schedule is its retry.
 */
export const SOCIAL_SYNC_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'social-sync',
  runsAs: 'social-sync',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 600,
  transaction: 'own',
});

/**
 * The probes of uptime and certificates (docs/slices/P2-13.md, choice 7): the network is asked before the
 * transaction that writes what it answered, so each run opens its own; the next slot is its retry.
 */
export const SYSTEM_PROBE_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'system-probe',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'own',
});

/**
 * The health email (docs/slices/P2-13.md, SYS-02): the messages and the job's `done` commit together, so a
 * failed attempt sends nothing and a retry sends once.
 */
export const HEALTH_REPORT_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'health-report',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 3,
  leaseSeconds: 300,
  transaction: 'job',
});

/** The weekly statistics email (docs/slices/P2-13.md, COM-10), as the health email. */
export const STATISTICS_REPORT_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'statistics-report',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 3,
  leaseSeconds: 300,
  transaction: 'job',
});

/**
 * The notices of tasks falling due (docs/slices/P3-05.md, choice 6): each run tells the assignees of the
 * tasks due tomorrow, today or earlier, once per due date; the notifications and the job's `done` commit
 * together, so a failed run tells nobody and the next slot tells them.
 */
export const TASK_DUE_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'task-due',
  runsAs: 'reminders',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'job',
});

/**
 * The provisioning of the chat service (docs/slices/P2-14.md): each run sends the rosters that changed and
 * the reset requests, and fetches the unread totals; the network is asked between two transactions of its
 * own, and the next slot of its schedule is its retry.
 */
export const CHAT_PROVISIONING_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'chat-provisioning',
  runsAs: 'chat-service',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'own',
});

/**
 * The daily exchange rates (docs/slices/P3-03.md, 07 §4): each run asks the source for the days of the last
 * week that lack a rate and stores what it gives; the network is asked between two transactions of its own,
 * and the next day's slot is its retry.
 */
export const FX_RATES_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'fx-rates',
  runsAs: 'fx-rates',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 300,
  transaction: 'own',
});

/**
 * The daily run of the retention periods (docs/slices/P4-02.md, part 3): the removals and their records
 * commit in one transaction of `retention`, and the files they freed are removed from the store after it;
 * the next day's slot is its retry.
 */
export const RETENTION_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'retention',
  runsAs: 'retention',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 600,
  transaction: 'own',
});

/**
 * The erasures decided (docs/slices/P4-02.md, choice 1) and the seasons' deletions (docs/slices/P4-06.md,
 * part 1): each run carries out the scheduled people's erasures in one transaction of `retention` and the
 * scheduled seasons' deletions in another (apps/worker/src/lifecycle/retention.ts; docs/hardening.md,
 * "Hardening review H1", P4-06.1: they shared one before 0064, so a failing season held back the people),
 * then removes the files each freed and their public copies (0109_erased_public_files.sql); the next slot is the
 * retry of what stayed scheduled and of a copy the store did not delete.
 */
export const ERASURE_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'erasure',
  runsAs: 'retention',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 300,
  transaction: 'own',
});

/**
 * The automatic reminders of surveys (docs/slices/P4-06.md, part 5; SUR-02): each run reminds the open surveys
 * that are due under the system context `reminders`; the marks, the emails and the job's `done` commit
 * together, so a failed run reminds nobody and the next slot reminds them.
 */
export const SURVEY_REMINDERS_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'survey-reminders',
  runsAs: 'reminders',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 300,
  transaction: 'job',
});

/**
 * The reminders of events (docs/slices/P4-07.md, choices 1 to 3): each run tells the people of the events that
 * start the next day, once per start; the notifications, the marks and the job's `done` commit together.
 */
export const EVENT_REMINDERS_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>(
  {
    kind: 'event-reminders',
    runsAs: 'reminders',
    payload: jobPayload({}),
    maxAttempts: 1,
    leaseSeconds: 120,
    transaction: 'job',
  },
);

/**
 * The emails of delegations (docs/slices/P4-07.md, choice 7): each run emails the delegates and delegators of
 * the delegations made, waiting or ended since the last; the marks, the emails and the job's `done` commit
 * together, so a failed run emails nobody and the next slot does.
 */
export const DELEGATION_NOTICES_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'delegation-notices',
  runsAs: 'reminders',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'job',
});

/**
 * The openings of teams (docs/slices/P1-24.md, section 5): each run tells whoever's team was opened thirty seconds
 * ago or more, and opens it to everybody from the morning after the first day. The marks, the notices, the emails and the
 * job's `done` commit together, so all of a run carries one moment, and a failed run tells nobody and the next slot
 * does.
 */
export const TEAM_OPENINGS_JOB: JobKind<Record<string, never>> = defineJob<Record<string, never>>({
  kind: 'team-openings',
  runsAs: 'team-opening',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 120,
  transaction: 'job',
});

/** The two steps of making a pack of receipt photographs (docs/slices/P4-09.md, choice 3). */
export const MONEY_PACK_STEPS = ['begin', 'make'] as const;

/**
 * A pack of a season's receipt photographs (docs/slices/P4-09.md), made as the person who asked it under
 * `exports.money`. `begin` marks the pack "being made" and queues `make` in its own transaction, so that the
 * list shows the mark while the ZIP is written; `make` writes the ZIP to the private store and marks the pack
 * ready, or failed at its last attempt.
 */
export const MONEY_PACK_JOB: JobKind<{
  pack: string;
  step: (typeof MONEY_PACK_STEPS)[number];
}> = defineJob({
  kind: 'money-pack',
  runsAs: 'person',
  permission: 'exports.money',
  payload: jobPayload({ pack: field.uuid(), step: field.oneOf(MONEY_PACK_STEPS) }),
  maxAttempts: 3,
  leaseSeconds: 1800,
  transaction: 'job',
});

/**
 * The removal of the packs past their day (docs/slices/P4-09.md, choice 6), hourly under `retention`: the
 * rows go in one transaction, then their files from the store; the next slot is its retry.
 */
export const MONEY_PACK_EXPIRY_JOB: JobKind<Record<string, never>> = defineJob<
  Record<string, never>
>({
  kind: 'money-pack-expiry',
  runsAs: 'retention',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 300,
  transaction: 'own',
});

/** The two steps of reading a receipt's photograph (docs/slices/P3-02.md, "The reading service"). */
export const RECEIPT_READING_STEPS = ['begin', 'read'] as const;

/**
 * The reading of a captured receipt's photograph by the reading service (docs/slices/P3-02.md), as the person
 * who captured it, under `expenses.enter`. `begin` marks the capture as being read, counted against the day's
 * most, and queues `read` in its own transaction, so that no lock on the capture is held while the service is
 * asked: the person may enter the expense meanwhile. One attempt: a service that fails or answers late
 * proposes nothing and is not asked again.
 */
export const RECEIPT_READING_JOB: JobKind<{
  capture: string;
  step: (typeof RECEIPT_READING_STEPS)[number];
}> = defineJob({
  kind: 'receipt-reading',
  runsAs: 'person',
  permission: 'expenses.enter',
  payload: jobPayload({ capture: field.uuid(), step: field.oneOf(RECEIPT_READING_STEPS) }),
  maxAttempts: 1,
  leaseSeconds: 180,
  transaction: 'job',
});

/** Every kind of this build. A slice that adds a kind adds it here. */
export const JOB_KINDS: readonly JobKind<unknown>[] = [
  MEDIA_PROCESSING_JOB,
  TASK_DUE_JOB,
  SEASON_ADVANCE_JOB,
  SEASON_PICTURES_JOB,
  APPLICATION_DIGEST_JOB,
  CONTACT_ALERTS_JOB,
  CAMPAIGN_DELIVERY_JOB,
  PAGE_SCHEDULE_JOB,
  PUSH_DELIVERY_JOB,
  SOCIAL_SYNC_JOB,
  SYSTEM_PROBE_JOB,
  HEALTH_REPORT_JOB,
  STATISTICS_REPORT_JOB,
  NEWSLETTER_CONFIRM_JOB,
  CHAT_PROVISIONING_JOB,
  FX_RATES_JOB,
  RETENTION_JOB,
  ERASURE_JOB,
  SURVEY_REMINDERS_JOB,
  EVENT_REMINDERS_JOB,
  DELEGATION_NOTICES_JOB,
  TEAM_OPENINGS_JOB,
  MONEY_PACK_JOB,
  MONEY_PACK_EXPIRY_JOB,
  RECEIPT_READING_JOB,
];

// --- queueing -----------------------------------------------------------------------------------------

/** The longest payload `enqueue` takes, in characters as `JSON.stringify` writes it (decision 23). */
const MOST_PAYLOAD_CHARACTERS = 4000;
/** How many times `enqueue` looks again when a waiting job of the same key ended between its statements. */
const ENQUEUE_TRIES = 3;
/**
 * The form of a dedupe key: ids, dates, the instant of a slot, never free text, since the table has no row
 * security ("After the review" 6). The table holds the same form.
 */
const DEDUPE_FORM = /^[A-Za-z0-9_.:-]{1,200}$/;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function payloadText<P>(kind: JobKind<P>, payload: P): string {
  const parsed = kind.payload.safeParse(payload);
  if (!parsed.success) {
    throw new QueueError(
      'payload',
      `The payload of the job kind ${kind.kind} is refused at ${placeOf(parsed.error)}`,
      kind.kind,
    );
  }
  const text = JSON.stringify(parsed.data);
  if (text.length > MOST_PAYLOAD_CHARACTERS) {
    throw new QueueError(
      'payload',
      `The payload of the job kind ${kind.kind} is longer than ${MOST_PAYLOAD_CHARACTERS} characters`,
      kind.kind,
    );
  }
  return text;
}

/** Whether the actor of a context is the one a kind runs as. */
function actorFits(kind: JobKind<unknown>, person: string | null, system: string | null): boolean {
  return kind.runsAs === 'person'
    ? person !== null && system === null
    : person === null && system === kind.runsAs;
}

/**
 * Puts a job on the queue, inside the caller's context and transaction: called on the client `withContext`
 * gives, it begins no transaction, so the job is queued with the change that asked for it or not at all.
 * With a dedupe key held by a job of the same kind that is waiting or running, it returns that job and
 * adds nothing. A payload or a dedupe key it refuses throws `QueueError('payload')` or
 * `QueueError('dedupe')` before anything is sent; a context whose actor is not the one the kind runs as
 * throws `QueueError('context')`.
 */
export async function enqueue<P>(
  client: Queryable,
  kind: JobKind<P>,
  payload: P,
  options: { runAt?: Date | undefined; dedupeKey?: string | undefined } = {},
): Promise<{ id: string; created: boolean }> {
  const text = payloadText(kind, payload);
  const runAt = options.runAt === undefined ? null : options.runAt.toISOString();
  const dedupeKey = options.dedupeKey ?? null;
  if (dedupeKey !== null && (typeof dedupeKey !== 'string' || !DEDUPE_FORM.test(dedupeKey))) {
    throw new QueueError(
      'dedupe',
      `The dedupe key of a job of the kind ${kind.kind} is not letters, digits and the signs _ . : -, two hundred at most`,
      kind.kind,
    );
  }
  const misfit = (): QueueError =>
    new QueueError(
      'context',
      `The job kind ${kind.kind} is queued under a context other than the one it runs as`,
      kind.kind,
    );
  for (let attempt = 0; attempt < ENQUEUE_TRIES; attempt += 1) {
    const inserted = rowsOf<{
      id: string;
      actor_person: string | null;
      actor_system: string | null;
    }>(
      await client.query(
        `insert into job (kind, payload, run_at, max_attempts, lease_seconds, dedupe_key)
         values ($1, $2::jsonb, coalesce($3::timestamptz, now()), $4, $5, $6)
         on conflict (kind, dedupe_key) where dedupe_key is not null and state in ('pending', 'running')
         do nothing
         returning id::text as id, actor_person::text as actor_person, actor_system`,
        [kind.kind, text, runAt, kind.maxAttempts, kind.leaseSeconds, dedupeKey],
      ),
    );
    const row = inserted[0];
    if (row !== undefined) {
      if (!actorFits(kind, row.actor_person, row.actor_system)) throw misfit();
      return { id: row.id, created: true };
    }
    // The insert met a waiting job of the same key: the context is read from the database, as the trigger
    // read it, so that a misfit is refused here too.
    const waiting = rowsOf<{ id: string; person: string | null; system: string | null }>(
      await client.query(
        `select job.id::text as id, public.ctx_person()::text as person, public.ctx_system() as system
         from job
         where kind = $1 and dedupe_key = $2 and state in ('pending', 'running')`,
        [kind.kind, dedupeKey],
      ),
    );
    const found = waiting[0];
    if (found !== undefined) {
      if (!actorFits(kind, found.person, found.system)) throw misfit();
      return { id: found.id, created: false };
    }
  }
  throw new QueueError('failed', `A job of the kind ${kind.kind} could not be queued`, kind.kind);
}

// --- claiming and ending ------------------------------------------------------------------------------

export interface ClaimedJob {
  id: string;
  kind: string;
  payload: unknown;
  /** The number of this attempt, from 1. */
  attempt: number;
  /** The job's lease, read from its row with the claim: how long this attempt may hold it. */
  leaseSeconds: number;
  actor: { person: string } | { system: SystemContext };
}

/**
 * Marks dead each job of `kinds` that is running past its lease with its attempts spent (decision 21): a
 * claim would be one attempt more than the table allows.
 */
export async function expireJobs(
  pool: Queryable,
  kinds: readonly string[],
): Promise<{ id: string; kind: string; attempt: number }[]> {
  if (kinds.length === 0) return [];
  return rowsOf<{ id: string; kind: string; attempt: number }>(
    await pool.query(
      `update job
       set state = 'dead', last_error = 'LeaseExpired', finished_at = now(), locked_until = null
       where kind = any($1::text[]) and state = 'running' and locked_until < now()
         and attempts = max_attempts
       returning id::text as id, kind, attempts as attempt`,
      [[...kinds]],
    ),
  );
}

/**
 * Takes the next job of one of `kinds`, by `run_at` then `id`, that is pending and due or running past its
 * lease, with attempts left; one statement, with `skip locked`, so two workers never take one job. A job
 * whose system context this build does not name waits, as a job of a kind it does not know does.
 */
export async function claimJob(
  pool: Queryable,
  kinds: readonly string[],
): Promise<ClaimedJob | undefined> {
  if (kinds.length === 0) return undefined;
  const rows = rowsOf<{
    id: string;
    kind: string;
    payload: unknown;
    attempts: number;
    lease_seconds: number;
    actor_person: string | null;
    actor_system: string | null;
  }>(
    await pool.query(
      `update job
       set state = 'running', attempts = attempts + 1, locked_until = now() + lease_seconds * interval '1 second'
       where id = (
         select id from job
         where kind = any($1::text[])
           and state in ('pending', 'running')
           and attempts < max_attempts
           and ((state = 'pending' and run_at <= now()) or (state = 'running' and locked_until < now()))
           and (actor_system is null or actor_system = any($2::text[]))
         order by run_at, id
         limit 1
         for update skip locked
       )
       returning id::text as id, kind, payload, attempts, lease_seconds,
                 actor_person::text as actor_person, actor_system`,
      [[...kinds], [...SYSTEM_CONTEXTS]],
    ),
  );
  const row = rows[0];
  if (row === undefined) return undefined;
  const {
    id,
    kind,
    payload,
    attempts,
    lease_seconds: leaseSeconds,
    actor_person: person,
    actor_system: system,
  } = row;
  const claimed = { id, kind, payload, attempt: attempts, leaseSeconds };
  if (person !== null) return { ...claimed, actor: { person } };
  const named = SYSTEM_CONTEXTS.find((name) => name === system);
  if (named === undefined) {
    throw new QueueError(
      'context',
      `A claimed job of the kind ${kind} has no actor this build names`,
      kind,
    );
  }
  return { ...claimed, actor: { system: named } };
}

/**
 * Marks the job done when the attempt is still the job's: it is running and its attempts are this one's.
 * False when no row matched, that is, when the job was claimed again. Called in the job's transaction for
 * a `'job'` kind, so that the job is done exactly when its work commits.
 */
export async function completeJob(client: Queryable, job: ClaimedJob): Promise<boolean> {
  const rows = rowsOf<{ id: string }>(
    await client.query(
      `update job set state = 'done', finished_at = now(), locked_until = null
       where id = $1::bigint and state = 'running' and attempts = $2
       returning id::text as id`,
      [job.id, job.attempt],
    ),
  );
  return rows.length > 0;
}

/** Seconds before a failed attempt is tried again: 30, 60, 120, 240 and so on, an hour at most. */
export function backoffSeconds(attempt: number): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1);
  return Math.min(30 * 2 ** exponent, 3600);
}

const SUMMARY_PART = /^[A-Za-z0-9_]{1,60}$/;

/** An error as the queue keeps it: its name and, where it has one, its code. Never its message. */
export function errorSummary(error: unknown): string {
  if (!(error instanceof Error)) return 'Error';
  const name = SUMMARY_PART.test(error.name) ? error.name : 'Error';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && SUMMARY_PART.test(code) ? `${name}:${code}` : name;
}

/**
 * Records a failed attempt, under the same guard as `completeJob`: the job becomes dead when `final` or its
 * attempts are spent, otherwise pending again after `backoffSeconds`. `'lost'` when the attempt is no
 * longer the job's, and the row is left to the attempt that holds it.
 */
export async function failJob(
  pool: Queryable,
  job: ClaimedJob,
  error: unknown,
  options: { final?: boolean | undefined } = {},
): Promise<'retry' | 'dead' | 'lost'> {
  const rows = rowsOf<{ state: string }>(
    await pool.query(
      `update job
       set state = case when $3::boolean or attempts >= max_attempts then 'dead' else 'pending' end,
           run_at = case when $3::boolean or attempts >= max_attempts then run_at
                    else now() + $4::integer * interval '1 second' end,
           finished_at = case when $3::boolean or attempts >= max_attempts then now() else null end,
           locked_until = null,
           last_error = $5
       where id = $1::bigint and state = 'running' and attempts = $2
       returning state`,
      [
        job.id,
        job.attempt,
        options.final === true,
        backoffSeconds(job.attempt),
        errorSummary(error),
      ],
    ),
  );
  const row = rows[0];
  if (row === undefined) return 'lost';
  return row.state === 'dead' ? 'dead' : 'retry';
}

/**
 * Deletes done jobs that ended more than 7 days before `now` and dead ones more than 30 days before
 * (decision 9). Without `now`, the database's clock.
 */
export async function purgeJobs(
  pool: Queryable,
  now?: Date,
): Promise<{ done: number; dead: number }> {
  const rows = rowsOf<{ done: number; dead: number }>(
    await pool.query(
      `with moment as (select coalesce($1::timestamptz, now()) as at),
       gone as (
         delete from job using moment
         where job.state in ('done', 'dead')
           and ((job.state = 'done' and job.finished_at < moment.at - interval '7 days')
             or (job.state = 'dead' and job.finished_at < moment.at - interval '30 days'))
         returning job.state
       )
       select (count(*) filter (where state = 'done'))::integer as done,
              (count(*) filter (where state = 'dead'))::integer as dead
       from gone`,
      [now === undefined ? null : now.toISOString()],
    ),
  );
  const row = rows[0];
  return { done: row?.done ?? 0, dead: row?.dead ?? 0 };
}

// --- schedules ----------------------------------------------------------------------------------------

export interface Schedule<P> {
  name: string;
  kind: JobKind<P>;
  everySeconds: number;
  /** A time of day in UTC, `HH:MM`, for an interval of whole days. */
  atUtc: string | undefined;
  payload: P;
}

const DAY_SECONDS = 86_400;
const WEEK_SECONDS = 604_800;
const AT_UTC_FORM = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

/** A schedule, checked: it throws `QueueError('schedule')` for one the queue cannot fire. */
export function defineSchedule<P>(definition: {
  name: string;
  kind: JobKind<P>;
  everySeconds: number;
  atUtc?: string | undefined;
  payload?: P | undefined;
}): Schedule<P> {
  const { name, kind, everySeconds, atUtc } = definition;
  if (typeof name !== 'string' || !NAME_FORM.test(name)) {
    throw new QueueError(
      'schedule',
      'The name of a schedule is not lower-case letters, digits and hyphens, sixty at most',
      kind.kind,
    );
  }
  const refuse = (what: string): QueueError =>
    new QueueError('schedule', `The schedule ${name}: ${what}`, kind.kind);
  if (!wholeWithin(everySeconds, 10, WEEK_SECONDS)) {
    throw refuse('everySeconds is not a whole number from 10 to 604800');
  }
  if (atUtc !== undefined) {
    if (typeof atUtc !== 'string' || !AT_UTC_FORM.test(atUtc)) {
      throw refuse('atUtc is not a time of day HH:MM from 00:00 to 23:59');
    }
    if (everySeconds % DAY_SECONDS !== 0)
      throw refuse('atUtc is given to an interval that is not whole days');
  }
  if (kind.runsAs === 'person') throw refuse('its kind runs as a person, not as a system context');
  const parsed = kind.payload.safeParse(definition.payload ?? {});
  if (!parsed.success) throw refuse(`its payload is refused at ${placeOf(parsed.error)}`);
  return { name, kind, everySeconds, atUtc, payload: parsed.data };
}

/** The seconds after midnight UTC of a schedule's slots: those of `atUtc`, or 0 without it. */
export function slotOffsetSeconds(schedule: Schedule<unknown>): number {
  const match = schedule.atUtc === undefined ? null : AT_UTC_FORM.exec(schedule.atUtc);
  if (match === null) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60;
}

/** The latest instant `offset + k × everySeconds` since the epoch at or before `now`. */
export function currentSlot(schedule: Schedule<unknown>, now: Date): Date {
  const offset = slotOffsetSeconds(schedule) * 1000;
  const every = schedule.everySeconds * 1000;
  const k = Math.floor((now.getTime() - offset) / every);
  return new Date(offset + k * every);
}

/**
 * Queues the job of the current slot once, however many workers look: in one transaction under the kind's
 * system context, `job_schedule.last_slot` is moved forward to the slot (a compare-and-set) and, when it
 * moved, the job is queued with the dedupe key `<name>:<slot>`. True when a job was queued. A worker that
 * missed slots queues one, for the latest.
 */
export async function fireSchedule(
  pool: Queryable | Pool<Queryable>,
  schedule: Schedule<unknown>,
  now: Date,
): Promise<boolean> {
  const { runsAs } = schedule.kind;
  if (runsAs === 'person') {
    throw new QueueError(
      'schedule',
      `The schedule ${schedule.name}: its kind runs as a person`,
      schedule.kind.kind,
    );
  }
  const slot = currentSlot(schedule, now);
  return withContext<boolean, Queryable>(pool, { system: runsAs }, async (client) => {
    const moved = rowsOf<{ name: string }>(
      await client.query(
        `insert into job_schedule (name, last_slot) values ($1, $2::timestamptz)
         on conflict (name) do update set last_slot = excluded.last_slot, updated_at = now()
         where job_schedule.last_slot < excluded.last_slot
         returning name`,
        [schedule.name, slot.toISOString()],
      ),
    );
    if (moved.length === 0) return false;
    const queued = await enqueue(client, schedule.kind, schedule.payload, {
      dedupeKey: `${schedule.name}:${slot.toISOString()}`,
    });
    return queued.created;
  });
}
