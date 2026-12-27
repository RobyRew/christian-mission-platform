/**
 * The addresses of the review queue, the reconciliations and the export pack (docs/slices/P3-04.md, "Routes and
 * guards"). A page keeps `?lang=` through `withQuery` of
 * components/staff/paths.ts.
 */
import { teamMoneyPath } from '../paths.ts';

/**
 * The address the review queue had, which leads on to the expenses to review (docs/slices/P1-23.md, section 4). Its guard
 * is the one that says who reviews.
 */
export const REVIEW_PATH = '/admin/money/review';

/** Where the decision on one expense is posted. */
export function reviewPath(expense: string): string {
  return `${REVIEW_PATH}/${encodeURIComponent(expense)}`;
}

/** Where the season's money is closed. Read, the address leads on to the teams of Money (docs/slices/P1-23.md, section 4). */
export const RECONCILIATION_PATH = '/admin/money/reconciliation';

/** Where a team's sum is reviewed, sent back and closed. Read, the address leads on to the team's money. */
export function teamReconciliationPath(team: string): string {
  return `${RECONCILIATION_PATH}/${encodeURIComponent(team)}`;
}

/** The address the form of the export had, which leads on to its sheet. Its guard is the one that says who exports. */
export const EXPORT_PATH = '/admin/money/export';

/** What an address of Money says when the sheet of the export is open over it. */
export const EXPORT_PARAMETER = 'export';

/** The fields the sheet sends, which the second step holds and its way back carries. */
export const EXPORT_FIELDS = [
  'season',
  'format',
  'receipts',
  'narrowed',
  'team',
  'state',
  'category',
  'from',
  'to',
  'currency',
  'author',
  'document',
] as const;

/** The file of the export pack, which the form's address leads to. */
export const EXPORT_FILE_PATH = '/admin/money/export/file';

/** The packs of receipt photographs asked of a season, and where one is asked (docs/slices/P4-09.md). */
export const PACKS_PATH = '/admin/money/export/packs';

/** The ZIP of one pack, once it is ready. */
export function packPath(pack: string): string {
  return `${PACKS_PATH}/${encodeURIComponent(pack)}`;
}

/** A team's reconciliation, in the portal. */
export function portalReconciliationPath(team: string): string {
  return `${teamMoneyPath(team)}/reconciliation`;
}
