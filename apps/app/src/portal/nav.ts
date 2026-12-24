/**
 * The navigation of the portal as data (docs/slices/P1-22.md, sections 2 and 3.1; docs/portal.md, §2): one
 * manifest, `PORTAL_PAGES`, keyed by the route pattern of src/routes.ts, which says what a page is called and what
 * stands above it, and the places a person is drawn, at most five in the phone's bar, chosen by who the person is
 * (`portalPlaces`). Nothing else names a navigation link of the portal.
 *
 * - Someone who has applied and waits has no bar: their season is one page.
 * - Everyone else has Today, My trip, Team once their team is published, Materials, and Chat once it is set up.
 * - A Team Leader has Money in the place of My trip, which is the season's card on Today and stands last in the
 *   side bar of a wide screen, and the Receipt button at the end of the phone's bar.
 *
 * Every other page is reached from one of these: the account and what belongs to it from the person's picture, the
 * calendar, the travel, the checklists and the rest of a season from My trip. What a person may open is asked of
 * the route's guard (`portalSees`), as src/panel/nav.ts asks it for the control panel.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import type { MessageKey, Translate } from '@platform/i18n';
import type { Place as PlaceDrawing } from '@platform/ui/places';

import { withQuery } from '../components/staff/paths.ts';
import { pathOf, sees } from '../panel/nav.ts';
import { type Params, routeOf } from '../routes.ts';

import type { PortalPerson } from './person.ts';

/** The places of the portal, in their order. */
export const PORTAL_PLACES = ['today', 'trip', 'team', 'money', 'materials', 'chat'] as const;
export type PortalPlaceName = (typeof PORTAL_PLACES)[number];

/** A place: the page it opens, its name and its drawing (`PlaceIcon` of @platform/ui). */
interface PlaceEntry {
  pattern: string;
  /** The page that one leads on to, which is the place as much: the person's season, for My trip. */
  leadsTo?: string;
  label: MessageKey;
  drawing: PlaceDrawing;
}

const PLACE_OF: Readonly<Record<PortalPlaceName, PlaceEntry>> = {
  today: { pattern: '/home', label: 'portal.page.home', drawing: 'today' },
  trip: {
    pattern: '/trip',
    leadsTo: '/trip/[season]',
    label: 'portal.place.trip',
    drawing: 'trip',
  },
  team: { pattern: '/portal/team', label: 'portal.tab.team', drawing: 'teams' },
  money: { pattern: '/portal/money', label: 'portal.place.money', drawing: 'money' },
  materials: { pattern: '/portal/resources', label: 'portal.page.resources', drawing: 'materials' },
  chat: { pattern: '/chat', label: 'portal.tab.chat', drawing: 'messages' },
};

/** One page of the portal in the manifest. */
export interface PortalPage {
  /** Its name: on the trail and in the link back. */
  label: MessageKey;
  /** The pattern of the page above it; only Today has none. */
  parent?: string;
  /**
   * The copy a device keeps of the page above it, which the service worker answers at that page's own address: it
   * has that page's name, stands in its place on the trail, and has no link back, which would lead to itself.
   */
  twin?: true;
}

/** Today: the page every other stands under, and the address the installed portal starts at. */
export const PORTAL_HOME = '/home';

/** My trip, and the page of one season in it, by the season's slug as `/apply` and `/travel` name it. */
export const TRIP_PATH = '/trip';

export function tripPath(slug: string): string {
  return `${TRIP_PATH}/${encodeURIComponent(slug)}`;
}

