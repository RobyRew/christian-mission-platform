/**
 * The navigation of the public site (docs/slices/P1-22.md, section 2, "The site"): three pages in the bar, the menu and
 * the footer, and the legal pages in the footer. An entry appears only when its page exists and has something to show
 * (`shown-pages.ts`). The other pages are opened from where they belong: the gallery from the pictures of the home
 * page, the newsletter from its field.
 */
import { GIVE_PATH } from '@platform/content/components/give.ts';
import { LEGAL_PATHS } from '@platform/core/identity';
import type { MessageKey } from '@platform/i18n';

export interface LaunchPage {
  /** The key of the page's name in the messages: the name it has at its head. */
  name: MessageKey;
  path: string;
  /** Pages of the site, or the legal pages, which only the footer lists. */
  group: 'site' | 'legal';
  /** What the page holds, the quiet line under its name in the menu of a phone. */
  line?: MessageKey;
}

/** The pages of the navigation, in the order it shows them. */
export const LAUNCH_PAGES: readonly LaunchPage[] = [
  { name: 'nav.rules', path: '/rules', group: 'site', line: 'nav.rules.line' },
  { name: 'pages.about.title', path: '/about', group: 'site', line: 'nav.about.line' },
  { name: 'shell.donate', path: GIVE_PATH, group: 'site', line: 'nav.donate.line' },
  { name: 'nav.privacy', path: LEGAL_PATHS.privacy, group: 'legal' },
  { name: 'nav.terms', path: LEGAL_PATHS.terms, group: 'legal' },
];

export interface Navigation {
  /** The pages of the site: the bar, the menu and the footer. */
  site: LaunchPage[];
  /** The legal pages: the footer. */
  legal: LaunchPage[];
}

/** The navigation for a site that has pages at `paths`. */
export function navigation(
  paths: ReadonlySet<string>,
  pages: readonly LaunchPage[] = LAUNCH_PAGES,
): Navigation {
  const existing = pages.filter((page) => paths.has(page.path));
  return {
    site: existing.filter((page) => page.group === 'site'),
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
