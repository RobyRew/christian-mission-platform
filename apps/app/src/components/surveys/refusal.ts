/**
 * The status a refused post of a page of surveys is drawn again with (docs/slices/P3-07.md): a `SurveyError`
 * by its code, with the fields and the answers at fault; a form the page did not read (400, 413, 415);
 * anything else logged by its name and code and answered 500.
 */
import { SurveyError, type SurveyErrorCode } from '@platform/season/surveys/errors';
import type { AnswerError } from '@platform/forms/validate';

import { type Failure, failure, type FormStatus, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | {
      kind: 'refused';
      code: SurveyErrorCode;
      fields: readonly string[];
      answers: readonly AnswerError[];
      status: 404 | 409 | 422;
    }
  | FormStatus
  | Failure;

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<SurveyErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  not_draft: 409,
  not_open: 409,
  archived: 409,
  no_questions: 422,
  unsupported_question: 422,
  no_audience: 422,
  secret_team: 409,
  closed: 409,
  sent: 409,
  too_soon: 409,
  answers: 422,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof SurveyError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields,
      answers: error.answers,
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'surveys page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): SurveyErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}

/** Whether a read was refused as not there: the page answers 404. */
export function isMissing(refusal: Refusal | undefined): boolean {
  return refusal?.kind === 'refused' && refusal.code === 'not_found';
}
