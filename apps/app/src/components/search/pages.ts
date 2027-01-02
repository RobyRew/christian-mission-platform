/**
 * The pages of the panel and of the website by their name, and by the name they had (docs/slices/P1-22.md, 3.2). They
 * are read from the manifest (src/panel/nav.ts) and drawn only for whoever may open them (`linkTo`); no name of a page
 * is written here but the ones that are gone.
 *
 * A page is told by the words the panel says it with now, under the place it stands in: "Figures" under People. Its
 * name in the manifest, which the menu said before, still finds it, and the line under it says so. A page that moves
 * to another gives its old name to that one in `OLD_NAMES`.
 */
import { PAGE_KEYS } from '@platform/content/blocks';
import { foldText } from '@platform/db/search';
import type { MessageKey } from '@platform/i18n';
import { hasIcon, type Place as Drawn, PLACE_ICONS } from '@platform/ui/places';

import {
  currentPlace,
  hasApart,
  linkTo,
  type NavContext,
  PANEL_PAGES,
  PANEL_PLACES,
  PANEL_SETTINGS,
  type PanelPage,
  PLACE_LABELS,
  placesOf,
  sees,
  settingsSections,
  STAND_IN,
} from '../../panel/nav.ts';
import { pagePath } from '../page-editor/paths.ts';
import { drawnHere, type FaceIcon } from '../panel/faces.ts';
import { pageName } from '../page-editor/words.ts';
import { withQuery } from '../staff/paths.ts';
import { SEARCH_PATH } from './paths.ts';

/** The names of the menu that no page has any more, and the page that answers to them. */
export const OLD_NAMES: Readonly<Record<string, readonly MessageKey[]>> = {
  '/admin': ['search.old.overview'],
  '/admin/pages': ['search.old.content'],
  '/settings/data': ['panel.page.requests', 'panel.page.lifecycle'],
  '/settings/history': [
    'search.old.audit',
    'search.old.auditAccess',
    'panel.page.audit',
    'panel.page.auditAccess',
    'panel.page.reasons',
  ],
  '/everyone': ['search.old.people'],
  '/settings/access': ['search.old.people', 'roles.title'],
  '/settings/access/roles': ['panel.page.roleDefinitions'],
  '/settings/places': ['panel.page.locations'],
  '/settings/emails': ['templates.editor.nav.list'],
  '/settings/contact': ['panel.page.inboxRoutes'],
  '/money/kinds': ['panel.page.categories'],
  '/settings/server': ['panel.page.system', 'panel.page.chat'],
  '/admin/delegations': ['panel.page.delegations'],
};

/** A page as a line of the search. */
export interface FoundPage {
  href: string;
  /** The place it stands in, which heads its group. */
  group: string;
  name: string;
  detail: string | undefined;
  icon: FaceIcon;
}

/** What a page is drawn with: its own drawing, else the one of the place it stands in. */
function iconOf(context: NavContext, pattern: string): FaceIcon {
  const { season } = context;
  const place = currentPlace({
    ...context,
    place: { pattern, params: season === undefined ? {} : { season: season.id } },
  }) as Drawn | undefined;
  const own = PANEL_PAGES[pattern]?.icon;
  if (own !== undefined) return own;
  if (place === undefined) return 'file';
  if (hasIcon(place)) return PLACE_ICONS[place];
  return drawnHere(place) ? place : 'file';
}

