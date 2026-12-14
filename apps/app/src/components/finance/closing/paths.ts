/**
 * The addresses of the review queue, the reconciliations, the summary and the export pack
 * (docs/slices/P3-04.md, "Routes and guards"). A page keeps `?lang=` through `withQuery` of
 * components/staff/paths.ts.
 */
import { teamMoneyPath } from '../paths.ts';

/** The submitted expenses waiting for the reader's decision. */
export const REVIEW_PATH = '/admin/money/review';

/** One waiting expense and its decision. */
export function reviewPath(expense: string): string {
  return `${REVIEW_PATH}/${encodeURIComponent(expense)}`;
}

/** Where each team's reconciliation stands, and the season's close. */
export const RECONCILIATION_PATH = '/admin/money/reconciliation';

/** One team's reconciliation, in the control panel. */
export function teamReconciliationPath(team: string): string {
  return `${RECONCILIATION_PATH}/${encodeURIComponent(team)}`;
}

/** The season summary. */
export const SUMMARY_PATH = '/admin/money/summary';

/** The form of the export pack. */
export const EXPORT_PATH = '/admin/money/export';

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
