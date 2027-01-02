/**
 * The refusals of the events and the feeds (docs/slices/P2-07.md). A message names its code and fields,
 * never a value a person typed.
 *
 * - `not_found`: no such event, season, region, team or feed link within reach.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the event changed since the caller read it.
 * - `no_person`: the account has no person yet, so it has no calendar of its own.
 * - `not_public`: the event is not one to tell the newsletter: not public, not shown by the public site,
 *   cancelled or begun (docs/slices/P4-07.md, choice 9).
 * - `too_many`: the person has five live calendar links (docs/slices/P1-24.md, section 6).
 */

export type EventErrorCode =
  'not_found' | 'invalid' | 'stale' | 'no_person' | 'not_public' | 'too_many';

const MESSAGES: Readonly<Record<EventErrorCode, string>> = {
  not_found: 'There is no such event, season, region, team or feed link within reach',
  invalid: 'The input does not pass',
  stale: 'The event has changed since it was read',
  no_person: 'The account has no person yet',
  not_public: 'The event is not a public one that has not begun',
  too_many: 'The person has five live calendar links',
};

export class EventError extends Error {
  readonly code: EventErrorCode;
  readonly fields?: string[];

  constructor(code: EventErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'EventError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The field of the form each named check of 0038_events.sql and 0101_day_programme.sql stands for. */
const CHECKS: Readonly<Record<string, string>> = {
  event_time_zone: 'timeZone',
  event_period: 'endsOn',
  event_audience: 'visibility',
  event_teams: 'team',
  event_programme: 'visibility',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named check of
 * 0038 (`invalid` on its field), the most links a person has (0094: `too_many`), another check (`invalid`),
 * a foreign key (`not_found`: the season, region, team or role is not there), row security (`not_found`: what
 * the context does not reach is not there for it), and a value the database cannot read (`invalid`). The
 * driver's message is never passed on.
 */
export function eventRefusalOf(error: unknown): EventError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514': {
      if (name === 'calendar_feed_token_most') return new EventError('too_many');
      const field = CHECKS[name];
      return new EventError('invalid', field === undefined ? undefined : [field]);
    }
    // A programme its team no longer reads, or one the team has a row of its own for: somebody was faster.
    case '23505':
      return name === 'event_replaces_once' ? new EventError('stale') : undefined;
    case '23503':
      return new EventError('not_found');
    case '42501':
      return new EventError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new EventError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into an `EventError`; anything else is thrown on as it
 * came. The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw eventRefusalOf(error) ?? error;
  }
}

export function isEventError(value: unknown): value is EventError {
  return value instanceof EventError;
}
