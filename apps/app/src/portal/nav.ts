/**
 * The pages a person has for themselves as data (docs/slices/P1-23.md, section 3; docs/portal.md, §2): one manifest,
 * `PORTAL_PAGES`, keyed by the route pattern of src/routes.ts, says what a page is called and what stands above it, and
 * `ownPages` says which of them open to somebody. The places they stand in are the list of src/shell/places.ts, and the
 * readers of the menu are those of src/panel/nav.ts: one menu for everybody.
 *
 * - Someone who has applied and waits has no menu: their season is one page.
 * - Everyone else has Today and Messages, and in the season's card My trip, Team from the day they are accepted, the
 *   same whether they have a team or have opened it (docs/slices/P1-24.md, section 3), Money for a leader, and
 *   Materials.
 *
 * Every other page is reached from one of these: the account and what belongs to it from the person's picture, and the
 * dates, the travel, what to bring, the rules and the application of a season are parts of My trip, to which the addresses
 * they had lead on (components/trip-steps/paths.ts). What a person may open is asked of the
 * route's guard (`portalSees`), as src/panel/nav.ts asks it for the pages of the office.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';

import { withQuery } from '../components/staff/paths.ts';
import { type AppPage, type OwnPages, pathOf, sees } from '../panel/nav.ts';
import { type Params, routeOf } from '../routes.ts';

import type { PortalPerson } from './person.ts';

/** Today: the page every other stands under, and the address the installed portal starts at. */
export const PORTAL_HOME = '/home';

/** My trip, and the page of one season in it, by the season's slug as `/apply` and `/travel` name it. */
export const TRIP_PATH = '/trip';

export function tripPath(slug: string): string {
  return `${TRIP_PATH}/${encodeURIComponent(slug)}`;
}

/** A page a person has for themselves. */
export interface PortalPage extends AppPage {
  /** An address of before that leads on to its new home; no link goes to it. */
  leadsOn?: true;
}

