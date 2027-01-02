/**
 * The refusals of the portal's own pages (docs/slices/P2-02.md). Its message names the code, never a value:
 * this error can reach a log.
 *
 * - `invalid`: the input was refused (a language or a kind that is none, an id that is none).
 * - `not_found`: no such request, or none the context reaches.
 * - `exists`: the person has an open request of that kind already.
 * - `closed`: the request is closed already.
 * - `own`: staff do not close a request of their own.
 * - `no_person`: the account is linked to no person, and nothing of it is kept to change.
 */
export const PORTAL_ERROR_CODES = [
  'invalid',
  'not_found',
  'exists',
  'closed',
  'own',
  'no_person',
] as const;

export type PortalErrorCode = (typeof PORTAL_ERROR_CODES)[number];

export class PortalError extends Error {
  readonly code: PortalErrorCode;

  constructor(code: PortalErrorCode) {
    super(`Portal ${code}`);
    this.name = 'PortalError';
    this.code = code;
  }
}

/** True when `error` is a `PortalError`, of `code` when one is given. */
export function isPortalError(error: unknown, code?: PortalErrorCode): error is PortalError {
  return error instanceof PortalError && (code === undefined || error.code === code);
}

/** Why the words of a correction were not taken: none, more than `CORRECTION_LONGEST`, or signs a text may not hold. */
export type WordsFault = 'missing' | 'long' | 'markup' | 'control_character';

/**
 * A correction was asked for without words that say what is wrong. A refusal of its own and not a code of
 * `PortalError`: the step draws it at its field, and only a person's own page can meet it. It never holds the words.
 */
export class WordsRefused extends Error {
  readonly fault: WordsFault;

  constructor(fault: WordsFault) {
    super(`Correction words ${fault}`);
    this.name = 'WordsRefused';
    this.fault = fault;
  }
}

/** True when `error` is a `WordsRefused`. */
export function isWordsRefused(error: unknown): error is WordsRefused {
  return error instanceof WordsRefused;
}

/**
 * What is still to do of a request about personal data before it can be marked done (docs/slices/P1-22.md, repair 5):
 *
 * - `copy`: no file of the export is kept for a request to export;
 * - `erase`: nobody has decided the erasure asked for;
 * - `erasing`: the erasure is decided and the job has not carried it out.
 */
export type RequestWork = 'copy' | 'erase' | 'erasing';

/**
 * A request about personal data was to be marked done while its work was not. A refusal of its own and not a code of
 * `PortalError`: it says what is still to do, and only the pages of staff can meet it.
 */
export class RequestUndone extends Error {
  readonly work: RequestWork;

  constructor(work: RequestWork) {
    super(`Request undone ${work}`);
    this.name = 'RequestUndone';
    this.work = work;
  }
}

/** True when `error` is a `RequestUndone`. */
export function isRequestUndone(error: unknown): error is RequestUndone {
  return error instanceof RequestUndone;
}
