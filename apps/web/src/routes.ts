/**
 * The page files of this service and the addresses they answer, read when the service is built. The
 * navigation and the sitemap are made from them, so a page appears in both by existing.
 */
import { pagePaths } from './navigation.ts';

/** Every page file, as its place under this directory. */
export const PAGE_FILES: readonly string[] = Object.keys(import.meta.glob('./pages/**/*.astro'));

/** The addresses of the pages of the site: without the error pages and the preview pages. */
export const PAGE_PATHS: readonly string[] = pagePaths(PAGE_FILES);
