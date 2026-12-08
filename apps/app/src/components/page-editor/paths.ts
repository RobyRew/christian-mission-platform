/**
 * The addresses of the page editor (docs/slices/P1-04.md, rulings 30 and 48). The editor and the list are
 * drawn through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`; the preview names its
 * language in `lang` itself, which is also the language its frame is drawn in. The language the editor or
 * the history was drawn in goes to the preview in a parameter of its own (`editor`), and the preview's links
 * back carry it as their `lang`: a person who previews another language returns as they left.
 */
import type { PageKey } from '@platform/content/blocks';
import { isLocale, LANGUAGE_PARAMETER, type Locale } from '@platform/i18n';

export const PAGES_PATH = '/admin/pages';

/** The parameter of a preview's address that names the language of the page it was opened from. */
export const EDITOR_LANGUAGE_PARAMETER = 'editor';

/** The editor of a page, and where each of its forms posts. */
export function pagePath(key: PageKey): string {
  return `${PAGES_PATH}/${key}`;
}

/** The upload of a picture into a field of the draft (ruling 33). */
export function uploadPath(key: PageKey): string {
  return `${pagePath(key)}/upload`;
}

/** The published revisions of a page, each with its preview and a form that restores it. */
export function historyPath(key: PageKey): string {
  return `${pagePath(key)}/history`;
}

/**
 * The preview of the draft or of a revision, in one of the three languages (ruling 34), with the language of
 * the page it is opened from (`editor`), when there is one, for its links back (ruling 48).
 */
export function previewPath(
  key: PageKey,
  revision: 'draft' | number,
  locale: Locale,
  editor: Locale | undefined,
): string {
  const query = new URLSearchParams({ revision: String(revision), lang: locale });
  if (editor !== undefined) query.set(EDITOR_LANGUAGE_PARAMETER, editor);
  return `${pagePath(key)}/preview?${query.toString()}`;
}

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

/** A variant of a picture a revision of a page uses, from the private store (ruling 35). */
export function pageFilePath(asset: string, width: number, format: 'avif' | 'webp'): string {
  return `${PAGES_PATH}/files/${asset}/${String(width)}.${format}`;
}
