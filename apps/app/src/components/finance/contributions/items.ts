/**
 * What a box or a button of a contribution posts (docs/slices/P1-22.md, 3.6): the application with the version the row
 * was read with, so that one who changed since is left as they are.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import type { ContributionRow } from '@platform/apply/trip/contributions';
import { TripError } from '@platform/apply/trip/errors';
import { normalId } from '@platform/core/access/scopes';

import { remindedRows } from '../../applications/remind.ts';
import { FieldFaults } from '../../staff/form.ts';

/** One contribution of a post, with the version it was read with; null while it had no row. */
export interface Named {
  application: string;
  expected: number | null;
}

/** The value a box or a button posts for a row. */
export const itemOf = ({
  application,
  version,
}: Pick<ContributionRow, 'application' | 'version'>): string =>
  `${application}:${version === null ? '' : String(version)}`;

const ITEM = /^([^:]+):([1-9][0-9]{0,8})?$/;

const invalid = (): TripError => new TripError('invalid', ['item']);

/** The contributions of a post: 1 to 50, each once and in form; anything else is `invalid` on `item`. */
export function itemsOf(form: URLSearchParams): Named[] {
  const given = form.getAll('item');
  if (given.length === 0 || given.length > EXPORT_IDS) throw invalid();
  const items = given.map((value): Named => {
    const [, id = '', version] = ITEM.exec(value) ?? [];
    const application = normalId(id);
    if (application === undefined) throw invalid();
    return { application, expected: version === undefined ? null : Number(version) };
  });
  if (new Set(items.map(({ application }) => application)).size < items.length) throw invalid();
  return items;
}

/** The people a reminder names, with a version or without one; refused as the others are. */
export function remindedOf(form: URLSearchParams): string[] {
  try {
    return remindedRows(form);
  } catch (error) {
    if (error instanceof FieldFaults) throw invalid();
    throw error;
  }
}

/**
 * The rows a post says are ticked, those the question before a reminder left out (`left`) among them, to draw them
 * ticked again. A box posts its version, which the button that reminds everybody does not.
 */
export function tickedOf(form: URLSearchParams): string[] {
  return [...form.getAll('item'), ...form.getAll('left')]
    .map((value) => normalId(ITEM.exec(value)?.[1] ?? ''))
    .filter((id) => id !== undefined);
}
