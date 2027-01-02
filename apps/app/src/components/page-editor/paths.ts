/**
 * The addresses of the page editor (docs/slices/P1-04.md, ruling 30; docs/slices/P1-23.md, section 4). The list and the
 * page that is open are read in Website; every form posts under `/admin/pages`, where the page in the frame and its
 * pictures are read too. What is open in the editor is the rest of the address (./view.ts).
 */
import type { PageKey } from '@platform/content/blocks';

/** The place Website: the list of its pages, with the first page open beside it (docs/slices/P1-23.md, section 4). */
export const WEBSITE_PATH = '/website';

/** A page of the site in its editor. */
export function websitePath(key: PageKey): string {
  return `${WEBSITE_PATH}/${key}`;
}

/** Where the forms of the editor post; a read of it leads to the editor. */
export const PAGES_PATH = '/admin/pages';

/** The page as visitors see it, for the editor's frame. */
export function canvasPath(key: PageKey): string {
  return `${pagePath(key)}/canvas`;
}

/** Where a part is saved as it is typed. */
export function savePath(key: PageKey): string {
  return `${pagePath(key)}/save`;
}

/** Where the words and the picture of the season's opening are saved, which the home page shows. */
export const OPENING_PATH = `${PAGES_PATH}/home/opening`;

/** Where each form of the editor of a page posts. */
export function pagePath(key: PageKey): string {
  return `${PAGES_PATH}/${key}`;
}

/** The upload of a picture into a field of the draft (ruling 33). */
export function uploadPath(key: PageKey): string {
  return `${pagePath(key)}/upload`;
}

/** A variant of a picture a revision of a page uses, from the private store (ruling 35). */
export function pageFilePath(asset: string, width: number, format: 'avif' | 'webp'): string {
  return `${PAGES_PATH}/files/${asset}/${String(width)}.${format}`;
}

/** Where visitors read a page: an address of the site, and for the words that stand inside another page, that page. */
export const SITE_PATHS: Readonly<Record<PageKey, string>> = {
  home: '/',
  rules: '/rules',
  mission: '/rules',
  resources: '/rules',
  calendar: '/rules',
  about: '/about',
  contact: '/about',
  'get-involved': '/get-involved',
  privacy: '/privacy',
  terms: '/terms',
};
