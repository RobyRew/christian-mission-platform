/**
 * The refusals of the fields a device adds to a write (docs/slices/P3-06.md), by name:
 *
 * - `invalid`: the key is not one a device makes;
 * - `owner`: the form was drawn for another person than the one who sends it (choice 8).
 */
export type SyncErrorCode = 'invalid' | 'owner';

const MESSAGES: Readonly<Record<SyncErrorCode, string>> = {
  invalid: 'The key of the write is not one a device makes',
  owner: 'The write was drawn for another person',
};

export class SyncError extends Error {
  readonly code: SyncErrorCode;

  constructor(code: SyncErrorCode) {
    super(MESSAGES[code]);
    this.name = 'SyncError';
    this.code = code;
  }
}
