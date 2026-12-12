/**
 * The addresses of the page editor (docs/slices/P1-04.md, rulings 30 and 48). The editor and the list are
 * drawn through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`; the preview names its
 * language in `lang` itself, which is also the language its frame is drawn in. The language the editor or
 * the history was drawn in goes to the preview in a parameter of its own (`editor`), and the preview's links
 * back carry it as their `lang`: a person who previews another language returns as they left.
 */
import type { PageKey } from '@platform/content/blocks';
import type { Locale } from '@platform/i18n';

import { EDITOR_LANGUAGE_PARAMETER } from '../staff/paths.ts';

export const PAGES_PATH = '/admin/pages';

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

/** A variant of a picture a revision of a page uses, from the private store (ruling 35). */
export function pageFilePath(asset: string, width: number, format: 'avif' | 'webp'): string {
  return `${PAGES_PATH}/files/${asset}/${String(width)}.${format}`;
}
