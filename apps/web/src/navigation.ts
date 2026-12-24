/**
 * The navigation of the public site (docs/slices/P1-05.md): the launch pages in the order they are shown,
 * of which an entry appears only when its page exists and has something to show (`shown-pages.ts`).
 */
import { LEGAL_PATHS } from '@platform/core/identity';
import type { MessageKey } from '@platform/i18n';

export interface LaunchPage {
  /** The key of the page's name in the messages. */
  name: MessageKey;
  path: string;
  /** Pages of the site, or the legal pages, which only the footer lists. */
  group: 'site' | 'legal';
}

/** The pages the site launches with (decision A-28), in the order the navigation shows them. */
export const LAUNCH_PAGES: readonly LaunchPage[] = [
  { name: 'nav.mission', path: '/mission', group: 'site' },
  { name: 'nav.about', path: '/about', group: 'site' },
  { name: 'nav.resources', path: '/resources', group: 'site' },
  { name: 'nav.getInvolved', path: '/get-involved', group: 'site' },
  { name: 'nav.rules', path: '/rules', group: 'site' },
  { name: 'nav.calendar', path: '/calendar', group: 'site' },
  { name: 'nav.testimonials', path: '/testimonials', group: 'site' },
  { name: 'nav.gallery', path: '/gallery', group: 'site' },
  { name: 'nav.contact', path: '/contact', group: 'site' },
  { name: 'nav.privacy', path: LEGAL_PATHS.privacy, group: 'legal' },
  { name: 'nav.terms', path: LEGAL_PATHS.terms, group: 'legal' },
];

/** The bar shows at most this many links (docs/plan/05-design.md §5). */
export const BAR_LINKS = 4;

export interface Navigation {
  /** The links of the bar on a wide screen. */
  bar: LaunchPage[];
  /** Every page of the site: the menu and the footer. */
  site: LaunchPage[];
  /** The legal pages: the footer. */
  legal: LaunchPage[];
}

/** The pages the menu sheet sets as large rows, in this order; it sets every other one small, in two columns. */
const MENU_MAIN: readonly string[] = ['/mission', '/about', '/get-involved', '/calendar'];

/** The pages of the menu sheet in its two groups. */
export function menuOf(site: readonly LaunchPage[]): { main: LaunchPage[]; rest: LaunchPage[] } {
  return {
    main: MENU_MAIN.flatMap((path) => site.filter((page) => page.path === path)),
    rest: site.filter((page) => !MENU_MAIN.includes(page.path)),
  };
}

/** The navigation for a site that has pages at `paths`. */
export function navigation(
  paths: ReadonlySet<string>,
  pages: readonly LaunchPage[] = LAUNCH_PAGES,
): Navigation {
  const existing = pages.filter((page) => paths.has(page.path));
  const site = existing.filter((page) => page.group === 'site');
  return {
    bar: site.slice(0, BAR_LINKS),
    site,
    legal: existing.filter((page) => page.group === 'legal'),
  };
}

/**
 * The address a page file answers, from its place under `pages`: `./pages/about.astro` is `/about` and
 * `./pages/mission/index.astro` is `/mission`. A file that answers no fixed address of the site gives
 * nothing: the error pages, a page with a parameter in its name, the preview pages, and the Share popup as a page,
 * which stands in no menu and not in the sitemap (docs/slices/P1-21.md).
 */
export function pathOfPageFile(file: string): string | undefined {
  const match = /^\.\/pages\/(.*)\.astro$/.exec(file);
  if (match?.[1] === undefined) return undefined;
  const route = match[1].replace(/(^|\/)index$/, '');
  if (route === '404' || route === '500' || route === 'share' || route === 'share/panel')
    return undefined;
  if (route.includes('[') || route.split('/').some((part) => part.startsWith('_')))
    return undefined;
  if (route === 'preview' || route.startsWith('preview/')) return undefined;
  return `/${route}`;
}

/** The addresses of the pages the files give, sorted. */
export function pagePaths(files: readonly string[]): string[] {
  return files
    .map(pathOfPageFile)
    .filter((path): path is string => path !== undefined)
    .sort();
}
