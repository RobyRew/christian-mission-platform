/**
 * The refusals of testimonials and the gallery (docs/slices/P2-09.md). A message names its code and fields,
 * never a value a person typed.
 *
 * - `not_found`: no such testimonial, picture or season within reach.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the row changed since the caller read it.
 * - `exists`: the person already sent a testimonial of that season.
 * - `no_consent`: a testimonial without a consent is not published, nor a picture without that of who is seen on it.
 * - `names_place`: a testimonial names a region at most, never a village or a team (P-300).
 * - `not_visible`: its season is still a draft.
 * - `not_ready`: its picture is not processed yet, or failed.
 * - `published`: what is shown is withdrawn before it is changed or deleted.
 * - `withdrawn`: a testimonial its author withdrew is not shown again.
 * - `forbidden`: the context may not record a guardian's consent.
 * - `in_transaction`: a function that opens its own transactions was given a connection inside one.
 */

export type ShowcaseErrorCode =
  | 'not_found'
  | 'invalid'
  | 'stale'
  | 'exists'
  | 'no_consent'
  | 'names_place'
  | 'not_visible'
  | 'not_ready'
  | 'published'
  | 'withdrawn'
  | 'forbidden'
  | 'in_transaction';

const MESSAGES: Readonly<Record<ShowcaseErrorCode, string>> = {
  not_found: 'There is no such testimonial, picture or season within reach',
  invalid: 'The input does not pass',
  stale: 'The row has changed since it was read',
  exists: 'A testimonial of that season was sent already',
  no_consent: 'A testimonial and a picture are published with a consent',
  names_place: 'A testimonial names a region at most',
  not_visible: 'Its season is a draft',
  not_ready: 'Its picture is not ready',
  published: 'It is shown: withdraw it first',
  withdrawn: 'Its author withdrew it',
  forbidden: 'The context may not do this',
  in_transaction: 'The connection is inside a transaction',
};

export class ShowcaseError extends Error {
  readonly code: ShowcaseErrorCode;
  readonly fields?: string[];

  constructor(code: ShowcaseErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'ShowcaseError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/**
 * A change that failed after it made pictures public, whose undo left some of them public: `cause` is the
 * failure, `notWithdrawn` the assets still public.
 */
export class NotWithdrawnError extends Error {
  readonly notWithdrawn: string[];

  constructor(cause: unknown, notWithdrawn: readonly string[]) {
    super('The change failed and its undo left pictures public', { cause });
    this.name = 'NotWithdrawnError';
    this.notWithdrawn = [...notWithdrawn];
  }
}

interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/**
 * What each named check of 0040_showcase.sql, 0070_consent_tasks_retention.sql and 0108_pictures_testimonials.sql
 * stands for: a code of its own, or `invalid` on a field.
 */
const CHECKS: Readonly<Record<string, ShowcaseError>> = {
  testimonial_shown: new ShowcaseError('published'),
  testimonial_deleted: new ShowcaseError('published'),
  gallery_item_deleted: new ShowcaseError('published'),
  testimonial_withdrawn: new ShowcaseError('withdrawn'),
  testimonial_visible: new ShowcaseError('not_visible', ['season']),
  gallery_item_visible: new ShowcaseError('not_visible', ['season']),
  testimonial_publishable: new ShowcaseError('no_consent'),
  // 0070: the author is under 18, so the consent is a guardian's, which the form names as its giver.
  testimonial_minor_consent: new ShowcaseError('invalid', ['givenBy']),
  gallery_item_publishable: new ShowcaseError('invalid', ['alt']),
  // 0108: who is seen on a picture agreed to it, for as long as it is shown; the words of a testimonial.
  gallery_item_consent: new ShowcaseError('no_consent', ['consent']),
  gallery_item_shown: new ShowcaseError('published', ['consent']),
  testimonial_names_place: new ShowcaseError('names_place', ['quote']),
  testimonial_original: new ShowcaseError('invalid', ['quote']),
  testimonial_quote_check: new ShowcaseError('invalid', ['quote']),
  testimonial_name_check: new ShowcaseError('invalid', ['name']),
  testimonial_place_check: new ShowcaseError('invalid', ['place']),
  gallery_item_alt_check: new ShowcaseError('invalid', ['alt']),
  gallery_item_caption_check: new ShowcaseError('invalid', ['caption']),
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named check
 * (its code), another check (`invalid`), the one testimonial a person and season (`exists`), a foreign key
 * (`not_found`), the guardian's consent (`forbidden`), row security (`not_found`: what the context does not
 * reach is not there for it), a value the database cannot read (`invalid`). The driver's message is never
 * passed on.
 */
export function showcaseRefusalOf(error: unknown): ShowcaseError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514': {
      const named = CHECKS[name];
      return named === undefined
        ? new ShowcaseError('invalid')
        : new ShowcaseError(named.code, named.fields);
    }
    case '23505':
      return name === 'testimonial_author_season'
        ? new ShowcaseError('exists', ['season'])
        : new ShowcaseError('stale');
    case '23503':
      return new ShowcaseError('not_found');
    case '42501':
      return name === 'testimonial_guardian_consent'
        ? new ShowcaseError('forbidden', ['givenBy'])
        : new ShowcaseError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new ShowcaseError('invalid')
        : undefined;
  }
}

/** Runs `work` and turns a refusal of the database into a `ShowcaseError`; anything else is thrown on. */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw showcaseRefusalOf(error) ?? error;
  }
}

export function isShowcaseError(value: unknown, code?: ShowcaseErrorCode): value is ShowcaseError {
  return value instanceof ShowcaseError && (code === undefined || value.code === code);
}
