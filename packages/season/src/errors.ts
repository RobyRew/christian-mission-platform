/**
 * The refusals of the season engine (docs/slices/P1-01.md, "packages/season"). A message names its code and
 * fields, never a value a person typed.
 *
 * - `not_found`: no such season, or no such region.
 * - `invalid`: the input does not pass its schema; `fields` says which.
 * - `stale`: the season changed since the caller read it (decision 17).
 * - `not_allowed`: a person may not make that change of state (decision 7).
 * - `not_ready`: a blocking item of the readiness check stands; `items` lists them (decision 12).
 * - `in_transaction`: the connection is inside a transaction, and the work needs to begin its own.
 * - `not_candidate`: the person may not be a region's contact (decision 6).
 * - `taken`: a region is added under a key another region has (part 2, ruling 41); `fields` is `key`.
 */
import type { PageKey } from '@platform/content/blocks';

/** An item of the readiness check: named by codes and keys, never by a text (decision 12). */
export interface ReadinessItem {
  code: string;
  weight: 'blocking' | 'warning';
  field?: string;
  page?: PageKey;
  block?: string;
  locale?: 'ro' | 'es';
  region?: string;
  variable?: string;
  /** The id of a resource (docs/slices/P1-08.md, decision 15). */
  resource?: string;
  /** The key of a question of the application definition (docs/slices/P1-12.md, decision 29). */
  question?: string;
}

export type SeasonErrorCode =
  | 'not_found'
  | 'invalid'
  | 'stale'
  | 'not_allowed'
  | 'not_ready'
  | 'in_transaction'
  | 'not_candidate'
  | 'taken';

const MESSAGES: Readonly<Record<SeasonErrorCode, string>> = {
  not_found: 'There is no such season or region',
  invalid: 'The input does not pass',
  stale: 'The season has changed since it was read',
  not_allowed: 'That change of state is not one a person may make',
  not_ready: 'A blocking item of the readiness check stands',
  in_transaction: 'The connection is inside a transaction',
  not_candidate: 'The person may not be the contact of that region',
  taken: 'Another region has that key',
};

export class SeasonError extends Error {
  readonly code: SeasonErrorCode;
  readonly fields?: string[];
  readonly items?: ReadinessItem[];

  constructor(code: SeasonErrorCode, detail: { fields?: string[]; items?: ReadinessItem[] } = {}) {
    super(MESSAGES[code]);
    this.name = 'SeasonError';
    this.code = code;
    if (detail.fields !== undefined) this.fields = detail.fields;
    if (detail.items !== undefined) this.items = detail.items;
  }
}
