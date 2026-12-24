/**
 * The language chosen in the menu of the panel's picture (docs/slices/P1-22.md, section 2: "The language is saved on
 * the person"): where its form posts, and the page it comes back to.
 */
import { LANGUAGE_PARAMETER } from '@platform/i18n';

import { pathOf, PANEL_HOME, type Place } from './nav.ts';

/** Where the menu's form posts (src/pages/admin/settings/language.ts). */
export const LANGUAGE_PATH = '/admin/settings/language';

/** What an address says of the post just made: the page that comes back after another one does not say it again. */
const SAID = ['done', 'error', 'changed'] as const;

/**
 * The address of the page drawn, without the language it may name, which would win over the one saved, and without
 * what it says of the last post. A page drawn by an action's address is named by its own.
 */
export function addressAgain(url: URL, place: Place): string {
  const query = new URLSearchParams(url.searchParams);
  for (const key of [LANGUAGE_PARAMETER, ...SAID]) query.delete(key);
  const text = query.toString();
  return `${pathOf(place.pattern, place.params) ?? PANEL_HOME}${text === '' ? '' : `?${text}`}`;
}

/** The page of the panel a posted address names, or Today: a form names no address outside it. */
export function backInPanel(next: string | null): string {
  if (next === null || !URL.canParse(next, 'https://panel.invalid')) return PANEL_HOME;
  const { origin, pathname, search } = new URL(next, 'https://panel.invalid');
  const inside = pathname === PANEL_HOME || pathname.startsWith(`${PANEL_HOME}/`);
  return origin === 'https://panel.invalid' && inside ? `${pathname}${search}` : PANEL_HOME;
}
