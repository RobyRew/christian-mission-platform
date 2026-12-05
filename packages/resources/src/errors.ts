/**
 * The refusals of the resources package (docs/slices/P1-08.md, "packages/resources"). A message names its
 * code and fields, never a value a person typed.
 *
 * - `not_found`: no such resource, or a key or id out of form.
 * - `invalid`: the input does not pass its schema, the table refuses a value, or a published resource would
 *   be left without an item; `fields` says which.
 * - `stale`: the resource changed since the caller read it (decision 17), or a file it needs stopped being
 *   public during a publication.
 * - `not_ready`: a PDF is not processed yet.
 * - `not_visible`: a published resource would carry tags of draft seasons only (decision 7).
 * - `published`: a deletion of a published resource, which is withdrawn first (decision 16).
 * - `in_transaction`: the connection is inside a transaction, and the work needs to begin its own.
 */

export type ResourceErrorCode =
  'not_found' | 'invalid' | 'stale' | 'not_ready' | 'not_visible' | 'published' | 'in_transaction';

const MESSAGES: Readonly<Record<ResourceErrorCode, string>> = {
  not_found: 'There is no such resource',
  invalid: 'The input does not pass',
  stale: 'The resource has changed since it was read',
  not_ready: 'A file of the resource is not ready',
  not_visible: 'A published resource needs a tag of a season out of draft, or no tag',
  published: 'A published resource is withdrawn before it is deleted',
  in_transaction: 'The connection is inside a transaction',
};

/** The fields a refusal names, given as a list or as `{ fields }`. */
type FieldsDetail = readonly string[] | { fields?: readonly string[] | undefined };

function fieldsOfDetail(detail: FieldsDetail | undefined): string[] | undefined {
  if (detail === undefined) return undefined;
  const fields = Array.isArray(detail) ? detail : (detail as { fields?: readonly string[] }).fields;
  return fields === undefined ? undefined : [...fields];
}

export class ResourceError extends Error {
  readonly code: ResourceErrorCode;
  readonly fields?: string[];

  /** The message is the code's alone; `fields` names columns or input fields, never their values. */
  constructor(code: ResourceErrorCode, detail?: FieldsDetail) {
    const fields = fieldsOfDetail(detail);
    super(fields === undefined ? MESSAGES[code] : `${MESSAGES[code]}: ${fields.join(', ')}`);
    this.name = 'ResourceError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/**
 * A change failed, and its undo left public PDFs it had made public (decision 8). `cause` is the error that
 * stopped the call; `notWithdrawn` lists the ids of the assets left public. No published resource names
 * them, so no later withdrawal reaches them: the caller logs them, and they are withdrawn by hand.
 */
export class NotWithdrawnError extends Error {
  readonly notWithdrawn: string[];

  constructor(cause: unknown, notWithdrawn: readonly string[]) {
    super('The change failed and its undo left files public', { cause });
    this.name = 'NotWithdrawnError';
    this.notWithdrawn = [...notWithdrawn];
  }
}
