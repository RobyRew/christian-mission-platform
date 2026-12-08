/**
 * The addresses a staff editor draws (docs/slices/P1-01.md, part 2, ruling 44; docs/slices/P1-04.md, ruling
 * 29). A page opened with `?lang=` keeps it in the addresses it draws and in the redirect after a post, so
 * that the reader stays in the language they chose; any other parameter of the address is left behind, so
 * that a form posted from a page opened with `?done=` does not carry it.
 */
import { isLocale, LANGUAGE_PARAMETER } from '@platform/i18n';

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
