/**
 * The addresses a staff editor draws (docs/slices/P1-01.md, part 2, ruling 44; docs/slices/P1-04.md, ruling
 * 29). A page opened with `?lang=` keeps it in the addresses it draws and in the redirect after a post, so
 * that the reader stays in the language they chose; any other parameter of the address is left behind, so
 * that a form posted from a page opened with `?done=` does not carry it. The one exception is the season chosen in the
 * frame (docs/slices/P1-22.md, section 2): a page of the organisation says it only in its address, and its links keep it.
 */
import { isLocale, LANGUAGE_PARAMETER, type Locale } from '@platform/i18n';

/** The language a page was opened in by its address, when it was. */
export function languageOf(url: URL): string | undefined {
  const value = url.searchParams.get(LANGUAGE_PARAMETER);
  return value !== null && isLocale(value) ? value : undefined;
}

/** The parameter of an address that names a season (src/panel/season.ts). */
const SEASON = 'season';

/**
 * The pages of the office that read `season` themselves: the one they show, or a filter that may be taken off. What
 * their links say of a season they write out, so nothing is added to them.
 */
export const OWN_SEASON: ReadonlySet<string> = new Set([
  '/admin/applications',
  '/admin/applications/export',
  '/admin/contributions',
  '/admin/money',
  '/admin/money/advances',
  '/admin/money/budget',
  '/admin/money/categories',
  '/admin/money/expenses',
  '/admin/money/export',
  '/admin/money/export/packs',
  '/admin/money/reconciliation',
  '/admin/money/review',
  '/admin/money/summary',
  '/messages/surveys',
  '/money',
  '/money/contributions',
  '/money/expenses',
  '/money/kinds',
  '/people',
  '/people/arrivals',
  '/people/figures',
]);

/**
 * Whether a path is of the office: the start of the app, what is still under `/admin`, and the places that have the
 * short address of docs/slices/P1-23.md, section 4, whose guards are the office's.
 */
export const inOffice = (path: string): boolean =>
  path === '/' ||
  // Not what stands under it: the links of a person's own calendar are of no season.
  path === '/calendar' ||
  // The choice of one's own notices keeps an address under `/settings`, for the emails that name it.
  /^\/(?:admin|people|everyone|teams|messages|money|materials|website|season|calendar\/tasks|settings(?!\/notifications))(\/|$)/.test(
    path,
  );

/**
 * The season the page at `url` carries for the frame: what the frame wrote into the address of a page that is of no
 * season itself. A form that is sent by address (`get`) names it in a field of its own, as it names the language.
 */
export function seasonCarried(url: URL): string | undefined {
  if (!inOffice(url.pathname) || OWN_SEASON.has(url.pathname)) return undefined;
  const season = url.searchParams.get(SEASON);
  return season !== null && /^[\w-]{1,100}$/.test(season) ? season : undefined;
}

/**
 * The same for a link to `path`. Without it a press on a message or on a person drew the frame of the season that
 * stands anyway, while another was chosen. A path that names a season says its own.
 */
const carriedTo = (path: string, url: URL): string | undefined =>
  inOffice(path) && !/^\/admin\/seasons\/(?!new$)/.test(path) ? seasonCarried(url) : undefined;

/**
 * `path` with `parameters`, with the season the frame carries, and with the language of `url` when the page was opened
 * with one. The parameters' values are written escaped.
 */
export function withQuery(
  path: string,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  const query = new URLSearchParams(parameters);
  const season = query.has(SEASON) ? undefined : carriedTo(path, url);
  if (season !== undefined) query.set(SEASON, season);
  const language = languageOf(url);
  if (language !== undefined) query.set(LANGUAGE_PARAMETER, language);
  const text = query.toString();
  return text === '' ? path : `${path}?${text}`;
}

/**
 * The parameter of a preview's address that names the language of the page it was opened from, since `lang`
 * names the language the preview is drawn in (docs/slices/P1-04.md, ruling 48; docs/slices/P1-11.md).
 */
export const EDITOR_LANGUAGE_PARAMETER = 'editor';

/** The language a preview's address names for its links back, when it names one of the three. */
export function editorLanguageOf(url: URL): Locale | undefined {
  const value = url.searchParams.get(EDITOR_LANGUAGE_PARAMETER);
  return isLocale(value) ? value : undefined;
}

/**
 * A link back from a preview to `path`: with the language of the page the preview was opened from as its
 * `lang`, and without one when the preview's address names none, so that the page is drawn in the language
 * the request resolves to, not in the preview's.
 */
export function backPath(path: string, url: URL): string {
  const language = editorLanguageOf(url);
  return language === undefined ? path : `${path}?${LANGUAGE_PARAMETER}=${language}`;
}
