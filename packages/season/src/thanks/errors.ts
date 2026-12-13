/**
 * The refusals of a season's thank-you and of the past seasons of the portal (docs/slices/P4-01.md). A message
 * names its code, never a value a person sent: this error can reach a log.
 *
 * - `not_found`: no such season, or none the context reaches.
 * - `invalid`: the input does not pass; `fields` names the fields at fault (`title.en`, `body.ro`…).
 * - `stale`: the thank-you changed since the page was drawn (another version, or one written or removed).
 * - `archived`: the thank-you of an archived season does not change.
 */
export const THANKS_ERROR_CODES = ['not_found', 'invalid', 'stale', 'archived'] as const;

export type ThanksErrorCode = (typeof THANKS_ERROR_CODES)[number];

export class ThanksError extends Error {
  readonly code: ThanksErrorCode;
  readonly fields: readonly string[];

  constructor(code: ThanksErrorCode, fields: readonly string[] = []) {
    super(`Thanks ${code}`);
    this.name = 'ThanksError';
    this.code = code;
    this.fields = fields;
  }
}

/** True when `error` is a `ThanksError`, of `code` when one is given. */
export function isThanksError(error: unknown, code?: ThanksErrorCode): error is ThanksError {
  return error instanceof ThanksError && (code === undefined || error.code === code);
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/**
 * The refusal a database error stands for, or nothing for one this module does not name: the guard of
 * 0050 `season_thanks_archived` (`archived`), another check (`invalid`), a foreign key or row security
 * (`not_found`: what the context does not reach is not there for it), a value the database cannot read
 * (`invalid`). The driver's message is never passed on.
 */
export function thanksRefusalOf(error: unknown): ThanksError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  switch (code) {
    case '23514':
      return new ThanksError(constraint === 'season_thanks_archived' ? 'archived' : 'invalid');
    case '23503':
    case '42501':
      return new ThanksError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new ThanksError('invalid')
        : undefined;
  }
}

/** Runs `work` and turns a refusal of the database into a `ThanksError`; anything else is thrown on. */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw thanksRefusalOf(error) ?? error;
  }
}
