/**
 * The status a page of statistics, of the audit explorer or of the system is drawn with after a refusal
 * (docs/slices/P2-13.md): a `ReportError` by its code, with the fields at fault (a filter of the address or a
 * choice of a form, 422); a form the page did not read (400, 413, 415); anything else logged by its name and
 * code and answered 500.
 */
import { ReportError, type ReportErrorCode } from '@platform/db/reports/errors';

import { failure, formRefusalOf } from '../staff/refusal.ts';

export type Refusal =
  | { kind: 'refused'; code: ReportErrorCode; fields: readonly string[]; status: 422 }
  | { kind: 'form'; status: 400 | 413 | 415 }
  | { kind: 'failed'; status: 500 };

export function refusalOf(error: unknown, where: { requestId: string; page: string }): Refusal {
  if (error instanceof ReportError) {
    return { kind: 'refused', code: error.code, fields: error.fields, status: 422 };
  }
  const form = formRefusalOf(error);
  if (form !== undefined) return form;
  return failure(error, 'report page failed', where);
}
