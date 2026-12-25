/**
 * For whom a transaction acts (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md §3). The
 * application sets the context at the start of each transaction; the policies of the database read it
 * (migrations/0002_context.sql), and a transaction without one reads no personal row.
 *
 * This module carries a context into a transaction. What an actor's context holds is decided where access
 * is decided, in packages/core.
 */

/**
 * The jobs with no person behind them, each with a policy of its own in the database. A new name also gets
 * a row in `system_context_roles()` (migrations/0075_system_value_roles.sql, re-created with every row by
 * each migration that adds one, the latest 0081_one_page_application.sql), naming the roles whose
 * sessions run it: `ctx_system()` gives a value only in a session of one of those roles, the owner of the
 * database or a superuser.
 */
export const SYSTEM_CONTEXTS = [
  'digest',
  'campaign-delivery',
  'reminders',
  'season-advance',
  'retention',
  'import-link',
  'guardian-consent',
  'idp-webhook',
  'mail-webhook',
  'social-sync',
  // The image pipeline, once its work is a job of the queue (docs/slices/P0-09.md).
  'media-processing',
  // The lane that sends the outbox (docs/slices/P0-08.md). It queues nothing: it never makes mail.
  'mail-delivery',
  // The job that alerts staff to contact messages addressed to them (docs/slices/P1-14.md, decision 21).
  'contact-alert',
  // The page of an unsubscribe link, which uses the link's token (docs/slices/P2-08.md, choice 8).
  'mail-unsubscribe',
  // The job that sends notifications by web push (docs/slices/P2-12.md).
  'push-delivery',
  // The job that publishes the scheduled drafts of pages (docs/slices/P2-10.md).
  'page-schedule',
  // The job that confirms the newsletter box's addresses, and the page of a confirmation link
  // (docs/slices/P1-S3.md).
  'newsletter-confirm',
  // The chat service: the worker's provisioning job, and `app` when the service redeems a ticket
  // (docs/slices/P2-14.md).
  'chat-service',
  // The job that fetches the daily exchange rates (docs/slices/P3-03.md).
  'fx-rates',
  // The address of a person's calendar feed, which uses the link's token (docs/slices/P2-07.md, choice 7;
  // the hardening review H5, P2-07.3): the feed's functions answer only under it.
  'calendar-feed',
  // The page of an invitation's link to a role, which uses the link's token (docs/hardening.md, review H6,
  // P1-S5.4; migrations/0077_invitation_accept.sql): `open_role_invitation` answers only under it.
  'role-invitation',
  // The code that proves an applicant's address, and the pass a right one gives (docs/slices/P1-19.md, rules 3
  // to 8; migrations/0081_one_page_application.sql): the functions of both answer only under it.
  'applicant-code',
  // The job that draws the pictures of the season people share (docs/slices/P1-21.md; migrations/
  // 0084_season_pictures.sql): the rows of the pictures drawn open only under it.
  'season-pictures',
  // The job that tells people their team is ready, and opens it to them the morning after the first day
  // (docs/slices/P1-24.md; migrations/0089_team_opening.sql).
  'team-opening',
] as const;

export type SystemContext = (typeof SYSTEM_CONTEXTS)[number];

export interface ActorContext {
  /** The acting person's id. */
  person: string;
  /**
   * The permission the context was made for (docs/slices/P1-02.md, decision 22); none for a context in
   * which a person reads or changes what is their own. A policy over the rows of a season, a region or a
   * team asks for it beside the place (`ctx_for`).
   */
  purpose?: string | undefined;
  /** The keys of the permissions the actor holds for the whole organisation. */
  permissions: readonly string[];
  /** The ids of the regions, seasons and teams the actor may act in. */
  regions: readonly string[];
  seasons: readonly string[];
  teams: readonly string[];
  /** The id of the recorded reason for reading sensitive data, once the actor has given one. */
  reason?: string | undefined;
  /**
   * What limits everything the context opens: the conditions under which the actor holds the permission
   * (docs/slices/P0-02b.md). The database answers a policy that does not name every one of them as held as
   * if the context opened nothing.
   */
  conditions?: readonly string[] | undefined;
}

export type Context = { actor: ActorContext } | { system: string };

/** A context that cannot be written into a transaction. Nothing has been sent to the database. */
export class ContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContextError';
  }
}

/**
 * What a context is written through: one connection, for the length of one transaction. A pool is not one:
 * each query of a pool may go out on another connection, and a transaction begun on one of them would stay
 * open there with its context. `withContext` takes a connection out of a pool it is given, and gives it
 * back.
 */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

type NoticeListener = (notice: { code?: string }) => void;

/** How the driver's clients tell of the server's warnings. */
interface NoticeEmitter {
  on(event: 'notice', listener: NoticeListener): unknown;
  off(event: 'notice', listener: NoticeListener): unknown;
}

function noticesOf(client: object): NoticeEmitter | undefined {
  const emitter = client as Partial<NoticeEmitter>;
  return typeof emitter.on === 'function' && typeof emitter.off === 'function'
    ? (emitter as NoticeEmitter)
    : undefined;
}