/** Every page of the portal, by its route pattern, each under the page a person reaches it from. */
export const PORTAL_PAGES: Readonly<Record<string, PortalPage>> = {
  '/home': { label: 'portal.page.home' },
  // docs/slices/P2-12.md: the person's notifications and their settings, opened from the bell of every page.
  '/notifications': { label: 'notifications.title', parent: '/home' },
  '/notifications/settings': { label: 'notifications.settings.title', parent: '/notifications' },
  // docs/slices/P3-07.md: the surveys sent to the person, and one of them to answer.
  '/surveys': { label: 'survey.own.title', parent: '/home' },
  '/surveys/[survey]': { label: 'survey.own.page', parent: '/surveys' },

  // docs/slices/P1-22.md, 3.12: the person's season, and under it the pages of today that belong to it.
  '/trip': { label: 'portal.place.trip', parent: '/home' },
  '/trip/[season]': { label: 'portal.place.trip', parent: '/home' },
  // docs/slices/P2-07.md: the person's calendar and their feed link.
  '/calendar': { label: 'events.portal.title', parent: '/trip' },
  '/calendar/feed': { label: 'events.feed.title', parent: '/calendar' },
  // docs/slices/P2-06.md: rules and checklists, what an applicant may use beside their application.
  '/checklists': { label: 'checklists.title', parent: '/trip' },
  '/checklists/rules': { label: 'checklists.rules.title', parent: '/checklists' },
  '/checklists/[season]': { label: 'checklists.season.title', parent: '/checklists' },
  // docs/slices/P2-04.md: a person's own trips, and the travel form of one season.
  '/travel': { label: 'portal.page.travel', parent: '/trip' },
  '/travel/[season]': { label: 'trip.form.title', parent: '/travel' },
  '/applications': { label: 'applicationPage.own', parent: '/trip' },
  // docs/slices/P2-09.md: the person's testimonials, and their testimonial of one season.
  '/portal/testimonials': { label: 'showcase.own.title', parent: '/trip' },
  '/portal/testimonials/[season]': { label: 'showcase.own.page', parent: '/portal/testimonials' },
  // docs/slices/P4-01.md: the seasons the person took part in that say thank you or are archived, and one.
  '/portal/seasons': { label: 'thanks.past.title', parent: '/trip' },
  '/portal/seasons/[season]': { label: 'thanks.past.page', parent: '/portal/seasons' },

  // docs/slices/P2-03.md: the person's own team.
  '/portal/team': { label: 'portal.tab.team', parent: '/home' },
  // docs/slices/P3-05.md: the tasks of the person's teams beside their team, one task, a leader's new task and
  // page of changes; "My tasks", the person's tasks across teams.
  '/portal/team/tasks': { label: 'tasks.team.title', parent: '/portal/team' },
  '/portal/team/tasks/new': { label: 'tasks.new.title', parent: '/portal/team/tasks' },
  '/portal/team/tasks/[task]': { label: 'tasks.task.page', parent: '/portal/team/tasks' },
  '/portal/team/tasks/[task]/edit': {
    label: 'tasks.edit.page',
    parent: '/portal/team/tasks/[task]',
  },
  '/portal/tasks': { label: 'tasks.mine.title', parent: '/portal/team' },
  '/portal/tasks/offline': { label: 'tasks.mine.title', parent: '/portal/tasks', twin: true },

  // docs/slices/P3-01.md: a leader's teams and their money, one team's, a new expense and one expense.
  '/portal/money': { label: 'portal.place.money', parent: '/home' },
  '/portal/money/[team]': { label: 'portal.page.teamMoney', parent: '/portal/money' },
  '/portal/money/[team]/new': { label: 'portal.page.newExpense', parent: '/portal/money/[team]' },
  // docs/slices/P3-06.md: the expense of a team, kept for writing offline.
  '/portal/money/[team]/offline': { label: 'sync.expense.title', parent: '/portal/money/[team]' },
  '/portal/money/[team]/[expense]': {
    label: 'portal.page.expense',
    parent: '/portal/money/[team]',
  },
  // docs/slices/P3-04.md: a team's reconciliation, which its leader confirms.
  '/portal/money/[team]/reconciliation': {
    label: 'portal.page.reconciliation',
    parent: '/portal/money/[team]',
  },

  // docs/slices/P2-05.md: the materials of the person's seasons, and one of them. The copies a device keeps are
  // `KEPT_PAGES`, below.
  '/portal/resources': { label: 'portal.page.resources', parent: '/home' },
  '/portal/resources/[resource]': { label: 'portal.page.resource', parent: '/portal/resources' },

  // docs/slices/P2-14.md: the chat service in a frame.
  '/chat': { label: 'portal.tab.chat', parent: '/home' },

  // The account and what belongs to it, behind the person's picture.
  '/account': { label: 'account.title', parent: '/home' },
  '/settings/notifications': { label: 'settings.notifications.link', parent: '/account' },
  '/account/second-factor': { label: 'account.secondFactor.title', parent: '/account' },
  '/account/sessions': { label: 'portal.page.sessions', parent: '/account' },
  // docs/slices/P3-06.md: what a device keeps for writing, what waits on it, and what was sent.
  '/portal/sync': { label: 'sync.title', parent: '/account' },
  '/account/data': { label: 'portal.page.data', parent: '/account' },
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

/** The places that open without a connection: the materials, from the copies a device keeps. */
export const OFFLINE_PLACES: ReadonlySet<PortalPlaceName> = new Set(['materials']);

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

/** The place whose own page `pattern` is, among `places`. */
function placeAt(pattern: string, places: readonly PortalPlaceName[]): PortalPlaceName | undefined {
  return places.find((name) => {
    const place = PLACE_OF[name];
    return place.pattern === pattern || place.leadsTo === pattern;
  });
}

/**
 * The pages of today that are reached from My trip while their content is not in it (docs/slices/P1-22.md, section 6,
 * "Also here"), in the order of the season. The surveys stand under Today, whose list names those that wait; the ones
 * already answered are found here. "My tasks" stands under Team, whose page leads to the team's; here it is until the
 * two are one page.
 */
export const ALSO_IN_TRIP = [
  '/calendar',
  '/travel',
  '/checklists',
  '/portal/tasks',
  '/surveys',
  '/applications',
  '/portal/testimonials',
  '/portal/seasons',
] as const;

/** Those that hold nothing for somebody who waits: travel is asked of whoever goes, and tasks are a team's. */
const FOR_WHOEVER_GOES: ReadonlySet<string> = new Set(['/travel', '/portal/tasks']);

/** The links of "Also here" for a person whose actor is `actor`: each page its guard opens to them. */
export function portalAlso(
  actor: Actor | undefined,
  t: Translate,
  url: URL,
): { href: string; label: string }[] {
  const goes = portalSees(actor, PLACE_OF.materials.pattern, {});
  return ALSO_IN_TRIP.flatMap((pattern) => {
    const page = portalPageOf(pattern);
    return page === undefined ||
      !portalSees(actor, pattern, {}) ||
      (FOR_WHOEVER_GOES.has(pattern) && !goes)
      ? []
      : [{ href: withQuery(pattern, url), label: t(page.label) }];
  });
}

/** The staff role whose work is in the portal: their team, its tasks and its money. */
const PORTAL_STAFF = 'team_leader';

/**
 * Whether the portal offers `actor` the control panel: the guard of `/admin`, asked as if the session had a second
 * factor, since the panel itself asks for it and leads the person to the step that gives it. It is not offered to a
 * person whose only staff role is Team Leader (docs/slices/P1-22.md, repair 44): it held nothing for them but their
 * own team's money, which the portal has. The address and its guard are as they were.
 */
export function opensPanel(actor: Actor | undefined): boolean {
  if (actor === undefined) return false;
  const beyond = actor.assignments.some(
    (each) => each.staff && (each.role !== PORTAL_STAFF || each.delegated !== undefined),
  );
  return beyond && sees({ ...actor, secondFactor: true }, '/admin', {});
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

/** What the readers below need to draw a link. */
export interface PortalNavContext {
  /** The person's actor, read by the page or by the layout (./actor.ts); none when it could not be read. */
  actor: Actor | undefined;
  /** Who the person is to the frame (./person.ts); none when that could not be read. */
  who: PortalPerson | undefined;
  /** Whether the deployment has a chat. */
  chat: boolean;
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

/**
 * The places of the person, for the phone's bar and for the side bar (docs/slices/P1-22.md, section 2). They follow
 * the roles a person has, the ones that wait for the second sign-in step included, so that the bar does not change
 * with the session; what a place opens is guarded on its own, and Money tells a leader without that step how to set
 * it up. A person whose roles could not be read is drawn what a session alone opens.
 */
export function portalPlaces(
  who: PortalPerson | undefined,
  chat: boolean,
): { bar: PortalPlaceName[]; side: PortalPlaceName[] } {
  if (who === undefined) return { bar: ['today', 'trip', 'team'], side: ['today', 'trip', 'team'] };
  // Someone who has applied and waits holds an applicant's role alone, which reads nothing of the portal's.
  if (!portalSees(who.roles, PLACE_OF.materials.pattern, {})) return { bar: [], side: [] };
  const leads = who.leads.length > 0;
  const bar = PORTAL_PLACES.filter((place) => {
    switch (place) {
      case 'trip':
        return !leads;
      case 'team':
        return who.team;
      case 'money':
        return leads;
      case 'chat':
        return chat && portalSees(who.roles, PLACE_OF.chat.pattern, {});
      case 'today':
      case 'materials':
        return true;
    }
  });
  return { bar, side: leads ? [...bar, 'trip'] : bar };
}

/** One place of the bar or of the side bar. */
export interface PortalLink {
  place: PortalPlaceName;
  href: string;
  label: string;
  drawing: PlaceDrawing;
  /** Whether it is the page drawn, or holds it. */
  current: boolean;
}

/** The page behind the person's picture: what stands under it belongs to no place of the bar. */
const PICTURE = '/account';

function linksOf(context: PortalNavContext, places: readonly PortalPlaceName[]): PortalLink[] {
  const chain = portalChainOf(context.place.pattern).reverse();
  const [holder] = chain.includes(PICTURE)
    ? []
    : chain.flatMap((pattern) => placeAt(pattern, places) ?? []);
  return places.map((name) => {
    const { pattern, label, drawing } = PLACE_OF[name];
    return {
      place: name,
      href: withQuery(pattern, context.url),
      label: context.t(label),
      drawing,
      current: name === holder,
    };
  });
}

/** The places of the phone's bar, the one that holds the page drawn marked; none for a person without a bar. */
export function portalBar(context: PortalNavContext): PortalLink[] {
  return linksOf(context, portalPlaces(context.who, context.chat).bar);
}

/** The places of the side bar: those of the phone's, and for a leader My trip after them. */
export function portalSide(context: PortalNavContext): PortalLink[] {
  return linksOf(context, portalPlaces(context.who, context.chat).side);
}

/**
 * Where the Receipt button leads, or nothing for a person who may not enter an expense: the new expense of the one
 * team they lead, or the list of their teams when there are several. It asks the guard's question of the actor of
 * the session, so a leader without the second step has no button that would refuse them.
 */
export function portalReceipt(context: PortalNavContext): string | undefined {
  const { actor, who, url } = context;
  if (actor === undefined || who === undefined) return undefined;
  const teams = who.leads.filter((team) => isPlain(authorize(actor, 'expenses.enter', { team })));
  const [only, ...others] = teams;
  if (only === undefined) return undefined;
  const path =
    others.length > 0 ? PLACE_OF.money.pattern : pathOf('/portal/money/[team]/new', { team: only });
  return path === undefined ? undefined : withQuery(path, url);
}

/** One step of the trail: a name, and the address of a page above the one drawn. */
export interface PortalCrumb {
  label: string;
  href: string | undefined;
}

/**
 * The trail of the page drawn: each page above it from its place on, and the page itself last, a record's page by
 * the name the page gave it. Today is not on it, and a page of the first level has none (docs/slices/P1-22.md, 3.1).
 */
export function portalTrailOf(context: PortalNavContext): PortalCrumb[] {
  const whole = portalChainOf(context.place.pattern);
  const twin = portalPageOf(context.place.pattern)?.twin === true;
  const chain = (twin ? whole.toSpliced(-2, 1) : whole).filter(
    (pattern) => pattern !== PORTAL_HOME,
  );
  if (chain.length < 2) return [];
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
 * The link back on a phone: to the page above, by its name. A place of the person's bar has none. `back`, given by a
 * page that draws a step of its own, leads to the page the step was opened from.
 */
export function portalBackOf(
  context: PortalNavContext,
  back?: PortalCrumb,
): PortalCrumb | undefined {
  if (back !== undefined) return back;
  const { pattern, params } = context.place;
  const page = portalPageOf(pattern);
  if (page?.parent === undefined || page.twin === true) return undefined;
  if (placeAt(pattern, portalPlaces(context.who, context.chat).bar) !== undefined) return undefined;
  const path = pathOf(page.parent, params);
  if (path === undefined || portalPageOf(page.parent) === undefined) return undefined;
  return { label: nameOf(context, page.parent), href: withQuery(path, context.url) };
}
