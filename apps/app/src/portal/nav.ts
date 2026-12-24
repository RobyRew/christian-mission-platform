/**
 * The navigation of the portal as data (docs/slices/P2-02.md, decisions 2 to 4; docs/portal.md): one
 * manifest, `PORTAL_PAGES`, keyed by the route pattern of src/routes.ts, and the readers that draw from it
 * the side bar, the phone's tab bar, the lists of "More", the trail and the link back on a phone. Nothing
 * else names a navigation link of the portal. It is the participant's side of what src/panel/nav.ts is for
 * the control panel, and asks the same question of a route: `sees`, by the guard of its `GET`.
 *
 * The tabs are those of docs/plan/05-design.md §7: Home, Team, Chat, Resources, More. A tab is drawn when
 * a page of the manifest is its root and the person may open that page; "More" always is. A tab whose
 * pages do not exist yet has no entry, and is not drawn.
 */
import type { Actor } from '@platform/core/access/authorize';
import type { MessageKey, Translate } from '@platform/i18n';
import type { IconName } from '@robyrew/ui/icons';

import { withQuery } from '../components/staff/paths.ts';
import { pathOf, sees } from '../panel/nav.ts';
import { type Params, routeOf } from '../routes.ts';

/** The tabs of the phone's tab bar, in their order (05 §7). `more` is always drawn. */
export const PORTAL_TABS = ['home', 'team', 'chat', 'resources', 'more'] as const;
export type PortalTab = (typeof PORTAL_TABS)[number];

/**
 * The short names of the tabs, where a tab's name is not its root page's. The slice that brings a tab's
 * pages brings its name.
 */
export const PORTAL_TAB_LABELS: Readonly<Partial<Record<PortalTab, MessageKey>>> = {
  // docs/slices/P2-03.md and P2-05.md: the tabs of the team's page and of the resources.
  team: 'portal.tab.team',
  resources: 'portal.tab.resources',
  // docs/slices/P2-14.md: the chat's tab.
  chat: 'portal.tab.chat',
};

/**
 * The groups, in their order: what is the season's, what is the team's, and what is the person's own. The
 * account's group is a list of "More" alone: the side bar has "Your account" in the menu at its foot.
 */
export const PORTAL_GROUPS = ['season', 'team', 'yours', 'account'] as const;
export type PortalGroup = (typeof PORTAL_GROUPS)[number];

export const PORTAL_GROUP_LABELS: Readonly<Record<PortalGroup, MessageKey>> = {
  season: 'portal.group.season',
  team: 'portal.group.team',
  yours: 'portal.group.yours',
  account: 'panel.more.account',
};

/** One page of the portal in the manifest. */
export interface PortalPage {
  /** Its name: in the side bar, the trail, "More" and the link back. */
  label: MessageKey;
  /** The pattern of the page above it on the trail; only the home page has none. */
  parent?: string;
  /** The group of the side bar and of "More" it is an item of. */
  group?: PortalGroup;
  icon?: IconName;
  /** The tab of the phone's tab bar it is the root of. */
  tab?: PortalTab;
  /**
   * The copy a device keeps of the page above it, which the service worker answers at that page's own address: it
   * has that page's name, stands in its place on the trail, and has no link back, which would lead to itself.
   */
  twin?: true;
}

/** The dashboard, the root of every trail and the address the installed portal starts at. */
export const PORTAL_HOME = '/home';
/** "More": the portal's lists, the last tab on a phone. */
export const PORTAL_MORE = '/more';

/**
 * Every page of the portal, by its route pattern. The order is the order of the items within a group of the
 * side bar and of "More".
 */
