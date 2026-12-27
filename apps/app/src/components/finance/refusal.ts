/**
 * The status a refused post of a money page is drawn again with (docs/slices/P3-01.md): a `FinanceError` by
 * its code, with the fields at fault; a form the page did not read (400, 413, 415); anything else logged by
 * its name and code and answered 500.
 */
import { FinanceError, type FinanceErrorCode } from '@platform/season/finance/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: FinanceErrorCode; fields: readonly string[]; status: 404 | 409 | 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

/** The status of each refusal: what is not there 404, what does not pass 422, a conflict 409. */
const STATUS: Readonly<Record<FinanceErrorCode, 404 | 409 | 422>> = {
  not_found: 404,
  invalid: 422,
  stale: 409,
  taken: 409,
  archived: 409,
  over_budget: 422,
  under_budget: 422,
  currency_fixed: 409,
  not_leader: 422,
  untold: 409,
  self: 409,
  not_yours: 409,
  done: 409,
  state: 409,
  category: 422,
  correction: 422,
  future: 422,
  full: 409,
  pending: 409,
  locked: 409,
  closed: 409,
  waiting: 409,
};

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof FinanceError) {
    return {
      kind: 'refused',
      code: error.code,
      fields: error.fields ?? [],
      status: STATUS[error.code],
    };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'money page failed', where);
}

/** The code a refusal is told by. */
export function refusalCode(refusal: Refusal): FinanceErrorCode | 'form' | 'failed' {
  return refusal.kind === 'refused' ? refusal.code : refusal.kind;
}

/** The fields at fault of a refusal, for the form that was posted. */
export function faultsOf(refusal: Refusal | undefined): ReadonlySet<string> {
  return new Set(refusal?.kind === 'refused' ? refusal.fields : []);
}

/** Whether a save of the plan was refused for what somebody else set between its reading and it. */
export function changedMeanwhile(refusal: Refusal | undefined): boolean {
  return refusal?.kind === 'refused' && (refusal.code === 'stale' || refusal.code === 'taken');
}

/** Whether the plan asks why the teams were given more than the season has: it was refused for that, or was told. */
export function asksReason(
  faults: ReadonlySet<string>,
  posted: Readonly<Record<string, string>> | undefined,
): boolean {
  return faults.has('reason') || (posted?.['reason'] ?? '') !== '';
}

/** A refusal of the plan for the line over its form, which marks the fields itself: a team's sum has no name in words. */
export function withoutFields(refusal: Refusal | undefined): Refusal | undefined {
  return refusal?.kind === 'refused' ? { ...refusal, fields: [] } : refusal;
}
