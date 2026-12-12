/**
 * The addresses a staff editor draws (docs/slices/P1-01.md, part 2, ruling 44; docs/slices/P1-04.md, ruling
 * 29). A page opened with `?lang=` keeps it in the addresses it draws and in the redirect after a post, so
 * that the reader stays in the language they chose; any other parameter of the address is left behind, so
 * that a form posted from a page opened with `?done=` does not carry it.
 */
import { isLocale, LANGUAGE_PARAMETER, type Locale } from '@platform/i18n';

/** The language a page was opened in by its address, when it was. */
export function languageOf(url: URL): string | undefined {
  const value = url.searchParams.get(LANGUAGE_PARAMETER);
  return value !== null && isLocale(value) ? value : undefined;
}

/**
 * `path` with `parameters`, and with the language of `url` when the page was opened with one. The
 * parameters' values are written escaped.
 */
export function withQuery(
  path: string,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  const query = new URLSearchParams(parameters);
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
