/**
 * The refusals of the people directory, the merges, the suspensions and the list of churches
 * (docs/slices/P2-01.md). A refusal carries a reason and, for `invalid`, the fields at fault. Its message names
 * the reason and the fields, never a value: a name typed or read from a workbook is personal data.
 */
import { charCount, normaliseText } from '@platform/forms/text';

import type { FieldError } from '../core.ts';

/**
 * - `not_found`: no such person or church, or none the context reaches.
 * - `same`: a person or a church merged into itself.
 * - `merge`: the person has an account, an application or a role, or is merged already, or the other person
 *   is merged.
 * - `own`: the acting person's own account.
 * - `account`: the person has no account to suspend.
 * - `state`: the account is suspended already, or is not.
 * - `taken`: the name is another church's, or one of its spellings.
 * - `stale`: the church changed since the caller read it.
 * - `invalid`: what was typed was refused; `fields` names each field and why.
 */
export const PEOPLE_ERROR_REASONS = [
  'not_found',
  'same',
  'merge',
  'own',
  'account',
  'state',
  'taken',
  'stale',
  'invalid',
] as const;

export type PeopleErrorReason = (typeof PEOPLE_ERROR_REASONS)[number];

export class PeopleError extends Error {
  readonly reason: PeopleErrorReason;
  /** For `invalid`: each field at fault and why; empty otherwise. */
  readonly fields: readonly FieldError[];

  constructor(reason: PeopleErrorReason, fields: readonly FieldError[] = []) {
    const named = fields.map((fault) => `${fault.field} ${fault.code}`).join(', ');
    super(`People ${reason}${named === '' ? '' : `: ${named}`}`);
    this.name = 'PeopleError';
    this.reason = reason;
    this.fields = fields.map((fault) => ({ field: fault.field, code: fault.code }));
  }
}

/** True when `error` is a `PeopleError`, of `reason` when one is given. */
export function isPeopleError(error: unknown, reason?: PeopleErrorReason): error is PeopleError {
  return error instanceof PeopleError && (reason === undefined || error.reason === reason);
}

/** Whether a value is an id in the form the database writes: a UUID in lower case. */
export function isLowerId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  );
}

/** Refuses as `not_found` a value that is no id: nothing could be found by it. */
export function requireId(value: unknown): string {
  if (!isLowerId(value)) throw new PeopleError('not_found');
  return value;
}

/**
 * A one-line text, normalised as every typed text is (P-91), held to `least` and `most` code points;
 * otherwise an `invalid` that names `field`.
 */
export function lineText(field: string, value: unknown, least: number, most: number): string {
  const refuse = (code: FieldError['code']): PeopleError =>
    new PeopleError('invalid', [{ field, code }]);
  if (typeof value !== 'string') throw refuse('wrong_type');
  const normalised = normaliseText(value, false);
  if ('error' in normalised) throw refuse(normalised.error);
  const text = normalised.text.replace(/\s+/g, ' ').trim();
  if (text === '') throw refuse('required');
  const length = charCount(text);
  if (length < least) throw refuse('out_of_range');
  if (length > most) throw refuse('too_long');
  return text;
}

/** The SQLSTATE and the constraint of a refusal of the database, when it carries them. */
export function sqlState(error: unknown): { code?: string; constraint?: string } {
  if (typeof error !== 'object' || error === null) return {};
  const { code, constraint } = error as { code?: unknown; constraint?: unknown };
  return {
    ...(typeof code === 'string' ? { code } : {}),
    ...(typeof constraint === 'string' ? { constraint } : {}),
  };
}
