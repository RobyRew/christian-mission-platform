/**
 * Every route of this service, with the guard each of its methods passes (docs/slices/P0-02c.md,
 * docs/plan/02-architecture.md §3). A route that is not listed here is refused, and a test fails when a
 * route file has no entry or an entry no file. Changed only by whoever leads the build
 * (docs/plan/08-phases.md).
 */
import type { Condition, PermissionKey } from '@platform/core/access/catalogue';
import { normalId, ORGANISATION, type Target } from '@platform/core/access/scopes';
import { IDENTITY_PATHS } from '@platform/core/identity';
import type { Method } from '@platform/core/routes';

import { SIGN_IN_FAILED_PATH, STEP_UP_PATH } from './step-up.ts';

/** The parameters the router read from an address, by their names in the route's pattern. */
export type Params = Readonly<Record<string, string | undefined>>;

/**
 * What a request has to pass before its route runs.
 *
 * - `public`: nothing. No session is read and no database is touched.
 * - `webhook`: no session; the route itself checks the sender's signature.
 * - `session`: a signed-in account, whether or not a person is linked to it. A route that serves what is a
 *   person's own is of this kind.
 * - `permission`: the permission, for the target the route's parameters name. `holds` lists the conditions
 *   the route finds true itself; a way held under any other condition counts as closed.
 */
export type Guard =
  | { kind: 'public' }
  | { kind: 'webhook' }
  | { kind: 'session' }
  | {
      kind: 'permission';
      permission: PermissionKey;
      /** The target the parameters name, or nothing when they name none: the route then answers 404. */
      target: (params: Params) => Target | undefined;
      holds?: readonly Condition[];
      /** A recent sign-in with a second factor is required (docs/slices/P1-02.md, part 2, ruling 15). */
      recent?: true;
    };

export interface RouteEntry {
  /** The guard of each method the route answers. `HEAD` takes the guard of `GET` when it is not named. */
  methods: Partial<Record<Method, Guard>>;
  /** A page a person opens: a read of it without a session is sent to the sign-in. */
  page?: boolean;
}

export const PUBLIC: Guard = { kind: 'public' };
export const SESSION: Guard = { kind: 'session' };
export const WEBHOOK: Guard = { kind: 'webhook' };

/** The target of a route that acts on the organisation itself. */
export function organisation(): Target {
  return ORGANISATION;
}

/**
 * The target of a route that acts in the season one of its parameters names. The parameter passes through
 * `normalId`; a text that is no id names no season.
 */
export function seasonTarget(name: string): (params: Params) => Target | undefined {
  return (params) => {
    const value = params[name];
    const season = value === undefined ? undefined : normalId(value);
    return season === undefined ? undefined : { season };
  };
}

/** `seasons.manage` for the organisation: the list of seasons, a new season, the feature, the regions. */
const SEASONS_ORGANISATION: Guard = {
  kind: 'permission',
  permission: 'seasons.manage',
  target: organisation,
};

/** `seasons.manage` for the season the address names. */
const SEASONS_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'seasons.manage',
  target: seasonTarget('season'),
};

/**
 * `content.manage` for the organisation: every route of the page editor (docs/slices/P1-04.md, decision 22)
 * and of the resources (docs/slices/P1-08.md, decision 14).
 */
const CONTENT: Guard = { kind: 'permission', permission: 'content.manage', target: organisation };

/** `roles.assign` for the organisation: the roles screen (docs/slices/P1-02.md, part 2, ruling 25). */
const ROLES_ORGANISATION: Guard = {
  kind: 'permission',
  permission: 'roles.assign',
  target: organisation,
};

/** `roles.assign` for the season the address names: the roles screen of one season. */
const ROLES_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'roles.assign',
  target: seasonTarget('season'),
};

/**
 * `inbox.manage` for the organisation: the inbox (docs/slices/P1-09.md, decision 5). The route finds
 * `addressed_to_actor` true itself, by the context it reads under (`asStaffHolding`): the database shows a
 * person who holds the permission under that condition the messages addressed to them and no other.
 */
const INBOX: Guard = {
  kind: 'permission',
  permission: 'inbox.manage',
  target: organisation,
  holds: ['addressed_to_actor'],
};

/** `inbox.manage` held plainly for the organisation: the list of routes (decision 18). */
const INBOX_KEEPERS: Guard = {
  kind: 'permission',
  permission: 'inbox.manage',
  target: organisation,
};