export const PORTAL_PAGES: Readonly<Record<string, PortalPage>> = {
  '/home': { label: 'portal.page.home', group: 'season', icon: 'layers', tab: 'home' },
  // docs/slices/P2-12.md: the person's notifications and their settings, opened from the bell of every page.
  '/notifications': {
    label: 'notifications.title',
    parent: '/home',
    icon: 'bell',
  },
  '/notifications/settings': { label: 'notifications.settings.title', parent: '/notifications' },
  // docs/slices/P2-07.md: the person's calendar and their feed link.
  '/calendar': {
    label: 'events.portal.title',
    parent: '/home',
    group: 'season',
    icon: 'calendar',
  },
  '/calendar/feed': { label: 'events.feed.title', parent: '/calendar' },
  // docs/slices/P2-06.md: rules and checklists, what an applicant may use beside their application.
  '/checklists': {
    label: 'checklists.title',
    parent: '/home',
    group: 'season',
    icon: 'checklist',
  },
  '/checklists/rules': { label: 'checklists.rules.title', parent: '/checklists' },
  '/checklists/[season]': { label: 'checklists.season.title', parent: '/checklists' },
  // docs/slices/P2-04.md: a person's own trips, and the travel form of one season.
  '/travel': {
    label: 'portal.page.travel',
    parent: '/home',
    group: 'season',
    icon: 'globe',
  },
  '/travel/[season]': { label: 'trip.form.title', parent: '/travel' },
  // docs/slices/P2-05.md: the resources of the person's seasons, and one resource. The copies a device keeps
  // are `KEPT_PAGES`, below.
  '/portal/resources': {
    label: 'portal.page.resources',
    parent: '/home',
    group: 'season',
    icon: 'book',
    tab: 'resources',
  },
  '/portal/resources/[resource]': {
    label: 'portal.page.resource',
    parent: '/portal/resources',
  },
  // docs/slices/P3-07.md: the surveys sent to the person, and one of them to answer.
  '/surveys': {
    label: 'survey.own.title',
    parent: '/home',
    group: 'season',
    icon: 'poll',
  },
  '/surveys/[survey]': { label: 'survey.own.page', parent: '/surveys' },
  '/more': { label: 'panel.page.more', parent: '/home', icon: 'more', tab: 'more' },
  // docs/slices/P2-03.md: the person's own team, the root of the tab Team.
  '/portal/team': {
    label: 'teams.portal.title',
    parent: '/home',
    group: 'team',
    icon: 'users',
    tab: 'team',
  },
  // docs/slices/P3-05.md: the tasks of the person's teams beside their team, one task, a leader's new task and
  // page of changes; "My tasks", the person's tasks across teams, an item of the side bar.
  '/portal/team/tasks': { label: 'tasks.team.title', parent: '/portal/team' },
  '/portal/team/tasks/new': { label: 'tasks.new.title', parent: '/portal/team/tasks' },
  '/portal/team/tasks/[task]': { label: 'tasks.task.page', parent: '/portal/team/tasks' },
  '/portal/team/tasks/[task]/edit': {
    label: 'tasks.edit.page',
    parent: '/portal/team/tasks/[task]',
  },
  '/portal/tasks': {
    label: 'tasks.mine.title',
    parent: '/home',
    group: 'team',
    icon: 'check',
  },
  '/portal/tasks/offline': { label: 'tasks.mine.title', parent: '/portal/tasks', twin: true },
  // docs/slices/P2-14.md: the chat service in a frame, the root of the tab Chat.
  '/chat': {
    label: 'chat.portal.title',
    parent: '/home',
    group: 'team',
    icon: 'message',
    tab: 'chat',
  },
  // docs/slices/P3-01.md: a leader's teams and their money, one team's, a new expense and one expense.
  '/portal/money': {
    label: 'portal.page.money',
    parent: '/home',
    group: 'team',
    icon: 'tag',
  },
  '/portal/money/[team]': { label: 'portal.page.teamMoney', parent: '/portal/money' },
  '/portal/money/[team]/new': { label: 'portal.page.newExpense', parent: '/portal/money/[team]' },
  // docs/slices/P3-06.md: the expense of a team and the person's tasks, kept for writing offline.
  '/portal/money/[team]/offline': {
    label: 'sync.expense.title',
    parent: '/portal/money/[team]',
  },
  '/portal/money/[team]/[expense]': {
    label: 'portal.page.expense',
    parent: '/portal/money/[team]',
  },
  // docs/slices/P3-04.md: a team's reconciliation, which its leader confirms.
  '/portal/money/[team]/reconciliation': {
    label: 'portal.page.reconciliation',
    parent: '/portal/money/[team]',
  },
  '/applications': {
    label: 'applicationPage.own',
    parent: '/home',
    group: 'yours',
    icon: 'fileText',
  },
  // docs/slices/P2-09.md: the person's testimonials, and their testimonial of one season.
  '/portal/testimonials': {
    label: 'showcase.own.title',
    parent: '/home',
    group: 'yours',
    icon: 'heart',
  },
  '/portal/testimonials/[season]': { label: 'showcase.own.page', parent: '/portal/testimonials' },
  // docs/slices/P4-01.md: the seasons the person took part in that say thank you or are archived, and one.
  '/portal/seasons': {
    label: 'thanks.past.title',
    parent: '/home',
    group: 'yours',
    icon: 'archive',
  },
  '/portal/seasons/[season]': { label: 'thanks.past.page', parent: '/portal/seasons' },
  '/account': {
    label: 'account.title',
    parent: '/home',
    group: 'account',
    icon: 'userCircle',
  },
  '/settings/notifications': {
    label: 'settings.notifications.link',
    parent: '/account',
    group: 'account',
    icon: 'bell',
  },
  '/account/second-factor': {
    label: 'account.secondFactor.title',
    parent: '/account',
    group: 'account',
    icon: 'shield',
  },
  '/account/sessions': {
    label: 'portal.page.sessions',
    parent: '/account',
    group: 'account',
    icon: 'monitor',
  },
  // docs/slices/P3-06.md: what a device keeps for writing, what waits on it, and what was sent.
  '/portal/sync': {
    label: 'sync.title',
    parent: '/account',
    group: 'account',
    icon: 'refresh',
  },
  '/account/data': {
    label: 'portal.page.data',
    parent: '/account',
    group: 'account',
    icon: 'archive',
  },
};

