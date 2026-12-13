/**
 * The status a refused post of the thank-you tab is drawn again with (docs/slices/P4-01.md): a `ThanksError`
 * by its code, with the fields at fault; a form the page did not read (400, 413, 415); anything else logged by
 * its name and code and answered 500.
 */
import { ThanksError, type ThanksErrorCode } from '@platform/season/thanks/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: ThanksErrorCode; fields: readonly string[]; status: 404 | 409 | 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** What is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<ThanksErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  archived: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof ThanksError) {
    return { kind: 'refused', code: error.code, fields: error.fields, status: STATUS[error.code] };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'thanks page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): ThanksErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