/** The routes, each under the pattern the router matches it by. */
export const ROUTES: Readonly<Record<string, RouteEntry>> = {
  '/healthz': { methods: { GET: PUBLIC } },
  // docs/slices/P0-02c.md, part 2 (decision 22). `/` sends the browser to the public site; the provider
  // returns there after a sign-out and after a failed callback.
  '/': { methods: { GET: PUBLIC } },
  [IDENTITY_PATHS.signIn]: { methods: { GET: PUBLIC } },
  [IDENTITY_PATHS.callback]: { methods: { GET: PUBLIC } },
  [IDENTITY_PATHS.signOut]: { methods: { POST: PUBLIC } },
  [IDENTITY_PATHS.webhook]: { methods: { POST: WEBHOOK } },
  '/account': { methods: { GET: SESSION }, page: true },
  // docs/slices/P1-12.md, part 2: the guardian's consent by a link; the token is the only key to the page.
  '/guardian/[token]': { methods: { GET: PUBLIC, POST: PUBLIC } },
  // docs/slices/P1-12.md, part 3 (rulings 39 to 50): applying, and a person's own applications. Each asks for
  // a session and finds the person's own rows by the session alone; the season is named by its slug, so it is
  // the page that answers 404 for one that is not there.
  '/apply': { methods: { GET: SESSION }, page: true },
  '/apply/[season]': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/apply/[season]/file': { methods: { POST: SESSION } },
  '/apply/[season]/file/[asset]': { methods: { GET: SESSION }, page: true },
  '/apply/[season]/dates.ics': { methods: { GET: SESSION } },
  '/applications': { methods: { GET: SESSION }, page: true },
  // The page the middleware draws a browser's refused read with (ruling 51). Opened by its own address it is
  // the page of an address that names nothing.
  '/refused': { methods: { GET: PUBLIC } },
  '/admin': {
    methods: { GET: { kind: 'permission', permission: 'system.manage', target: organisation } },
    page: true,
  },
  // docs/slices/P1-01.md, part 2: the season editor (the route table of "The pieces") and the regions
  // (ruling 24). The feature names its season in the body, so its guard is the organisation's.
  '/admin/seasons': { methods: { GET: SEASONS_ORGANISATION }, page: true },
  '/admin/seasons/new': {
    methods: { GET: SEASONS_ORGANISATION, POST: SEASONS_ORGANISATION },
    page: true,
  },
  '/admin/seasons/[season]': {
    methods: { GET: SEASONS_OF_SEASON, POST: SEASONS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/state': {
    methods: { GET: SEASONS_OF_SEASON, POST: SEASONS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/feature': { methods: { POST: SEASONS_ORGANISATION } },
  '/admin/seasons/[season]/hero': { methods: { POST: SEASONS_OF_SEASON } },
  '/admin/seasons/[season]/files/[asset]/[width].[format]': {
    methods: { GET: SEASONS_OF_SEASON },
  },
  // docs/slices/P1-11.md, part 2 (ruling 32): the questions of a season's application form.
  '/admin/seasons/[season]/questions': {
    methods: { GET: SEASONS_OF_SEASON, POST: SEASONS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/questions/[version]': {
    methods: { GET: SEASONS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/questions/[version]/preview': {
    methods: { GET: SEASONS_OF_SEASON },
    page: true,
  },
  '/admin/regions': {
    methods: { GET: SEASONS_ORGANISATION, POST: SEASONS_ORGANISATION },
    page: true,
  },
  // docs/slices/P1-04.md, part 2 (ruling 30): the page editor. A key that names no page is the route's 404.
  '/admin/pages': { methods: { GET: CONTENT }, page: true },
  '/admin/pages/[key]': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/pages/[key]/upload': { methods: { POST: CONTENT } },
  '/admin/pages/[key]/preview': { methods: { GET: CONTENT }, page: true },
  '/admin/pages/[key]/history': { methods: { GET: CONTENT }, page: true },
  '/admin/pages/files/[asset]/[width].[format]': { methods: { GET: CONTENT } },
  // docs/slices/P1-08.md, part 2 (the route table of "Access"): the resources of the public site.
  '/admin/resources': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/resources/new': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/resources/[resource]': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/resources/[resource]/upload': { methods: { POST: CONTENT } },
  '/admin/resources/[resource]/files/[asset]': { methods: { GET: CONTENT } },
  // docs/slices/P1-09.md, part 2: the inbox, a message of it, and the routes a visitor chooses among.
  '/admin/inbox': { methods: { GET: INBOX }, page: true },
  '/admin/inbox/[id]': { methods: { GET: INBOX, POST: INBOX }, page: true },
  '/admin/inbox/routes': { methods: { GET: INBOX_KEEPERS, POST: INBOX_KEEPERS }, page: true },
  // docs/slices/P1-02.md, part 2 (rulings 13, 15 and 25): the roles screen, whose posts (grant, end, revoke)
  // ask for a recent sign-in with a second factor; the second-factor page; the step-up.
  '/admin/roles': {
    methods: { GET: ROLES_ORGANISATION, POST: { ...ROLES_ORGANISATION, recent: true } },
    page: true,
  },
  '/admin/seasons/[season]/roles': {
    methods: { GET: ROLES_OF_SEASON, POST: { ...ROLES_OF_SEASON, recent: true } },
    page: true,
  },
  '/account/second-factor': { methods: { GET: SESSION }, page: true },
  [STEP_UP_PATH]: { methods: { GET: PUBLIC } },
  [SIGN_IN_FAILED_PATH]: { methods: { GET: PUBLIC }, page: true },
};

/**
 * The entry a pattern has of its own. A name every object carries, such as `constructor`, is no entry.
 */
export function routeOf(pattern: string): RouteEntry | undefined {
  return Object.hasOwn(ROUTES, pattern) ? ROUTES[pattern] : undefined;
}

/**
 * Every file under the pages of this service, as its place under this directory, read when the service is
 * built. Each is a route: a test fails for a file that is neither an `.astro` page nor a `.ts` endpoint.
 */
export const ROUTE_FILES: readonly string[] = Object.keys(import.meta.glob('./pages/**/*'));
