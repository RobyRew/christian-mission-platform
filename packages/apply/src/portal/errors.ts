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