/** Every page of the portal, by its route pattern, each under the page a person reaches it from. */
export const PORTAL_PAGES: Readonly<Record<string, PortalPage>> = {
  '/home': { label: 'portal.page.home' },
  // docs/slices/P2-12.md: what the platform told the person, "For me" under Messages, and what it tells them. Whoever
  // has no menu opens it from their own settings.
  '/notifications': { label: 'notifications.title', parent: '/me' },
  '/notifications/settings': { label: 'notifications.settings.title', parent: '/me' },
  // docs/slices/P3-07.md: a survey to answer. Today names those that wait, and the address of their list leads on to it.
  '/surveys': { label: 'survey.own.title', parent: '/home', leadsOn: true },
  '/surveys/[survey]': { label: 'survey.own.page', parent: '/home' },

  // docs/slices/P1-22.md, 3.12: the person's season, one page.
  '/trip': { label: 'portal.place.trip', parent: '/home' },
  '/trip/[season]': { label: 'portal.place.trip', parent: '/home' },
  // docs/slices/P2-07.md: the calendar of whoever goes with no season, and the link of one's own calendar.
  '/calendar': { label: 'events.portal.title', parent: '/trip' },
  '/calendar/feed': { label: 'events.feed.title', parent: '/calendar' },
  // docs/slices/P1-22.md, question 7: the programme of a day of a leader's own team.
  '/calendar/programme': { label: 'events.programme.title', parent: '/team' },
  // docs/slices/P2-06.md: what to bring and the rules, for whoever may use them and goes with no season.
  '/checklists': { label: 'getInvolved.packing', parent: '/trip' },
  // Both of its other addresses take a post and lead on to where that part is drawn.
  '/checklists/rules': { label: 'checklists.rules.title', parent: '/checklists', leadsOn: true },
  '/checklists/[season]': { label: 'getInvolved.packing', parent: '/checklists', leadsOn: true },
  // docs/slices/P2-04.md: the travel form of one season; the address without one leads on to the travel in My trip.
  '/travel': { label: 'portal.page.travel', parent: '/trip', leadsOn: true },
  '/travel/[season]': { label: 'trip.form.title', parent: '/trip' },
  '/applications': { label: 'applicationPage.own', parent: '/trip' },
  // docs/slices/P2-09.md: the person's words of one season. The address without a season leads on to the newest they may
  // write of, for a menu that names none.
  '/portal/testimonials': { label: 'showcase.own.title', parent: '/trip' },
  '/portal/testimonials/[season]': { label: 'showcase.own.page', parent: '/trip' },
  // docs/slices/P4-01.md: the seasons behind the person, which stand in My trip; both addresses lead on to it.
  '/portal/seasons': { label: 'thanks.past.title', parent: '/trip', leadsOn: true },
  '/portal/seasons/[season]': { label: 'thanks.past.page', parent: '/trip', leadsOn: true },

  // docs/slices/P2-03.md; docs/slices/P1-24.md, section 3: the person's own team, a secret until they open it.
  '/team': { label: 'portal.tab.team', parent: '/home' },
  '/team/day': { label: 'teamDay.title', parent: '/team', leadsOn: true },
  // docs/slices/P3-05.md: the tasks of the person's teams beside their team, one task, a leader's new task and
  // page of changes; "My tasks", the person's tasks across teams.
  '/team/tasks': { label: 'teams.portal.tasks', parent: '/team' },
  '/team/tasks/[task]': { label: 'tasks.task.page', parent: '/team/tasks' },
  '/team/tasks/[task]/edit': { label: 'tasks.edit.page', parent: '/team/tasks/[task]' },
  '/portal/tasks/offline': { label: 'tasks.mine.title', parent: '/team/tasks', twin: true },
  // The addresses they had, which lead on and keep the posts (docs/slices/P1-23.md, section 4).
  '/portal/team': { label: 'portal.tab.team', parent: '/home', leadsOn: true },
  '/portal/team/tasks': { label: 'teams.portal.tasks', parent: '/team', leadsOn: true },
  '/portal/team/tasks/new': { label: 'teams.portal.tasks', parent: '/team', leadsOn: true },
  '/portal/team/tasks/[task]': {
    label: 'tasks.task.page',
    parent: '/team/tasks',
    leadsOn: true,
  },
  '/portal/team/tasks/[task]/edit': {
    label: 'tasks.edit.page',
    parent: '/team/tasks/[task]',
    leadsOn: true,
  },
  '/portal/tasks': { label: 'teams.portal.tasks', parent: '/team', leadsOn: true },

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

  // docs/slices/P2-05.md: the materials of the person's seasons, and one of them, at `/materials` (docs/slices/P1-23.md,
  // section 4), where the addresses of before lead. The copies a device keeps are `KEPT_PAGES`, below.
  '/portal/resources': { label: 'portal.page.resources', parent: '/home', leadsOn: true },
  '/portal/resources/[resource]': {
    label: 'portal.page.resource',
    parent: '/portal/resources',
    leadsOn: true,
  },

  // docs/slices/P2-14.md: the chat service in a frame.
  '/chat': { label: 'portal.tab.chat', parent: '/home' },

  // The person's own settings, behind their picture (docs/slices/P1-23.md, section 5.1), and the pages that have a step
  // of their own; the older addresses lead there and take the posts of its sections.
  '/me': { label: 'app.me', parent: '/home' },
  '/account': { label: 'account.title', parent: '/me' },
  '/settings/notifications': { label: 'settings.notifications.link', parent: '/me' },
  '/account/second-factor': { label: 'account.secondFactor.step', parent: '/me' },
  '/account/sessions': { label: 'portal.page.sessions', parent: '/me' },
  // docs/slices/P3-06.md: what a device keeps for writing, what waits on it, and what was sent.
  '/portal/sync': { label: 'sync.title', parent: '/me' },
  '/account/data': { label: 'portal.page.data', parent: '/me' },
};

/**
 * The pages a device keeps to read (docs/slices/P2-05.md, choice 8), drawn in the portal's frame without what
 * is the person's (Portal.astro, `offline`). They are no pages of `PORTAL_PAGES`: the service worker answers
 * them from its own cache, and no list leads to them.
 */
const KEPT_PAGES: Readonly<Record<string, AppPage>> = {
  '/portal/resources/offline': { label: 'resources.offline.title', parent: '/portal/resources' },
  '/portal/resources/[resource]/offline': {
    label: 'portal.page.resource',
    parent: '/portal/resources/offline',
  },
};