/**
 * The pages a device keeps to read (docs/slices/P2-05.md, choice 8), drawn in the portal's frame without what
 * is the person's (Portal.astro, `offline`). They are no pages of `PORTAL_PAGES`: the service worker answers
 * them from its own cache, and no list leads to them.
 */
const KEPT_PAGES: Readonly<Record<string, PortalPage>> = {
  '/portal/resources/offline': { label: 'resources.offline.title', parent: '/portal/resources' },
  '/portal/resources/[resource]/offline': {
    label: 'portal.page.resource',
    parent: '/portal/resources/offline',
  },
};

/** The tabs whose root opens without a connection: the resources, from the copies a device keeps. */
export const OFFLINE_TABS: ReadonlySet<string> = new Set(['/portal/resources']);

/** The entry of a pattern, when the manifest has one of its own or a device keeps its page. */
export function portalPageOf(pattern: string): PortalPage | undefined {
  if (Object.hasOwn(PORTAL_PAGES, pattern)) return PORTAL_PAGES[pattern];
  return Object.hasOwn(KEPT_PAGES, pattern) ? KEPT_PAGES[pattern] : undefined;
}

/** Where a page stands: its pattern in the manifest and the parameters of its address. */
export interface PortalPlace {
  pattern: string;
  params: Params;
}

/**
 * The place a page of the portal stands at: the router's pattern when the manifest has it, else the page
 * whose path is the address's, else the home page.
 */
export function portalPlaceOf(
  routePattern: string | undefined,
  pathname: string,
  params: Params,
): PortalPlace {
  if (routePattern !== undefined && portalPageOf(routePattern) !== undefined) {
    return { pattern: routePattern, params };
  }
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (portalPageOf(trimmed) !== undefined) return { pattern: trimmed, params: {} };
  return { pattern: PORTAL_HOME, params: {} };
}

