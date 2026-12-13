/**
 * The refusals of the statistics, the audit explorer and the system panels (docs/slices/P2-13.md). A message
 * names its code and fields, never a value a person typed.
 *
 * - `invalid`: a filter or a choice does not pass; `fields` says which.
 * - `not_taken`: the report is not one the person may take.
 */

export type ReportErrorCode = 'invalid' | 'not_taken';

const MESSAGES: Readonly<Record<ReportErrorCode, string>> = {
  invalid: 'The filter or the choice does not pass',
  not_taken: 'The report is not one the person may take',
};

export class ReportError extends Error {
  readonly code: ReportErrorCode;
  readonly fields: readonly string[];

  constructor(code: ReportErrorCode, fields: readonly string[] = []) {
    super(MESSAGES[code]);
    this.name = 'ReportError';
    this.code = code;
    this.fields = fields;
  }
}

/** True when `error` is a `ReportError`. */
export function isReportError(error: unknown): error is ReportError {
  return error instanceof ReportError;
}
