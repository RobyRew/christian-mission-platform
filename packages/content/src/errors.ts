/**
 * What the content package refuses (docs/slices/P1-04.md). No message holds a text of a page.
 */

/**
 * - `blank`: a text a published block needs is missing.
 * - `too_long`, `too_few`, `too_many`: a text or a list outside its limit.
 * - `markup`, `control_character`: what no text may hold.
 * - `link`: an address a link may not have.
 * - `type`: an unknown block type or field, or a value of the wrong kind.
 * - `duplicate_key`, `position`: two blocks with one key; a hero that is not the first block.
 * - `too_large`: the blocks as a whole are beyond their size.
 * - `not_ready`: a picture that is not processed yet, or is no picture.
 */
export type BlockErrorCode =
  | 'blank'
  | 'too_long'
  | 'too_few'
  | 'too_many'
  | 'markup'
  | 'control_character'
  | 'link'
  | 'type'
  | 'duplicate_key'
  | 'position'
  | 'too_large'
  | 'not_ready';

/** One fault of a page's blocks: the key of the block (empty for the page as a whole), the field as a path. */
export interface BlockError {
  block: string;
  /** A dotted path into the block, such as `items.2.value.ro`. */
  field: string;
  code: BlockErrorCode;
}

/**
 * - `not_found`: no such page, or no such published revision.
 * - `not_a_draft`, `no_draft`: the revision is published; the page has no draft.
 * - `invalid`: the blocks do not pass; `errors` says where.
 * - `stale`: the draft changed since the caller read it.
 * - `not_ready`: a picture of the draft is not ready to be published; `errors` says which.
 * - `in_transaction`: the connection is inside a transaction, and the work needs to begin its own.
 */
export type ContentErrorCode =
  'not_found' | 'not_a_draft' | 'no_draft' | 'invalid' | 'stale' | 'not_ready' | 'in_transaction';

const MESSAGES: Readonly<Record<ContentErrorCode, string>> = {
  not_found: 'There is no such page or revision',
  not_a_draft: 'The revision is published and does not change',
  no_draft: 'The page has no draft',
  invalid: 'The blocks do not pass',
  stale: 'The draft has changed since it was read',
  not_ready: 'A picture of the draft is not ready',
  in_transaction: 'The connection is inside a transaction',
};

export class ContentError extends Error {
  readonly code: ContentErrorCode;
  readonly errors?: BlockError[];

  constructor(code: ContentErrorCode, errors?: BlockError[]) {
    super(MESSAGES[code]);
    this.name = 'ContentError';
    this.code = code;
    if (errors !== undefined) this.errors = errors;
  }
}

/**
 * A publication failed, and its undo left public pictures it had made public (docs/slices/P1-04.md, ruling
 * 18). `cause` is the error that stopped the publication; `notWithdrawn` lists the ids of the pictures left
 * public. No published revision names them, so no later publication withdraws them: the caller logs them,
 * and they are withdrawn by hand.
 */
export class NotWithdrawnError extends Error {
  readonly notWithdrawn: string[];

  constructor(cause: unknown, notWithdrawn: string[]) {
    super('The publication failed and its undo left pictures public', { cause });
    this.name = 'NotWithdrawnError';
    this.notWithdrawn = notWithdrawn;
  }
}
