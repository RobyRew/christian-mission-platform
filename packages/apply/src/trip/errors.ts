/**
 * The refusals of the travel form and of the contributions (docs/slices/P2-04.md). A message names its code
 * and fields, never a value a person typed.
 *
 * - `not_found`: no such season or application within reach.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the travel details or the contribution changed since the caller read them.
 * - `not_accepted`: the application is not accepted.
 * - `closed`: the season is in mission or past it, and travel details no longer change.
 * - `self`: nobody sets their own contribution.
 * - `archived`: the contributions of an archived season do not change, nor who fetches its people.
 */

export type TripErrorCode =
  'not_found' | 'invalid' | 'stale' | 'not_accepted' | 'closed' | 'self' | 'archived';

const MESSAGES: Readonly<Record<TripErrorCode, string>> = {
  not_found: 'There is no such season or application within reach',
  invalid: 'The input does not pass',
  stale: 'The travel details or the contribution have changed since they were read',
  not_accepted: 'The application is not accepted',
  closed: 'The season is in mission or past it',
  self: 'Nobody sets their own contribution',
  archived: 'The contributions of an archived season do not change',
};

export class TripError extends Error {
  readonly code: TripErrorCode;
  readonly fields?: string[];

  constructor(code: TripErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'TripError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** True when `error` is a `TripError`, of `code` when one is given. */
export function isTripError(error: unknown, code?: TripErrorCode): error is TripError {
  return error instanceof TripError && (code === undefined || error.code === code);
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The refusal each named guard of 0035_travel_contributions.sql and 0091_arrivals_figures.sql stands for. */
const GUARDS: Readonly<Record<string, TripErrorCode>> = {
  travel_details_accepted: 'not_accepted',
  travel_details_closed: 'closed',
  travel_details_fetch_archived: 'archived',
  travel_details_fetch_stale: 'stale',
  contribution_accepted: 'not_accepted',
  contribution_self: 'self',
  contribution_archived: 'archived',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard of
 * 0035 or 0091 by its constraint, another check (`invalid`), a missing application (`not_found`), row security
 * (`not_found`: what the context does not reach is not there for it), and a value the database cannot read
 * (`invalid`). The driver's message is never passed on.
 */
export function tripRefusalOf(error: unknown): TripError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514':
      return name === 'travel_details_fetch_who'
        ? new TripError('invalid', ['fetcher'])
        : new TripError(GUARDS[name] ?? 'invalid');
    case '23503':
    case '42501':
      return new TripError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new TripError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `TripError`; anything else is thrown on as it came.
 * The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw tripRefusalOf(error) ?? error;
  }
}
