/**
 * What the file store, an upload and an asset refuse (docs/slices/P1-03.md). A message names no file, no
 * content of a file and no value of a setting: it says which rule was met, and the code says it to a caller.
 */

export type StoreErrorCode = 'key' | 'content_type' | 'io';

const STORE_MESSAGES: Readonly<Record<StoreErrorCode, string>> = {
  key: 'The key of a file is not of the form the store takes',
  content_type:
    'The content type of a file is not of the form the store takes, or not the one its key holds',
  io: 'The file store could not be read or written',
};

/**
 * A key out of pattern, a content type out of form or other than the one the key holds, or a failure of
 * the medium.
 */
export class StoreError extends Error {
  readonly code: StoreErrorCode;
  /** The key the store was asked for, as it was given. */
  readonly key: string;

  constructor(code: StoreErrorCode, key: string) {
    super(STORE_MESSAGES[code]);
    this.name = 'StoreError';
    this.code = code;
    this.key = key;
  }
}

export type UploadErrorCode = 'type' | 'too_large';

const UPLOAD_MESSAGES: Readonly<Record<UploadErrorCode, string>> = {
  type: 'The file is not of a kind that is accepted here',
  too_large: 'The file is larger than its kind may be',
};

/** An upload that is not of an accepted kind, or over its kind's size. */
export class UploadError extends Error {
  readonly code: UploadErrorCode;

  constructor(code: UploadErrorCode) {
    super(UPLOAD_MESSAGES[code]);
    this.name = 'UploadError';
    this.code = code;
  }
}

export type AssetErrorCode = 'not_found' | 'not_ready' | 'in_use' | 'in_transaction';

const ASSET_MESSAGES: Readonly<Record<AssetErrorCode, string>> = {
  not_found: 'There is no such file',
  not_ready: 'The file is not ready: its variants are not made, or could not be',
  in_use: 'The file is referred to by another row and stays',
  in_transaction: 'The connection is inside a transaction of its caller',
};

/** What a stored file refuses: it is not there, not ready, still referred to, or the connection is taken. */
export class AssetError extends Error {
  readonly code: AssetErrorCode;
  /** The id that was asked for; empty when no id was part of the call. */
  readonly id: string;

  constructor(code: AssetErrorCode, id: string) {
    super(ASSET_MESSAGES[code]);
    this.name = 'AssetError';
    this.code = code;
    this.id = id;
  }
}

/**
 * A round of processing in which the processing of an image threw. The other images were processed and
 * their outcomes are kept: `outcomes` holds them, `first` the first error that was thrown. The message says
 * nothing of either.
 */
export class PendingError<Outcome> extends Error {
  readonly outcomes: readonly Outcome[];
  readonly first: unknown;

  constructor(outcomes: readonly Outcome[], first: unknown) {
    super('An image could not be processed; the others of the round were');
    this.name = 'PendingError';
    this.outcomes = outcomes;
    this.first = first;
  }
}
