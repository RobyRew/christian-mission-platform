/**
 * The status a refused post of a page of campaigns, announcements or the newsletter is drawn again with
 * (docs/slices/P2-08.md): a `CampaignError` by its code, with the fields at fault; a form the page did not
 * read (400, 413, 415); anything else logged by its name and code and answered 500.
 */
import { CampaignError, type CampaignErrorCode } from '@platform/email/campaigns/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | {
      kind: 'refused';
      code: CampaignErrorCode;
      fields: readonly string[];
      status: 403 | 404 | 409 | 422;
    }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<CampaignErrorCode, 403 | 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  unknown_variable: 422,
  stale: 409,
  not_draft: 409,
  not_scheduled: 409,
  incomplete: 422,
  no_audience: 422,
  secret_team: 409,
  out_of_reach: 403,
  no_address: 409,
  too_many_tests: 409,
  archived: 409,
  not_state: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof CampaignError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'campaigns page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): CampaignErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}
