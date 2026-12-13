/**
 * The refusals of what staff do with applications (docs/slices/P1-13.md, "The pieces"). A refusal carries a
 * reason and, for `invalid`, the fields at fault with their codes. Its message names the reason and the
 * fields, never a value: this error can reach a log, and what staff typed may be a note or a reason
 * (04 §7, point 3).
 */
import { charCount, normaliseText } from '@platform/forms/text';

import type { FieldError } from '../core.ts';

/**
 * - `not_found`: no such application, note or file, or none the context reaches.
 * - `stale`: the application changed since the caller read it.
 * - `move`: the application does not move from its status to the one asked for.
 * - `own`: the application is the acting person's own.
 * - `consent`: a minor without a guardian's consent in force is not accepted.
 * - `address`: the applicant has no verified address for the email.
 * - `archived`: the season is archived, and its applications change no status.
 * - `limit`: the application holds as many notes or files as it may.
 * - `invalid`: what was typed was refused; `fields` names each field and why.
 * - `too_many`: more applications than one action or one file takes.
 * - `reason`: a sensitive group opens only with a live reason, or the person is not one who gives reasons.
 */
export const STAFF_ERROR_REASONS = [
  'not_found',
  'stale',
  'move',
  'own',
  'consent',
  'address',
  'archived',
  'limit',
  'invalid',
  'too_many',
  'reason',
] as const;

export type StaffErrorReason = (typeof STAFF_ERROR_REASONS)[number];

export class StaffError extends Error {
  readonly reason: StaffErrorReason;
  /** For `invalid`: each field at fault and why; empty otherwise. */
  readonly fields: readonly FieldError[];

  constructor(reason: StaffErrorReason, fields: readonly FieldError[] = []) {
    const named = fields.map((fault) => `${fault.field} ${fault.code}`).join(', ');
    super(`Staff application ${reason}${named === '' ? '' : `: ${named}`}`);
    this.name = 'StaffError';
    this.reason = reason;
    this.fields = fields.map((fault) => ({ field: fault.field, code: fault.code }));
  }
}

/** True when `error` is a `StaffError`, of `reason` when one is given. */
export function isStaffError(error: unknown, reason?: StaffErrorReason): error is StaffError {
  return error instanceof StaffError && (reason === undefined || error.reason === reason);
}

/**
 * A text staff typed, normalised as every typed text is (P-91), with its length in code points held to
 * `least` and `most`; otherwise an `invalid` that names the field. An empty one is `required`, a shorter one
 * than `least` is `out_of_range`.
 */
export function typedText(
  field: string,
  value: unknown,
  rule: { least: number; most: number; multiline: boolean },
): string {
  const refuse = (code: FieldError['code']): StaffError =>
    new StaffError('invalid', [{ field, code }]);
  if (typeof value !== 'string') throw refuse('wrong_type');
  const normalised = normaliseText(value, rule.multiline);
  if ('error' in normalised) throw refuse(normalised.error);
  const { text } = normalised;
  if (text === '') throw refuse('required');
  const length = charCount(text);
  if (length < rule.least) throw refuse('out_of_range');
  if (length > rule.most) throw refuse('too_long');
  return text;
}
