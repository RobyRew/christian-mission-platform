/**
 * The routes of this service (docs/slices/P0-02c.md): each with the methods it answers, and the page files
 * among them with the addresses they answer, read when the service is built. The navigation and the sitemap
 * are made from the page files, so a page appears in both by existing.
 *
 * The public site holds no session, so every route here is open to a visitor and the list names no guard.
 * A test fails when a route file has no entry or an entry no file.
 */
import { allowedMethods, type Method } from '@platform/core/routes';

import { pagePaths } from './navigation.ts';

/**
 * Every route of the site, under the pattern the router matches it by, with the methods it answers.
 * `HEAD` goes wherever `GET` does. A visitor reads (PUB-13): a route that takes another method is a form a
 * visitor may send, and names it here.
 */
export const ROUTES: Readonly<Record<string, readonly Method[]>> = {
  // The home page (docs/slices/P1-06.md).
  '/': ['GET'],
  '/404': ['GET'],
  '/500': ['GET'],
  '/files/[name]': ['GET'],
  '/healthz': ['GET'],
  // The icon of the site (docs/slices/P1-21.md, "Icons").
  '/icons/[icon]': ['GET'],
  '/preview/blocks': ['GET'],
  '/preview/not-found': ['GET'],
  '/preview/shell': ['GET'],
  '/robots.txt': ['GET'],
  '/sitemap.xml': ['GET'],
  // The six content pages (docs/slices/P1-07.md, part 1).
  '/about': ['GET'],
  '/get-involved': ['GET'],
  '/mission': ['GET'],
  '/privacy': ['GET'],
  '/rules': ['GET'],
  '/terms': ['GET'],
  // The key dates of the seasons (docs/slices/P1-S2.md).
  '/calendar': ['GET'],
  // One of its rows as a calendar file ("Add to calendar").
  '/calendar/[date].ics': ['GET'],
  // The Share popup as a page (docs/slices/P1-21.md, "Without a script, and /share").
  '/share': ['GET'],
  // The panel of the popup alone, which the page's script asks for.
  '/share/panel': ['GET'],
  // The public resources (docs/slices/P1-08.md, part 1).
  '/resources': ['GET'],
  // Testimonials and the gallery (docs/slices/P2-09.md).
  '/testimonials': ['GET'],
  '/gallery': ['GET'],
  '/gallery/[item]': ['GET'],
  // Contact and location proposals (docs/slices/P1-09.md, part 1): each page takes its form's post.
  '/contact': ['GET', 'POST'],
  '/contact/location': ['GET', 'POST'],
  // The newsletter box (docs/slices/P1-S3.md): the page takes the footer's hand-over and its own form's post.
  '/newsletter': ['GET', 'POST'],
  // The donate action's post, counted and passed on to the provider (docs/slices/P1-10.md, part 2).
  '/donate': ['GET', 'POST'],
};

/** What a route without an entry answers: one the framework adds to a build (`/_image`) is only read. */
const READ: readonly Method[] = ['GET', 'HEAD'];

/**
 * The methods a route answers by a list of routes: those of its entry with `HEAD` wherever `GET` is, and a
 * read only for a route without an entry. A route is named by the pattern the router matched, not by the
 * address as written: the router decodes an address before it matches it. The middleware asks with
 * `ROUTES`.
 */
export function methodsFor(
  routes: Readonly<Record<string, readonly Method[]>>,
  pattern: string,
): readonly Method[] {
  const named = Object.hasOwn(routes, pattern) ? routes[pattern] : undefined;
  return named === undefined ? READ : allowedMethods(named);
}

/**
 * Every file under the pages, as its place under this directory. Each is a route: a test fails for a file
 * that is neither an `.astro` page nor a `.ts` endpoint.
 */
export const ROUTE_FILES: readonly string[] = Object.keys(import.meta.glob('./pages/**/*'));

/** Every page file, as its place under this directory. */
export const PAGE_FILES: readonly string[] = Object.keys(import.meta.glob('./pages/**/*.astro'));

/** The addresses of the pages of the site: without the error pages and the preview pages. */
export const PAGE_PATHS: readonly string[] = pagePaths(PAGE_FILES);
