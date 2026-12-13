/**
 * The refusals of the data lifecycle (docs/slices/P4-02.md). A message names its code, never a value a person
 * typed.
 *
 * - `invalid`: an id, a rule or a number does not pass.
 * - `not_found`: the person, the request or the export is not one the context reaches.
 * - `own`: the actor's own data, which nobody exports or erases for themselves here.
 * - `exists`: the person's erasure is decided already.
 * - `erased`: the person's data was erased already: there is nothing left to export.
 * - `mismatch`: the request is not of the kind the step answers (an export for a request to erase).
 * - `too_large`: the export would pass the size a file of the table holds.
 * - `bounds`: a period out of its bounds (choice 7).
 * - `unconfirmed`: an erasure posted without the box that confirms it.
 */

export type LifecycleErrorCode =
  | 'invalid'
  | 'not_found'
  | 'own'
  | 'exists'
  | 'erased'
  | 'mismatch'
  | 'too_large'
  | 'bounds'
  | 'unconfirmed';

const MESSAGES: Readonly<Record<LifecycleErrorCode, string>> = {
  invalid: 'The id, the rule or the number does not pass',
  not_found: 'The context reaches no such person, request or export',
  own: 'Nobody exports or erases their own data here',
  exists: 'The erasure of the person is decided already',
  erased: 'The data of the person was erased already',
  mismatch: 'The request is not of the kind this step answers',
  too_large: 'The export would pass the size a file holds',
  bounds: 'The period is out of its bounds',
  unconfirmed: 'The erasure is not confirmed',
};

export class LifecycleError extends Error {
  readonly code: LifecycleErrorCode;

  constructor(code: LifecycleErrorCode) {
    super(MESSAGES[code]);
    this.name = 'LifecycleError';
    this.code = code;
  }
}

/** True when `error` is a `LifecycleError`. */
export function isLifecycleError(error: unknown): error is LifecycleError {
  return error instanceof LifecycleError;
}
