/**
 * The status a refused post of the testimonials or of the pictures is drawn again with
 * (docs/slices/P2-09.md): a `ShowcaseError` by its code, with the fields at fault; a form the page did not
 * read (400, 413, 415); anything else logged by its name and code and answered 500.
 */
import { ShowcaseError, type ShowcaseErrorCode } from '@platform/showcase/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | {
      kind: 'refused';
      code: ShowcaseErrorCode;
      fields: readonly string[];
      status: 403 | 404 | 409 | 422 | 500;
    }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** What is not there 404; what does not pass 422; a conflict with the row's state 409; a right 403. */
const STATUS: Readonly<Record<ShowcaseErrorCode, 403 | 404 | 409 | 422 | 500>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  exists: 409,
  no_consent: 409,
  names_place: 409,
  not_visible: 409,
  not_ready: 409,
  published: 409,
  withdrawn: 409,
  forbidden: 403,
  in_transaction: 500,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof ShowcaseError && error.code !== 'in_transaction') {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'showcase page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): ShowcaseErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
