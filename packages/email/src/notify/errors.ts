/**
 * The refusals of notifications and push devices (docs/slices/P2-12.md). A message names its code, never a
 * value a person sent.
 *
 * - `not_found`: no such notification or device of the context's person.
 * - `invalid`: a post that is not of the form asked: an id, a kind, a device's keys.
 * - `unknown_service`: a device's endpoint is not on a host of the browsers' push services (choice 7).
 */
export type NotifyErrorCode = 'not_found' | 'invalid' | 'unknown_service';

const MESSAGES: Readonly<Record<NotifyErrorCode, string>> = {
  not_found: 'There is no such notification or device of this person',
  invalid: 'The input does not pass',
  unknown_service: 'The endpoint is not on a host of a known push service',
};

export class NotifyError extends Error {
  readonly code: NotifyErrorCode;

  constructor(code: NotifyErrorCode) {
    super(MESSAGES[code]);
    this.name = 'NotifyError';
    this.code = code;
  }
}
