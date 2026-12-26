/**
 * The addresses of the staff screens of applications (docs/slices/P1-13.md, decisions 7, 8, 14 and 27; part
 * 2; docs/slices/P1-23.md, section 4). The list is `/people`; the posts of its forms and the records keep their
 * addresses under `/admin/applications`. The view of the table is in every address that leads back to it: the table's
 * own links, the detail's address and its forms, the export's page, so that "back to the table" is the same view. A view
 * is written by `viewQuery` alone, in its one order. The language a page was opened in stays in what it draws.
 *
 * What is no part of a view never goes into a link made from another page: the text of a search (decision 8),
 * `select=page`, the opened groups (`open`) and the line of what was done (`done`, `count`, `changed`).
 *
 * A record opened from Today (`?from=today`, docs/slices/P1-22.md, 3.3) stays beside what waits: every address of a
 * record drawn on it, its forms and the ones before and after it, says so again.
 *
 * `/people` alone is the season in the frame. A list of every season says so (`season=all`), and so does every address
 * made from it, its records' and their way back among them.
 *
 * A person is opened at `/people/<application>` (docs/slices/P1-23.md, section 4). What their record posts to and its
 * files keep the address they had, and the old address of the record leads on to the new one.
 */
import { EXPORT_IDS } from '@platform/apply/staff/export';
import { EVERY_SEASON, isNarrowed, type View, viewOf, viewQuery } from '@platform/apply/staff/view';
import { normalId } from '@platform/core/access/scopes';
import { LANGUAGE_PARAMETER } from '@platform/i18n';

import { languageOf } from '../staff/paths.ts';
import { FROM, FROM_TODAY, isFromToday } from '../today/from.ts';

/** The people of a season, a list. */
export const PEOPLE_PATH = '/people';
/** Where the search and the filters of the list are posted, and what stands before the id of an application. */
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

/** The record of one application. */
export function applicationPath(id: string): string {
  return `${PEOPLE_PATH}/${encodeURIComponent(id)}`;
}

/** What the posts and the files of an application stand under. */
function applicationBase(id: string): string {
  return `${APPLICATIONS_PATH}/${encodeURIComponent(id)}`;
}

/** The routes a form of the detail posts to, each by its last segment. */
export type DetailRoute =
  'status' | 'undo' | 'notes' | 'consent' | 'reason' | 'documents' | 'contribution';

export function detailRoutePath(id: string, route: DetailRoute): string {
  return `${applicationBase(id)}/${route}`;
}

/** A file of an application, answered as an attachment. */
export function documentPath(application: string, document: string): string {
  return `${applicationBase(application)}/documents/${encodeURIComponent(document)}`;
}

/** The addresses beside a record's own that are none of a record. */
const NO_RECORD: ReadonlySet<string> = new Set([
  PEOPLE_PATH,
  APPLICATIONS_PATH,
  SELECTION_STATUS_PATH,
  EXPORT_PATH,
  EXPORT_FILE_PATH,
  REASONS_PATH,
  VIEWS_PATH,
]);

/** An address of one application, or of a post of it. */
const RECORD = /^\/(?:admin\/applications|people)\/[0-9a-f]{8}-/;

/**
 * Whether an address made at `url` says that its list is of every season: one of the list itself, but for the way back
 * of a record that was opened from no list, and whatever is made where the address says it already.
 */
function saysEvery(path: string, view: View, url: URL): boolean {
  if (view.season !== undefined) return false;
  if (url.searchParams.get('season') === EVERY_SEASON) return true;
  return path === PEOPLE_PATH && !RECORD.test(url.pathname);
}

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
  const query = new URLSearchParams([
    ...(saysEvery(path, view, url) ? [['season', EVERY_SEASON]] : []),
    ...viewQuery(view),
  ]);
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
  return viewAddress(PEOPLE_PATH, { ...view, ...change, page }, url, extra);
}

/**
 * Where an address the list had before leads on to (docs/slices/P1-23.md, section 4): the same view at `/people`, with
 * the season as it was named, by its id or its slug. One that narrowed the list and named no season was of every
 * season, and says so; one that said nothing is the season in the frame.
 */
export function leadOn(url: URL, extra: Readonly<Record<string, string>> = {}): string {
  const view = viewOfUrl(url);
  const named = url.searchParams.getAll('season');
  const narrowed = isNarrowed({ ...view, season: undefined });
  const season = named.length === 1 ? named[0] : narrowed ? EVERY_SEASON : undefined;
  const query = new URLSearchParams([
    ...(season === undefined ? [] : [['season', season]]),
    // The view with its season: the columns it has without being asked are those of a list of one.
    ...[...viewQuery(view)].filter(([name]) => name !== 'season'),
    ...Object.entries(extra),
  ]);
  const language = languageOf(url);
  if (language !== undefined) query.set(LANGUAGE_PARAMETER, language);
  const text = query.toString();
  return text === '' ? PEOPLE_PATH : `${PEOPLE_PATH}?${text}`;
}

/**
 * The applications an address of the list names as ticked (`tick`, repeated), each once and as many as one post takes;
 * undefined for an address that names none. A value that is no id is left out, so that what is made of an address of
 * ticked people never holds anybody else.
 */
export function ticksOf(url: URL): string[] | undefined {
  const given = url.searchParams.getAll('tick');
  if (given.length === 0) return undefined;
  const ids = given.map(normalId).filter((id) => id !== undefined);
  return [...new Set(ids)].slice(0, EXPORT_IDS);
}

/** The list of the season of `view` with nothing narrowed, in its usual order and columns. */
export function everyoneOf(view: Pick<View, 'season'>): View {
  return viewOf(new URLSearchParams(view.season === undefined ? {} : { season: view.season }));
}

/** The groups a detail's address names as opened (`open`, repeated). */
export function openedGroups(url: URL): ReadonlySet<string> {
  return new Set(url.searchParams.getAll('open'));
}
