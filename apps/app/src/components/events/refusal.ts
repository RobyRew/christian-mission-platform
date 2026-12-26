/**
 * The status a refused post of an events' page is drawn again with (docs/slices/P2-07.md): an `EventError`
 * by its code, with the fields at fault; a form the page did not read (400, 413, 415); anything else logged
 * by its name and code and answered 500.
 */
import { EventError, type EventErrorCode } from '@platform/season/events/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: EventErrorCode; fields: readonly string[]; status: 404 | 409 | 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<EventErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  no_person: 409,
  not_public: 409,
  too_many: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof EventError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'events page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): EventErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