/** A text without what parts its words: "T-shirts" as "t shirts". */
function plain(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Whether each word begins a word of `name`: "rate" finds Exchange rates, "ate" does not, "t-shirt" finds T-shirts. */
export function namesHold(name: string, words: readonly string[]): boolean {
  const folded = ` ${plain(name)}`;
  const sought = words.map(plain).filter((word) => word !== '');
  return sought.length > 0 && sought.every((word) => folded.includes(` ${word}`));
}

/** The place the panel would mark for `pattern`, were it the page drawn. */
export function groupOf(context: NavContext, pattern: string): string {
  const { t, season } = context;
  const place = currentPlace({
    ...context,
    place: { pattern, params: season === undefined ? {} : { season: season.id } },
  });
  if (place !== undefined) return t(PLACE_LABELS[place]);
  const parent = PANEL_PAGES[pattern]?.parent;
  return PANEL_PAGES[pattern]?.menu === true || parent === undefined
    ? t('app.me')
    : groupOf(context, parent);
}

/** The name the panel says a page with now. In a section every page is a tab, and its own name says more. */
function nameOf(context: NavContext, pattern: string, page: PanelPage): string {
  const { t } = context;
  if (pattern === STAND_IN) return t('panel.me.standIn');
  return t(page.section === undefined ? (page.tab ?? page.label) : page.label);
}

/**
 * The pages of the manifest `words` name, now or before, that open for the person. The name is compared first: the
 * guard of a page is asked only when the page would be a line.
 */
function pagesOf(context: NavContext, words: readonly string[]): (FoundPage & { now: boolean })[] {
  const { t } = context;
  return Object.entries(PANEL_PAGES).flatMap(([pattern, page]) => {
    if (pattern === SEARCH_PATH) return [];
    // An address that leads on is no page, but for whoever it is the page of a part of (`hasApart`).
    const apart = page.section !== undefined && hasApart(context, page.section);
    if (page.leadsOn === true && !apart) return [];
    // A page of a record is found by the record.
    if (/\[(?!season\])/.test(pattern)) return [];
    const name = nameOf(context, pattern, page);
    const now = namesHold(name, words);
    const old = [page.label, ...(OLD_NAMES[pattern] ?? [])]
      .map((key) => t(key))
      .find((each) => each !== name && namesHold(each, words));
    if (!now && old === undefined) return [];
    const link = linkTo(context, pattern);
    if (link === undefined) return [];
    const section = page.section === undefined ? undefined : sectionOf(context, page);
    return [
      {
        href: link.href,
        group: groupOf(context, pattern),
        name,
        detail: now || old === undefined ? section : t('search.before', { name: old }),
        icon: iconOf(context, pattern),
        now,
      },
    ];
  });
}

/** What stands under a page of Settings: its section, and which of two seasons' pages of one name it is. */
function sectionOf(context: NavContext, page: PanelPage): string | undefined {
  const section = settingsSections(context).find((each) => each.section === page.section)?.label;
  const tab = page.tab === undefined ? undefined : context.t(page.tab);
  return [section, tab].filter((each) => each !== undefined).join(', ') || undefined;
}

/** The places and the sections `words` name: each leads to the first of its pages. */
function headsOf(context: NavContext, words: readonly string[]): FoundPage[] {
  const places = placesOf(context)
    .filter(({ label }) => namesHold(label, words))
    .map(({ place, label, href }) => {
      const first = Object.entries(PANEL_PAGES).find(
        ([pattern, page]) => page.place === place && linkTo(context, pattern)?.href === href,
      );
      return {
        href,
        group: label,
        name: first === undefined ? label : nameOf(context, ...first),
        detail: undefined,
        icon: first === undefined ? 'file' : iconOf(context, first[0]),
      };
    });
  const sections = settingsSections(context)
    .filter(({ label }) => namesHold(label, words))
    .map(({ label, about, href }) => ({
      href,
      group: context.t(PLACE_LABELS.settings),
      name: label,
      detail: about,
      icon: 'sliders' as const,
    }));
  return [...places, ...sections];
}

/** The pages of the public site by their names, for who writes them. */
function websiteOf(context: NavContext, words: readonly string[]): FoundPage[] {
  const { t } = context;
  return PAGE_KEYS.filter((key) => sees(context.actor, '/admin/pages/[key]', { key })).flatMap(
    (key) => {
      const name = pageName(t, key);
      return namesHold(name, words)
        ? [
            {
              href: withQuery(
                pagePath(key),
                context.url,
                context.season?.carried === true ? { season: context.season.id } : {},
              ),
              group: t(PLACE_LABELS.website),
              name,
              detail: t('panel.page.pages'),
              icon: 'monitor' as const,
            },
          ]
        : [];
    },
  );
}

/**
 * The pages `words` name, by group, in the order of the places: those they name now, then those they named before,
 * each address once.
 */
export function findPages(context: NavContext, words: readonly string[]): FoundPage[] {
  const { t } = context;
  const pages = pagesOf(context, words);
  const found: FoundPage[] = [
    ...headsOf(context, words),
    ...pages.filter((each) => each.now),
    ...websiteOf(context, words),
    ...pages.filter((each) => !each.now),
  ];
  const once = found.filter(
    (each, index) => found.findIndex((other) => other.href === each.href) === index,
  );
  const order = [...PANEL_PLACES.map((place) => t(PLACE_LABELS[place]))];
  const rank = (group: string): number => {
    const at = order.indexOf(group);
    return at === -1 ? order.length : at;
  };
  return once
    .map(({ href, group, name, detail, icon }) => ({ href, group, name, detail, icon }))
    .sort((one, other) => rank(one.group) - rank(other.group));
}

/** A page opened last, by its pattern, when it still opens for the person. */
export function pageAt(context: NavContext, pattern: string): FoundPage | undefined {
  const page = PANEL_PAGES[pattern];
  const link = page === undefined ? undefined : linkTo(context, pattern);
  if (page === undefined || link === undefined || pattern === PANEL_SETTINGS) return undefined;
  const group = groupOf(context, pattern);
  return {
    href: link.href,
    group,
    name: nameOf(context, pattern, page),
    detail: (page.section === undefined ? undefined : sectionOf(context, page)) ?? group,
    icon: iconOf(context, pattern),
  };
}
