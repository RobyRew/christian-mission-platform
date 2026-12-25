/**
 * The addresses of the staff screens of applications (docs/slices/P1-13.md, decisions 7, 8, 14 and 27; part
 * 2). The view of the table is in every address that leads back to it: the table's own links, the detail's
 * address and its forms, the export's page, so that "back to the table" is the same view. A view is written
 * by `viewQuery` alone, in its one order. The language a page was opened in stays in what it draws.
 *
 * What is no part of a view never goes into a link made from another page: the text of a search (decision 8),
 * `select=page`, the opened groups (`open`) and the line of what was done (`done`, `count`, `changed`).
 *
 * A record opened from Today (`?from=today`, docs/slices/P1-22.md, 3.3) stays beside what waits: every address of a
 * record drawn on it, its forms and the ones before and after it, says so again.
 */
import { type View, viewOf, viewQuery } from '@platform/apply/staff/view';
import { LANGUAGE_PARAMETER } from '@platform/i18n';

import { languageOf } from '../staff/paths.ts';
import { FROM, FROM_TODAY, isFromToday } from '../today/from.ts';

/** The table of applications. */
export const APPLICATIONS_PATH = '/admin/applications';
/** The change of a selection, or of one row of the table. */
export const SELECTION_STATUS_PATH = '/admin/applications/status';
/** The export's page. */
export const EXPORT_PATH = '/admin/applications/export';
/** The export's file. */
export const EXPORT_FILE_PATH = '/admin/applications/export/file';
/** The reasons given to open sensitive groups. */
export const REASONS_PATH = '/admin/applications/reasons';
/** The saved views of the table (docs/slices/P1-S4.md). */
export const VIEWS_PATH = '/admin/applications/views';

/** The detail of one application. */
export function applicationPath(id: string): string {
  return `${APPLICATIONS_PATH}/${encodeURIComponent(id)}`;
}

/** The routes a form of the detail posts to, each by its last segment. */
export type DetailRoute = 'status' | 'undo' | 'notes' | 'consent' | 'reason' | 'documents';

export function detailRoutePath(id: string, route: DetailRoute): string {
  return `${applicationPath(id)}/${route}`;
}

/** A file of an application, answered as an attachment. */
export function documentPath(application: string, document: string): string {
  return `${applicationPath(application)}/documents/${encodeURIComponent(document)}`;
}

/** The addresses beside a record's own that are none of a record. */
const NO_RECORD: ReadonlySet<string> = new Set([
  APPLICATIONS_PATH,
  SELECTION_STATUS_PATH,
  EXPORT_PATH,
  EXPORT_FILE_PATH,
  REASONS_PATH,
  VIEWS_PATH,
]);

/**
 * `path` with the view's parameters, then `extra` (a list for a repeated parameter), then the language the
 * page was opened in.
 */
export function viewAddress(
  path: string,
  view: View,
  url: URL,
  extra: Readonly<Record<string, string | readonly string[]>> = {},
): string {
  const query = viewQuery(view);
  for (const [name, value] of Object.entries(extra)) {
    if (typeof value === 'string') query.append(name, value);
    else for (const each of value) query.append(name, each);
  }
  if (isFromToday(url) && !NO_RECORD.has(path)) query.set(FROM, FROM_TODAY);
  const language = languageOf(url);
  if (language !== undefined) query.set(LANGUAGE_PARAMETER, language);
  const text = query.toString();
  return text === '' ? path : `${path}?${text}`;
}

/** The view an address names (`viewOf`), read from a page's own address. */
export function viewOfUrl(url: URL): View {
  return viewOf(url.searchParams);
}

/** The table at `view`, changed by `change`, on its first page unless the change names one. */
export function tableAddress(
  url: URL,
  view: View,
  change: Partial<View> = {},
  extra: Readonly<Record<string, string | readonly string[]>> = {},
): string {
  const page = change.page ?? (Object.keys(change).length === 0 ? view.page : 1);
  return viewAddress(APPLICATIONS_PATH, { ...view, ...change, page }, url, extra);
}

/** The groups a detail's address names as opened (`open`, repeated). */
export function openedGroups(url: URL): ReadonlySet<string> {
  return new Set(url.searchParams.getAll('open'));
}
