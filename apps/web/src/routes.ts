/**
 * The addresses of the pages this service has, read from its page files when it is built. The navigation
 * and the sitemap are made from it, so a page appears in both by existing.
 */
import { pagePaths } from './navigation.ts';

export const PAGE_PATHS: readonly string[] = pagePaths(
  Object.keys(import.meta.glob('./pages/**/*.astro')),
);