/**
 * Whether the person may open the page of `pattern`, by the guard of its `GET` (decision 3). A page behind
 * the session, or public, is open to every signed-in person; any other guard is asked of `actor`, and is
 * closed without one. A pattern that is no route is seen by no one.
 */
export function portalSees(actor: Actor | undefined, pattern: string, params: Params): boolean {
  const guard = routeOf(pattern)?.methods.GET;
  if (guard === undefined) return false;
  if (guard.kind === 'public' || guard.kind === 'session') return true;
  return actor !== undefined && sees(actor, pattern, params);
}

/**
 * Whether the control panel opens to `actor` once the session has a second factor (decision 4): the guard
 * of `/admin`, asked as if the session had one, since the panel itself asks for it and leads the person to
 * the step that gives it.
 */
export function opensPanel(actor: Actor | undefined): boolean {
  return actor !== undefined && sees({ ...actor, secondFactor: true }, '/admin', {});
}

/** The chain of patterns from the home page to `pattern`, both included; a loop or a gap ends it. */
export function portalChainOf(pattern: string): string[] {
  const chain: string[] = [];
  let current: string | undefined = pattern;
  while (current !== undefined && !chain.includes(current)) {
    const page = portalPageOf(current);
    if (page === undefined) break;
    chain.unshift(current);
    current = page.parent;
  }
  return chain;
}

/** The nearest page of the chain of `pattern`, itself included, that `has` holds for. */
function nearest(pattern: string, has: (page: PortalPage) => boolean): string | undefined {
  return portalChainOf(pattern)
    .reverse()
    .find((candidate) => {
      const page = portalPageOf(candidate);
      return page !== undefined && has(page);
    });
}

/** What the readers below need to draw a link. */
export interface PortalNavContext {
  /** The person's actor, read by the page or by the layout (./actor.ts); none when it could not be read. */
  actor: Actor | undefined;
  place: PortalPlace;
  t: Translate;
  /** The page's own address, whose `?lang=` every link keeps. */
  url: URL;
  /** The names of the records on the page's trail, by the pattern of their route, as the panel's pages give them. */
  names?: Readonly<Record<string, string>> | undefined;
}

/** The name of a page on the trail and in the link back: its record's, when the page gave it, or the manifest's. */
function nameOf(context: PortalNavContext, pattern: string): string {
  const { names } = context;
  const given = names !== undefined && Object.hasOwn(names, pattern) ? names[pattern] : undefined;
  if (given !== undefined) return given;
  const page = portalPageOf(pattern);
  return page === undefined ? '' : context.t(page.label);
}

/** One link of the portal's navigation. */
export interface PortalLink {
  pattern: string;
  href: string;
  label: string;
  icon: IconName | undefined;
  /** Whether it leads to the page drawn, or to the item that holds it. */
  current: boolean;
}

export interface PortalGroupLinks {
  group: PortalGroup;
  label: string;
  items: PortalLink[];
}

function linkOf(context: PortalNavContext, pattern: string, current: boolean) {
  const page = portalPageOf(pattern);
  const path = pathOf(pattern, context.place.params);
  if (page === undefined || path === undefined) return undefined;
  return {
    pattern,
    href: withQuery(path, context.url),
    label: context.t(page.label),
    icon: page.icon,
    current,
  } satisfies PortalLink;
}

/** The groups `draws` holds for, each with the items the person sees; a group with none is left out. */
function groupsOf(
  context: PortalNavContext,
  draws: (group: PortalGroup) => boolean,
): PortalGroupLinks[] {
  const holder = nearest(context.place.pattern, (page) => page.group !== undefined);
  const groups: PortalGroupLinks[] = [];
  for (const group of PORTAL_GROUPS.filter(draws)) {
    const items: PortalLink[] = [];
    for (const [pattern, page] of Object.entries(PORTAL_PAGES)) {
      if (page.group !== group || !portalSees(context.actor, pattern, {})) continue;
      const link = linkOf(context, pattern, pattern === holder);
      if (link !== undefined) items.push(link);
    }
    if (items.length > 0) {
      groups.push({ group, label: context.t(PORTAL_GROUP_LABELS[group]), items });
    }
  }
  return groups;
}

