/**
 * For whom a transaction acts (docs/slices/P0-02a.md, docs/plan/03-data-and-permissions.md §3). The
 * application sets the context at the start of each transaction; the policies of the database read it
 * (migrations/0002_context.sql), and a transaction without one reads no personal row.
 *
 * This module carries a context into a transaction. What an actor's context holds is decided where access
 * is decided, in packages/core.
 */

/** The jobs with no person behind them, each with a policy of its own in the database. */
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
] as const;

export type SystemContext = (typeof SYSTEM_CONTEXTS)[number];

export interface ActorContext {
  /** The acting person's id. */
  person: string;
  /** The keys of the permissions the actor holds for the whole organisation. */
  permissions: readonly string[];
  /** The ids of the regions, seasons and teams the actor may act in. */
  regions: readonly string[];
  seasons: readonly string[];
  teams: readonly string[];
  /** The id of the recorded reason for reading sensitive data, once the actor has given one. */
  reason?: string | undefined;
}

export type Context = { actor: ActorContext } | { system: string };

/** A context that cannot be written into a transaction. Nothing has been sent to the database. */
export class ContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContextError';
  }
}

/** What a connection has to be able to do: a client of the driver, or one taken from a pool. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A list is written as its items joined by commas, so an item holds none. */
const PERMISSION_KEY = /^[a-z][a-z0-9._-]*$/;

function uuid(value: string, what: string): string {
  if (!UUID.test(value)) throw new ContextError(`The ${what} of a context is not a UUID`);
  return value;
}

function uuids(values: readonly string[], what: string): string {
  return values.map((value) => uuid(value, what)).join(',');
}

/** The settings of a context, as the names and values the database functions read. */
function settingsOf(context: Context): [name: string, value: string][] {
  if ('system' in context) {
    if (!SYSTEM_CONTEXTS.some((name) => name === context.system)) {
      throw new ContextError('The system context is not one of the named ones');
    }
    return [['platform.system', context.system]];
  }
  const { actor } = context;
  for (const key of actor.permissions) {
    if (!PERMISSION_KEY.test(key)) {
      throw new ContextError(
        'A permission key of a context is not lower-case letters, digits, dots, underscores and hyphens',
      );
    }
  }
  const settings: [string, string][] = [
    ['platform.person', uuid(actor.person, 'person')],
    ['platform.permissions', actor.permissions.join(',')],
    ['platform.regions', uuids(actor.regions, 'region')],
    ['platform.seasons', uuids(actor.seasons, 'season')],
    ['platform.teams', uuids(actor.teams, 'team')],
  ];
  if (actor.reason !== undefined) settings.push(['platform.reason', uuid(actor.reason, 'reason')]);
  return settings;
}

/**
 * Runs `work` in a transaction of its own that acts for `context`, and commits. Whatever `work` throws
 * rolls the transaction back and is thrown on. The context ends with the transaction: the connection
 * carries nothing of it to whoever uses it next.
 */
export async function withContext<T, C extends Queryable>(
  client: C,
  context: Context,
  work: (client: C) => Promise<T>,
): Promise<T> {
  // Read first: a context that cannot be written is refused before a transaction is begun.
  const settings = settingsOf(context);
  await client.query('begin');
  try {
    for (const [name, value] of settings) {
      await client.query('select set_config($1, $2, true)', [name, value]);
    }
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }
}
