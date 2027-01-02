/**
 * The refusals of the application's functions (docs/slices/P1-12.md, "The pieces"). A refusal carries a
 * code and, for `invalid`, the fields at fault with their codes, for `incomplete` the steps still to do, for
 * `limit` the seconds to wait when they are known. Its message names the code, the fields and the steps,
 * never a value: this error can reach a log, and an answer may be sensitive (04 §7, point 3).
 */
import type { FieldError } from './core.ts';
import type { StepKey } from './steps.ts';

/**
 * - `not-found`: no such application of this person, or no such season.
 * - `closed`: the season does not take applications now, or a consent has no published text to name.
 * - `exists`: the person already has an application for this season.
 * - `stale`: the save carries a version older than the row's (another device saved since).
 * - `invalid`: the input was refused; `fields` names each field and why.
 * - `form-changed`: a later version of the season's questions was published since the form was drawn.
 * - `texts-changed`: a consent was posted under another text than the one that stands, or under none.
 * - `incomplete`: a step does not pass `submit` mode; `steps` names them.
 * - `already`: the application was already sent with another submission.
 * - `not-editable`: the status no longer takes changes from the applicant.
 * - `limit`: a limit of saves or of guardian requests was reached.
 * - `declined`: the guardian said no, and their details were written anew since they were asked.
 * - `gone`: a guardian's link that can no longer be used.
 * - `email-held`: the verified address is held by another person, or is a suspended one's.
 */
export type ApplyErrorCode =
  | 'not-found'
  | 'closed'
  | 'exists'
  | 'stale'
  | 'invalid'
  | 'form-changed'
  | 'texts-changed'
  | 'incomplete'
  | 'already'
  | 'not-editable'
  | 'limit'
  | 'declined'
  | 'gone'
  | 'email-held';

export const APPLY_ERROR_CODES: readonly ApplyErrorCode[] = [
  'not-found',
  'closed',
  'exists',
  'stale',
  'invalid',
  'form-changed',
  'texts-changed',
  'incomplete',
  'already',
  'not-editable',
  'limit',
  'declined',
  'gone',
  'email-held',
];

export class ApplyError extends Error {
  readonly code: ApplyErrorCode;
  /** For `invalid`: each field at fault and why; empty otherwise. */
  readonly fields: FieldError[];
  /** For `incomplete`: the steps that do not pass `submit` mode; empty otherwise. */
  readonly steps: StepKey[];
  /** For `limit`: the seconds until the limit takes another attempt, when its counter says; else undefined. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: ApplyErrorCode,
    detail: {
      fields?: readonly FieldError[];
      steps?: readonly StepKey[];
      retryAfterSeconds?: number;
    } = {},
  ) {
    const fields = detail.fields ?? [];
    const steps = detail.steps ?? [];
    const named = [
      ...fields.map((error) => `${error.field} ${error.code}`),
      ...steps.map((step) => `step ${step}`),
    ];
    super(named.length > 0 ? `Application ${code}: ${named.join(', ')}` : `Application ${code}`);
    this.name = 'ApplyError';
    this.code = code;
    this.fields = fields.map((error) => ({ field: error.field, code: error.code }));
    this.steps = [...steps];
    this.retryAfterSeconds = detail.retryAfterSeconds;
  }
}

/**
 * The claim of a suspended person's account, or of the address of a suspended person who has no account
 * (`claim_person`, packages/db/migrations/0080_loose_ends.sql). To whoever claims it is an address held here,
 * `email-held`: only the staff are told of a suspension. Its name tells the two apart in a log.
 */
export class SuspendedPersonError extends ApplyError {
  constructor() {
    super('email-held');
    this.name = 'SuspendedPersonError';
  }
}

/** True when `error` is an `ApplyError`, of `code` when one is given. */
export function isApplyError(error: unknown, code?: ApplyErrorCode): error is ApplyError {
  return error instanceof ApplyError && (code === undefined || error.code === code);
}