/**
 * The groups of the side bar: each group in its order with the items the person sees, the item that holds
 * the page drawn marked; a group with none is left out. The pages of the account are not here: they are
 * reached from the account's page, which stands in the menu at the side bar's foot.
 */
export function portalSideBar(context: PortalNavContext): PortalGroupLinks[] {
  return groupsOf(context, (group) => group !== 'account');
}

/**
 * The tabs of the phone's tab bar: each tab of `PORTAL_TABS` whose root page is in the manifest and that
 * the person sees, "More" always; the tab that holds the page drawn marked, and "More" for a page under the
 * home page that no other tab holds.
 */
export function portalTabBar(context: PortalNavContext): PortalLink[] {
  const holder = nearest(context.place.pattern, (page) => page.tab !== undefined);
  const marked =
    holder === undefined || (holder === PORTAL_HOME && context.place.pattern !== PORTAL_HOME)
      ? PORTAL_MORE
      : holder;
  const tabs: PortalLink[] = [];
  for (const tab of PORTAL_TABS) {
    const entry = Object.entries(PORTAL_PAGES).find(([, page]) => page.tab === tab);
    if (entry === undefined) continue;
    const [pattern] = entry;
    if (tab !== 'more' && !portalSees(context.actor, pattern, {})) continue;
    const link = linkOf(context, pattern, pattern === marked);
    const short = PORTAL_TAB_LABELS[tab];
    if (link !== undefined) {
      tabs.push(short === undefined ? link : { ...link, label: context.t(short) });
    }
  }
  return tabs;
}

/** One step of the trail: a name, and the address of a page above the one drawn. */
export interface PortalCrumb {
  label: string;
  href: string | undefined;
}

/**
 * The trail of the page drawn: the home page, each page above, and the page itself last, a record's page by the
 * name the page gave it.
 */
export function portalTrailOf(context: PortalNavContext): PortalCrumb[] {
  const whole = portalChainOf(context.place.pattern);
  const twin = portalPageOf(context.place.pattern)?.twin === true;
  const chain = twin ? whole.toSpliced(-2, 1) : whole;
  return chain.map((pattern, index) => {
    const path = pathOf(pattern, context.place.params);
    return {
      label: nameOf(context, pattern),
      href:
        index === chain.length - 1 || path === undefined ? undefined : withQuery(path, context.url),
    };
  });
}

/**
 * The link back on a phone: to the parent, by its name. The root of a tab has none. An item of the side bar
 * whose parent is the home page is reached on a phone from "More", so its link back leads there. `back`, given by
 * a page that draws a step of its own, leads to the page the step was opened from.
 */
export function portalBackOf(
  context: PortalNavContext,
  back?: PortalCrumb,
): PortalCrumb | undefined {
  if (back !== undefined) return back;
  const page = portalPageOf(context.place.pattern);
  if (page === undefined || page.tab !== undefined || page.parent === undefined) return undefined;
  if (page.twin === true) return undefined;
  const parent =
    page.parent === PORTAL_HOME && page.group !== undefined ? PORTAL_MORE : page.parent;
  const path = pathOf(parent, context.place.params);
  if (path === undefined || portalPageOf(parent) === undefined) return undefined;
  return { label: nameOf(context, parent), href: withQuery(path, context.url) };
}

/**
 * The lists of "More": every page of a group that no tab leads to, the account's among them, nothing marked. The season's group
 * holds here the pages a phone has no tab for, as the calendar; a group left with none is left out.
 */
export function portalDirectory(context: PortalNavContext): PortalGroupLinks[] {
  return groupsOf(context, () => true)
    .map((group) => ({
      ...group,
      items: group.items
        .filter((item) => portalPageOf(item.pattern)?.tab === undefined)
        .map((item) => ({ ...item, current: false })),
    }))
    .filter((group) => group.items.length > 0);
}