/** A pool of the driver: it hands out connections. */
export interface Pool<C extends Queryable> {
  connect(): Promise<C & { release(): void }>;
  totalCount: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A list is written as its items joined by commas, so an item holds none. */
export const PERMISSION_KEY = /^[a-z][a-z0-9._-]{0,99}$/;
/** The name of a condition: lower-case letters, digits and underscores. */
export const CONDITION_NAME = /^[a-z][a-z0-9_]{0,59}$/;
/** More conditions than any permission is held under. */
const MOST_CONDITIONS = 20;
/** More items than any actor holds; a list beyond it is a mistake, not a context. */
const MOST_ITEMS = 2000;

/** Every setting a policy reads. Each is written in every context, so that none is left from before. */
const SETTINGS = [
  'platform.person',
  'platform.system',
  'platform.purpose',
  'platform.permissions',
  'platform.regions',
  'platform.seasons',
  'platform.teams',
  'platform.reason',
  'platform.conditions',
] as const;

type Setting = (typeof SETTINGS)[number];

function uuid(value: string, what: string): string {
  if (!UUID.test(value)) throw new ContextError(`The ${what} of a context is not a UUID`);
  return value;
}

function listOf(values: readonly string[], what: string): readonly string[] {
  if (values.length > MOST_ITEMS) {
    throw new ContextError(`A context holds more than ${String(MOST_ITEMS)} ${what}s`);
  }
  return values;
}

function uuids(values: readonly string[], what: string): string {
  return listOf(values, what)
    .map((value) => uuid(value, what))
    .join(',');
}

/** The value of every setting for a context: the ones it does not use are empty. */
function settingsOf(context: Context): Record<Setting, string> {
  const settings = Object.fromEntries(SETTINGS.map((name) => [name, ''])) as Record<
    Setting,
    string
  >;
  if ('system' in context) {
    if (!SYSTEM_CONTEXTS.some((name) => name === context.system)) {
      throw new ContextError('The system context is not one of the named ones');
    }
    settings['platform.system'] = context.system;
    return settings;
  }
  const { actor } = context;
  for (const key of listOf(actor.permissions, 'permission')) {
    if (!PERMISSION_KEY.test(key)) {
      throw new ContextError(
        'A permission key of a context is not lower-case letters, digits, dots, underscores and hyphens, a hundred at most',
      );
    }
  }
  settings['platform.person'] = uuid(actor.person, 'person');
  const purpose = actor.purpose ?? '';
  if (purpose !== '' && !PERMISSION_KEY.test(purpose)) {
    throw new ContextError('The permission a context was made for is not a permission key');
  }
  settings['platform.purpose'] = purpose;
  settings['platform.permissions'] = actor.permissions.join(',');
  settings['platform.regions'] = uuids(actor.regions, 'region');
  settings['platform.seasons'] = uuids(actor.seasons, 'season');
  settings['platform.teams'] = uuids(actor.teams, 'team');
  if (actor.reason !== undefined) settings['platform.reason'] = uuid(actor.reason, 'reason');
  const conditions = actor.conditions ?? [];
  if (conditions.length > MOST_CONDITIONS) {
    throw new ContextError(`A context holds more than ${String(MOST_CONDITIONS)} conditions`);
  }
  for (const condition of conditions) {
    if (!CONDITION_NAME.test(condition)) {
      throw new ContextError(
        'A condition of a context is not lower-case letters, digits and underscores, sixty at most',
      );
    }
  }
  settings['platform.conditions'] = conditions.join(',');
  return settings;
}

function isPool<C extends Queryable>(target: C | Pool<C>): target is Pool<C> {
  return 'connect' in target && 'totalCount' in target;
}

/** The code of the server's warning that BEGIN was sent inside a transaction. */
const ALREADY_IN_TRANSACTION = '25001';

async function inTransaction<T, C extends Queryable>(
  client: C,
  settings: Record<Setting, string>,
  work: (client: C) => Promise<T>,
): Promise<T> {
  // A BEGIN inside a transaction begins nothing: the server warns and goes on, and the COMMIT below would
  // end the caller's transaction. The warning is listened for, and such a call is refused.
  const seen = { nested: false };
  const listener: NoticeListener = (notice) => {
    if (notice.code === ALREADY_IN_TRANSACTION) seen.nested = true;
  };
  const notices = noticesOf(client);
  notices?.on('notice', listener);
  try {
    await client.query('begin');
  } finally {
    notices?.off('notice', listener);
  }
  if (seen.nested) {
    throw new ContextError(
      'The connection is in a transaction already: a context begins a transaction of its own',
    );
  }
  try {
    // With the settings goes the moment this transaction began: the database reads a context only in the
    // transaction that wrote it (migrations/0002_context.sql).
    await client.query(
      `select set_config('platform.at', now()::text, true), ${SETTINGS.map((_, index) => `set_config($${String(index * 2 + 1)}, $${String(index * 2 + 2)}, true)`).join(', ')}`,
      SETTINGS.flatMap((name) => [name, settings[name]]),
    );
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
}

/**
 * Runs `work` in a transaction of its own that acts for `context`, and commits. Whatever `work` throws
 * rolls the transaction back and is thrown on. The context ends with the transaction: the connection
 * carries nothing of it to whoever uses it next.
 *
 * Given a pool, it takes one connection for the whole of it and gives it back at the end.
 */
export async function withContext<T, C extends Queryable>(
  target: C | Pool<C>,
  context: Context,
  work: (client: C) => Promise<T>,
): Promise<T> {
  // Read first: a context that cannot be written is refused before anything is sent.
  const settings = settingsOf(context);
  if (!isPool(target)) return inTransaction(target, settings, work);
  const client = await target.connect();
  try {
    return await inTransaction(client, settings, work);
  } finally {
    client.release();
  }
}
