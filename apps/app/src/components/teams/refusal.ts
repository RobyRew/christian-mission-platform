/**
 * The status a refused post of a teams' page is drawn again with (docs/slices/P2-03.md): a `TeamError` by its
 * code, with the fields at fault; a form the page did not read (400, 413, 415); anything else logged by its
 * name and code and answered 500.
 */
import { TeamError, type TeamErrorCode } from '@platform/season/teams/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: TeamErrorCode; fields: readonly string[]; status: 404 | 409 | 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<TeamErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  taken: 409,
  not_candidate: 409,
  self: 409,
  archived: 409,
  in_use: 409,
  not_published: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof TeamError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'teams page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): TeamErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