/** The entry of a pattern, when the manifest has one of its own or a device keeps its page. */
export function portalPageOf(pattern: string): AppPage | undefined {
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

/** What holds nothing for somebody who waits: travel is asked of whoever goes, and tasks are a team's. */
const FOR_WHOEVER_GOES: ReadonlySet<string> = new Set(['/travel', '/team/tasks']);

/** The staff role whose work is among a person's own pages: their team, its tasks and its money. */
const PORTAL_STAFF = 'team_leader';

/**
 * Whether `actor` has a part in the office: the guard of `/admin`, asked as if the session had a second factor, since
 * the page itself asks for it and leads the person to the step that gives it. Whoever is a Team Leader and nothing
 * more of staff has none (docs/slices/P1-22.md, repair 44): it held nothing for them but their own team's money, which
 * is among their own pages. The address and its guard are as they were.
 */
export function opensPanel(actor: Actor | undefined): boolean {
  if (actor === undefined) return false;
  const beyond = actor.assignments.some(
    (each) => each.staff && (each.role !== PORTAL_STAFF || each.delegated !== undefined),
  );
  return beyond && sees({ ...actor, secondFactor: true }, '/admin', {});
}

/** The materials, which every role of a season reads, and an applicant's does not. */
const MATERIALS = '/portal/resources';

/**
 * Whether somebody has a menu: not whoever applied and waits, nor an account without a person or a role. Whoever came
 * before and applied again keeps theirs, with the years behind them.
 */
export function hasMenu(who: PortalPerson | undefined): boolean {
  return who === undefined || portalSees(who.roles, MATERIALS, {});
}

/** The roles somebody goes with, or went. */
const TRAVELLERS: ReadonlySet<string> = new Set([
  'missionary',
  'assistant_leader',
  'team_leader',
  'applicant',
  'alumni',
]);

/**
 * The person's own pages, for the readers of the menu. They follow the roles a person has, the ones that wait for the
 * second sign-in step included, so that the menu does not change with the session; what a page opens is guarded on its
 * own, and Money tells a leader without that step how to set it up. For a person whose roles could not be read it is
 * what a session alone opens. Whoever works in the office (`office`) has a menu whatever they have of their own: a
 * stand-in for one permission may have nothing else.
 */
export function ownPages(
  who: PortalPerson | undefined,
  chat: boolean,
  { office = false }: { office?: boolean } = {},
): OwnPages {
  const roles = who?.roles;
  const goes = who === undefined || portalSees(roles, MATERIALS, {});
  const travels =
    who === undefined || (roles?.assignments.some((each) => TRAVELLERS.has(each.role)) ?? false);
  return {
    pageOf: portalPageOf,
    opens: (pattern, params) => {
      if (pattern === TRIP_PATH || pattern === `${TRIP_PATH}/[season]`) return travels;
      if (pattern === '/team') return who === undefined || who.team;
      if (pattern === '/portal/money') return who !== undefined && who.leads.length > 0;
      if (pattern === '/chat' && !chat) return false;
      if (FOR_WHOEVER_GOES.has(pattern) && !goes) return false;
      return portalPageOf(pattern) !== undefined && portalSees(roles, pattern, params);
    },
    ...(office || hasMenu(who) ? {} : { alone: true as const }),
  };
}

/** Who asks for the Receipt button, and from where. */
export interface ReceiptContext {
  /** The person's actor, read by the page or by the frame (./actor.ts); none when it could not be read. */
  actor: Actor | undefined;
  /** Who the person is (./person.ts); none when that could not be read. */
  who: Pick<PortalPerson, 'leads'> | undefined;
  /** The page's own address, whose `?lang=` the link keeps. */
  url: URL;
}

/**
 * Where the Receipt button leads, or nothing for a person who may not enter an expense: the new expense of the one
 * team they lead, or the list of their teams when there are several. It asks the guard's question of the actor of
 * the session, so a leader without the second step has no button that would refuse them.
 */
export function portalReceipt({ actor, who, url }: ReceiptContext): string | undefined {
  if (actor === undefined || who === undefined) return undefined;
  const teams = who.leads.filter((team) => isPlain(authorize(actor, 'expenses.enter', { team })));
  const [only, ...others] = teams;
  if (only === undefined) return undefined;
  // Whoever works in the office has the season's money at Money, and the list of their own teams where it was.
  const list = opensPanel(actor) ? '/portal/money' : '/money';
  const path = others.length > 0 ? list : pathOf('/portal/money/[team]/new', { team: only });
  return path === undefined ? undefined : withQuery(path, url);
}
