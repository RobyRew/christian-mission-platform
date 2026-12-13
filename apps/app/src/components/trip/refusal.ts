/**
 * The status a refused post of a page of travel or contributions is drawn again with (docs/slices/P2-04.md):
 * a `TripError` by its code, with the fields at fault; a form the page did not read (400, 413, 415); anything
 * else logged by its name and code and answered 500.
 */
import { TripError, type TripErrorCode } from '@platform/apply/trip/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: TripErrorCode; fields: readonly string[]; status: 404 | 409 | 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<TripErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  not_accepted: 409,
  closed: 409,
  self: 409,
  archived: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof TripError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'trip page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): TripErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
