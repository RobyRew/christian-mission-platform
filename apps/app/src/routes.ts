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
 * - `applicant`: a signed-in account or the holder of an applicant's pass (docs/slices/P1-19.md, rule 7), for
 *   the pages of a person's own application and nothing else; with `open`, anyone, for the form, its posts and
 *   the page that asks for a code: the session and the pass are read when they are there. No role is loaded.
 * - `staff`: a signed-in person who holds a staff role, in a session with a second factor. For the pages of
 *   the control panel that belong to no one permission (the overview, the list of everything): what they
 *   draw is decided item by item, by the guard of the route each item opens (docs/slices/P1-18.md).
 * - `permission`: the permission, for the target the route's parameters name. `holds` lists the conditions
 *   the route finds true itself; a way held under any other condition counts as closed.
 */
export type Guard =
  | { kind: 'public' }
  | { kind: 'webhook' }
  | { kind: 'session' }
  | { kind: 'applicant'; open?: true }
  | { kind: 'staff' }
  | {
      kind: 'permission';
      permission: PermissionKey;
      /** The target the parameters name, or nothing when they name none: the route then answers 404. */
      target: (params: Params) => Target | undefined;
      /**
       * The permission held in any place is enough, and `target` is not read: for a page whose address names
       * none and whose rows the database gives by the reader's own reach (docs/slices/P1-13.md, decision 3).
       */
      anywhere?: true;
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
export const STAFF: Guard = { kind: 'staff' };
export const APPLICANT: Guard = { kind: 'applicant' };
export const APPLICANT_OPEN: Guard = { kind: 'applicant', open: true };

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

/**
 * The target of a route that acts on the team one of its parameters names (docs/slices/P3-01.md): the money
 * of a leader's team. The parameter passes through `normalId`; a text that is no id names no team.
 */
export function teamTarget(name: string): (params: Params) => Target | undefined {
  return (params) => {
    const value = params[name];
    const team = value === undefined ? undefined : normalId(value);
    return team === undefined ? undefined : { team };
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

/** `statistics.visits` for the organisation: the visits of the public site (docs/slices/P2-13.md). */
const VISITS: Guard = { kind: 'permission', permission: 'statistics.visits', target: organisation };

/** `roles.assign` for the organisation: Access, and the posts of its acts (docs/slices/P1-02.md, part 2, ruling 25). */
const ROLES_ORGANISATION: Guard = {
  kind: 'permission',
  permission: 'roles.assign',
  target: organisation,
};

/** `roles.define` for the organisation: the role editor (docs/slices/P2-11.md). */
const ROLES_DEFINE: Guard = {
  kind: 'permission',
  permission: 'roles.define',
  target: organisation,
};

/** `roles.assign` for the season the address names: the acts on the roles of one season. */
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

/** `exports.people` for the organisation: the requests about one's data (docs/slices/P2-02.md). */
const REQUESTS: Guard = { kind: 'permission', permission: 'exports.people', target: organisation };

/** `seasons.delete_data` for the organisation: the erasures and the periods of retention (docs/slices/P4-02.md). */
const DATA_DELETION: Guard = {
  kind: 'permission',
  permission: 'seasons.delete_data',
  target: organisation,
};

/**
 * `applications.read` for the organisation: the people directory and a person's page (docs/slices/P2-01.md,
 * choice 1). The `POST` of the list is its search, which reads and changes nothing.
 */
const PEOPLE_DIRECTORY: Guard = {
  kind: 'permission',
  permission: 'applications.read',
  target: organisation,
};

/** `campaigns.send` for the organisation: an invitation or a message to people of every year (docs/slices/P1-23.md). */
const MESSAGES_ORGANISATION: Guard = {
  kind: 'permission',
  permission: 'campaigns.send',
  target: organisation,
};

/** `exports.people` for the organisation: a file of people of every year (docs/slices/P1-23.md, section 7). */
const PEOPLE_EXPORT: Guard = {
  kind: 'permission',
  permission: 'exports.people',
  target: organisation,
};

/** `teams.read` for the season the address names: the views of its teams (docs/slices/P2-03.md). */
const TEAMS_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'teams.read',
  target: seasonTarget('season'),
};

/** `teams.manage` for the season the address names: the board, a team's changes, the publication. */
const TEAMS_MANAGE_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'teams.manage',
  target: seasonTarget('season'),
};

/** `announcements.write` for the season the address names: its announcements (docs/slices/P2-08.md). */
const ANNOUNCEMENTS_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'announcements.write',
  target: seasonTarget('season'),
};

/** `newsletter.manage` for the organisation: the newsletter is the organisation's (docs/slices/P2-08.md). */
const NEWSLETTER: Guard = {
  kind: 'permission',
  permission: 'newsletter.manage',
  target: organisation,
};

/** `tasks.manage` for the season the address names (docs/slices/P3-05.md). */
const TASKS_OF_SEASON: Guard = {
  kind: 'permission',
  permission: 'tasks.manage',
  target: seasonTarget('season'),
};

/**
 * The permission held in any place (docs/slices/P1-13.md, decision 3): the guard of a route whose address
 * names no target. `target` is never read under `anywhere`.
 */
function anywhere(permission: PermissionKey): Extract<Guard, { kind: 'permission' }> {
  return { kind: 'permission', permission, target: organisation, anywhere: true };
}

/**
 * `programme.manage` in any place: a Team Leader holds it in their team, once the teams are published. The route holds
 * that condition for the page, whose context names it and whose rows the database gives (`programme_teams` of
 * 0101_day_programme.sql).
 */
const PROGRAMME: Guard = { ...anywhere('programme.manage'), holds: ['assignments_published'] };

/**
 * `applications.read_medical` in any place, for the health part of a leader's own team: a Team Leader holds it in their
 * team while the season is in preparation or in mission. The route holds that condition for the page, whose context names
 * it; whose answers open is said by the database (`team_health_people` of 0100_leader_day.sql).
 */
const TEAM_HEALTH: Guard = {
  ...anywhere('applications.read_medical'),
  holds: ['season_in_preparation_or_mission'],
};

/** The routes, each under the pattern the router matches it by. */
export const ROUTES: Readonly<Record<string, RouteEntry>> = {
  '/healthz': { methods: { GET: PUBLIC } },
  // docs/slices/P1-23.md, section 2: the app's one address, where the provider returns the browser after a sign-out.
  // Anybody opens it; the middleware reads the session and the pass and asks the guard of what it draws (door.ts).
  '/': { methods: { GET: APPLICANT_OPEN }, page: true },
  [IDENTITY_PATHS.signIn]: { methods: { GET: PUBLIC } },
  [IDENTITY_PATHS.callback]: { methods: { GET: PUBLIC } },
  [IDENTITY_PATHS.signOut]: { methods: { POST: PUBLIC } },
  [IDENTITY_PATHS.webhook]: { methods: { POST: WEBHOOK } },
  // docs/slices/P1-23.md, section 5.1: a person's own settings, whose post keeps whether the keys of one letter are on.
  '/me': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P2-02.md: the account's address leads there; its post saves the person's language.
  '/account': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P1-12.md, part 2: the guardian's consent by a link; the token is the only key to the page.
  '/guardian/[token]': { methods: { GET: PUBLIC, POST: PUBLIC } },
  // An invitation to a role by email (0061_role_invitation.sql): a session, and the token of the link.
  '/invite/[token]': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P1-19.md (rules 1 to 8): applying with no account first, and a person's own applications. These
  // are every route an applicant's pass opens; the form, its posts and the page that asks for a code are open to
  // anyone. The person's own rows are found by the session or the pass alone; the season is named by its slug,
  // so it is the page that answers 404 for one that is not there.
  '/apply': { methods: { GET: APPLICANT_OPEN }, page: true },
  '/apply/[season]': { methods: { GET: APPLICANT_OPEN, POST: APPLICANT_OPEN }, page: true },
  '/apply/[season]/file/[asset]': { methods: { GET: APPLICANT }, page: true },
  '/apply/[season]/dates.ics': { methods: { GET: APPLICANT } },
  '/applications': { methods: { GET: APPLICANT_OPEN, POST: APPLICANT_OPEN }, page: true },
  // The season's picture on the card of the form: what the public site shows, from this service's own origin.
  '/apply/[season]/photo': { methods: { GET: PUBLIC } },
  // The page the middleware draws a browser's refused read with (ruling 51). Opened by its own address it is
  // the page of an address that names nothing.
  '/refused': { methods: { GET: PUBLIC } },
  // docs/slices/P1-18.md (decisions 9 and 10): the overview of the control panel and the list of all of it.
  '/admin': { methods: { GET: STAFF }, page: true },
  '/admin/more': { methods: { GET: STAFF }, page: true },
  // docs/slices/P1-22.md, sections 3.9 and 4: the list of the sections of Settings, each drawn by its own guard; the
  // language chosen in the menu of the picture, saved on the person.
  '/admin/settings': { methods: { GET: STAFF }, page: true },
  // docs/slices/P1-23.md, sections 4 and 5: the settings of the organisation, whose sections each have an address under
  // it and the guard of the page they were; the address before leads on.
  '/settings': { methods: { GET: STAFF }, page: true },
  // Its lists: the places, the churches and the regions, the subjects of the contact form. Each has the guard of the
  // page it was, which leads on to it and keeps its posts.
  '/settings/places': { methods: { GET: anywhere('teams.manage') }, page: true },
  '/settings/churches': { methods: { GET: SEASONS_ORGANISATION }, page: true },
  '/settings/contact': { methods: { GET: INBOX_KEEPERS }, page: true },
  // The automatic emails and one of them, and the server: read here, posted at the addresses they had.
  '/settings/emails': { methods: { GET: SEASONS_ORGANISATION }, page: true },
  '/settings/emails/[key]': { methods: { GET: SEASONS_ORGANISATION }, page: true },
  '/settings/server': {
    methods: { GET: { kind: 'permission', permission: 'system.manage', target: organisation } },
    page: true,
  },
  // Personal data and one season's part of it, read here and posted at the addresses they had. The history, one list
  // where there were three; the people its field completes with, behind the guard of All people; and its file, behind the
  // guard of every file of people, whose route asks `audit.read` besides.
  '/settings/data': { methods: { GET: REQUESTS }, page: true },
  '/settings/data/seasons/[season]': { methods: { GET: DATA_DELETION }, page: true },
  '/settings/history': {
    methods: { GET: { kind: 'permission', permission: 'audit.read', target: organisation } },
    page: true,
  },
  '/settings/history/people': {
    methods: {
      POST: { kind: 'permission', permission: 'applications.read', target: organisation },
    },
  },
  '/settings/history/file': { methods: { GET: { ...PEOPLE_EXPORT, recent: true } } },
  '/admin/settings/language': { methods: { POST: STAFF } },
  // docs/slices/P1-22.md, 3.2: the search. Any member of staff opens it; each kind of what it finds is asked of the
  // guard of that kind's own page (components/search/find.ts).
  '/admin/search': { methods: { GET: STAFF, POST: STAFF }, page: true },
  // docs/slices/P1-23.md, section 9: the answers of a field that completes, each under the guard of the list it is of.
  '/admin/complete/access': { methods: { POST: anywhere('roles.assign') } },
  '/admin/complete/people': { methods: { POST: anywhere('applications.read') } },
  '/admin/complete/places': { methods: { POST: anywhere('teams.manage') } },
  '/admin/complete/shops': { methods: { POST: anywhere('expenses.enter') } },
  '/admin/complete/churches': { methods: { POST: SEASONS_ORGANISATION } },
  // docs/slices/P1-13.md, part 2 (the route table of "Routes and guards"): what staff do with applications.
  // Each asks its permission in any place; the database gives the rows by the reader's own reach.
  // docs/slices/P1-23.md, section 4: the list is at its short address. The one before leads on to it behind the same
  // guard, and takes the post of the search and the filters.
  '/people': { methods: { GET: anywhere('applications.read') }, page: true },
  '/admin/applications': {
    methods: { GET: anywhere('applications.read'), POST: anywhere('applications.read') },
    page: true,
  },
  '/admin/applications/status': { methods: { POST: anywhere('applications.decide') } },
  // docs/slices/P1-22.md, section 4: Remind, for the sender's own reach. A post, no page.
  '/admin/applications/remind': { methods: { POST: anywhere('campaigns.send') } },
  // docs/slices/P1-S4.md: the saved views of the table, under the table's own permission.
  '/admin/applications/views': {
    methods: { GET: anywhere('applications.read'), POST: anywhere('applications.read') },
    page: true,
  },
  '/admin/applications/export': {
    methods: { GET: anywhere('exports.people'), POST: anywhere('exports.people') },
    page: true,
  },
  '/admin/applications/export/file': {
    methods: { POST: { ...anywhere('exports.people'), recent: true } },
  },
  '/admin/applications/reasons': {
    methods: { GET: { kind: 'permission', permission: 'audit.read', target: organisation } },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: a person of the season is opened at their short address. The address they had leads
  // on to it behind the same guard; the posts and the files of the record keep theirs.
  '/people/[application]': { methods: { GET: anywhere('applications.read') }, page: true },
  '/admin/applications/[application]': {
    methods: { GET: anywhere('applications.read') },
    page: true,
  },
  // Marks the contribution on the record, by the guard of the contributions' own post.
  '/admin/applications/[application]/contribution': {
    methods: { POST: anywhere('contributions.set') },
  },
  '/admin/applications/[application]/status': {
    methods: { POST: anywhere('applications.decide') },
  },
  // Takes that change back while its email waits (docs/slices/P1-22.md, 3.1): the permission of the act itself.
  '/admin/applications/[application]/undo': {
    methods: { POST: anywhere('applications.decide') },
  },
  '/admin/applications/[application]/notes': {
    methods: { POST: { ...anywhere('applications.notes'), holds: ['reason'] } },
  },
  '/admin/applications/[application]/consent': {
    methods: { POST: anywhere('applications.record_consent') },
  },
  '/admin/applications/[application]/reason': {
    methods: { POST: anywhere('applications.read') },
  },
  '/admin/applications/[application]/documents': {
    methods: { POST: anywhere('applications.decide') },
  },
  '/admin/applications/[application]/documents/[document]': {
    methods: { GET: anywhere('applications.read') },
  },
  // docs/slices/P1-01.md, part 2: the season editor (the route table of "The pieces") and the regions
  // (ruling 24). The feature names its season in the body, so its guard is the organisation's.
  // docs/slices/P1-23.md, section 4: the settings of the season in hand and their sections, whose addresses name no
  // season; each page shows one the person may change (components/season-editor/office.ts). The addresses before lead on
  // behind their own guard and keep the posts. Who may know the teams is chosen under `teams.manage` or
  // `seasons.manage` (docs/slices/P1-24.md, 2.1): the page asks for either of the two for the season it shows or saves.
  '/season': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/website': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/form': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/emails': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/emails/[key]': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/roles': { methods: { GET: anywhere('roles.assign') }, page: true },
  '/season/state': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/thanks': { methods: { GET: anywhere('seasons.manage') }, page: true },
  '/season/teams': { methods: { GET: STAFF, POST: STAFF }, page: true },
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
  // docs/slices/P2-10.md: the clone of a season makes a season, as /admin/seasons/new does.
  '/admin/seasons/[season]/clone': {
    methods: { GET: SEASONS_ORGANISATION, POST: SEASONS_ORGANISATION },
    page: true,
  },
  '/admin/seasons/[season]/files/[asset]/[width].[format]': {
    methods: { GET: SEASONS_OF_SEASON },
  },
  // docs/slices/P1-21.md, "The staff's part": the photographs of a season's pictures, and the panel's images of
  // them and of what is drawn.
  '/admin/seasons/[season]/pictures': { methods: { POST: SEASONS_OF_SEASON } },
  '/admin/seasons/[season]/pictures/photo/[asset]': { methods: { GET: SEASONS_OF_SEASON } },
  '/admin/seasons/[season]/pictures/file/[name]': { methods: { GET: SEASONS_OF_SEASON } },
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
  // docs/slices/P1-23.md, section 4: the place Website. What stands under `/admin/pages` leads on to it and keeps the
  // posts. `canvas` is the page as visitors will see it, the one address this service lets its own pages frame
  // (docs/hardening.md, "The page in our own frame").
  '/website': { methods: { GET: CONTENT }, page: true },
  '/website/[key]': { methods: { GET: CONTENT }, page: true },
  '/website/visits': { methods: { GET: VISITS }, page: true },
  // The testimonials and the pictures, whose posts stay under `/admin/testimonials` and `/admin/gallery` with the
  // guards below (docs/slices/P2-09.md).
  '/website/testimonials': { methods: { GET: anywhere('testimonials.moderate') }, page: true },
  '/website/testimonials/[testimonial]': {
    methods: { GET: anywhere('testimonials.moderate') },
    page: true,
  },
  '/website/pictures': { methods: { GET: CONTENT }, page: true },
  '/website/pictures/[item]': { methods: { GET: CONTENT }, page: true },
  '/admin/pages': { methods: { GET: CONTENT }, page: true },
  '/admin/pages/[key]': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/pages/[key]/canvas': { methods: { GET: CONTENT } },
  '/admin/pages/[key]/save': { methods: { POST: CONTENT } },
  // The words and the picture Home opens with in a state of a season: that part of it, and nothing more of it, for
  // whoever may change the site's pages (docs/slices/P1-22.md, question 3).
  '/admin/pages/[key]/opening': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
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
  // docs/slices/P2-05.md ("Routes and guards"): a song's lyrics, chords and video link, its audio, and the
  // set lists of the seasons, held as the resources are.
  '/admin/resources/[resource]/song': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/resources/[resource]/audio': { methods: { GET: CONTENT, POST: CONTENT } },
  '/admin/resources/setlists': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  // docs/slices/P1-23.md, section 4: Messages, at one address for everybody. A session opens it; the page draws the inbox
  // for whoever passes the guard of `/admin/inbox`, asked in the page, and "For me" for the others.
  '/messages': { methods: { GET: SESSION }, page: true },
  '/messages/for-me': { methods: { GET: SESSION }, page: true },
  // The surveys, a view of it: docs/slices/P3-07.md, whose posts keep the addresses under `/admin/surveys`.
  '/messages/surveys': { methods: { GET: anywhere('surveys.manage') }, page: true },
  '/messages/surveys/[survey]': { methods: { GET: anywhere('surveys.manage') }, page: true },
  // What was sent, one message of it, a new one and a draft, and the subscribers: docs/slices/P2-08.md, whose posts keep
  // the addresses under `/admin/campaigns`, `/admin/newsletter` and the season's `announcements`.
  '/messages/sent': { methods: { GET: anywhere('campaigns.send') }, page: true },
  '/messages/sent/[campaign]': { methods: { GET: anywhere('campaigns.send') }, page: true },
  '/messages/new': { methods: { GET: anywhere('campaigns.send') }, page: true },
  '/messages/new/[campaign]': { methods: { GET: anywhere('campaigns.send') }, page: true },
  '/messages/subscribers': { methods: { GET: NEWSLETTER }, page: true },
  '/messages/[id]': { methods: { GET: INBOX }, page: true },
  // docs/slices/P1-09.md, part 2: the inbox, a message of it, and the routes a visitor chooses among. The first two lead
  // on to the addresses above behind the guard they had; the posts of a message keep theirs.
  '/admin/inbox': { methods: { GET: INBOX }, page: true },
  '/admin/inbox/[id]': { methods: { GET: INBOX, POST: INBOX }, page: true },
  '/admin/inbox/routes': { methods: { GET: INBOX_KEEPERS, POST: INBOX_KEEPERS }, page: true },
  // docs/slices/P1-23.md, sections 4 and 5: Access, with the table of what each role may do.
  '/settings/access': { methods: { GET: ROLES_ORGANISATION }, page: true },
  '/settings/access/roles': { methods: { GET: ROLES_ORGANISATION }, page: true },
  // docs/slices/P1-02.md, part 2 (rulings 13, 15 and 25): the acts on roles (grant, end, revoke), which ask for a recent
  // sign-in with a second factor; a read of the two leads on to Access and to `/season/roles` behind the guard it had.
  // Then the second-factor page, and the step-up.
  '/admin/roles': {
    methods: { GET: ROLES_ORGANISATION, POST: { ...ROLES_ORGANISATION, recent: true } },
    page: true,
  },
  '/admin/seasons/[season]/roles': {
    methods: { GET: ROLES_OF_SEASON, POST: { ...ROLES_OF_SEASON, recent: true } },
    page: true,
  },
  // docs/slices/P2-11.md: the role editor, whose posts ask a recent sign-in, and a holder's delegations,
  // which belong to no one permission: the page acts only for a recent sign-in itself.
  '/admin/roles/definitions': {
    methods: { GET: ROLES_DEFINE, POST: { ...ROLES_DEFINE, recent: true } },
    page: true,
  },
  '/admin/roles/definitions/[role]': {
    methods: { GET: ROLES_DEFINE, POST: { ...ROLES_DEFINE, recent: true } },
    page: true,
  },
  '/admin/delegations': { methods: { GET: STAFF, POST: STAFF }, page: true },
  // docs/slices/P1-23.md, sections 4 and 7: everybody over the years, and what the ticked rows of the list can have done,
  // each a post behind its own guard: an invitation to a season, a message, the sheet of the export and its file.
  '/everyone': { methods: { GET: PEOPLE_DIRECTORY }, page: true },
  '/everyone/invite': { methods: { POST: MESSAGES_ORGANISATION } },
  '/everyone/write': { methods: { POST: MESSAGES_ORGANISATION } },
  '/everyone/export': { methods: { POST: PEOPLE_EXPORT } },
  '/everyone/export/file': { methods: { POST: { ...PEOPLE_EXPORT, recent: true } } },
  // docs/slices/P2-01.md ("Routes and guards"): a person's page, a merge, a suspension, and the list of known churches.
  // Each names no season, so each asks its permission for the organisation. The address the list had leads on to it, and
  // takes its search and its filters.
  '/admin/people': {
    methods: { GET: PEOPLE_DIRECTORY, POST: PEOPLE_DIRECTORY },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: anybody is opened at their short address; the one before leads on to it.
  '/everyone/[person]': { methods: { GET: PEOPLE_DIRECTORY }, page: true },
  '/admin/people/[person]': { methods: { GET: PEOPLE_DIRECTORY }, page: true },
  '/admin/people/[person]/merge': {
    methods: {
      POST: { kind: 'permission', permission: 'applications.decide', target: organisation },
    },
  },
  '/admin/people/[person]/suspension': {
    methods: {
      POST: { kind: 'permission', permission: 'system.manage', target: organisation, recent: true },
    },
  },
  '/admin/churches': {
    methods: { GET: SEASONS_ORGANISATION, POST: SEASONS_ORGANISATION },
    page: true,
  },
  '/account/second-factor': { methods: { GET: SESSION }, page: true },
  // docs/slices/P1-14.md, part 2c (decisions 25 and 26, ruling 21): a person's own choice of notices, and
  // the editor of the email templates at the organisation's level and at a season's.
  '/settings/notifications': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/admin/email-templates': { methods: { GET: SEASONS_ORGANISATION }, page: true },
  '/admin/email-templates/[key]': {
    methods: { GET: SEASONS_ORGANISATION, POST: SEASONS_ORGANISATION },
    page: true,
  },
  '/admin/seasons/[season]/email-templates': { methods: { GET: SEASONS_OF_SEASON }, page: true },
  '/admin/seasons/[season]/email-templates/[key]': {
    methods: { GET: SEASONS_OF_SEASON, POST: SEASONS_OF_SEASON },
    page: true,
  },
  // docs/slices/P2-02.md (the route table): the portal's own pages, behind the session; what installs it,
  // public; the requests about one's data, in the control panel under `exports.people` for the organisation.
  // The post is a tick of one's own task on Today (docs/slices/P1-22.md, 3.11), as on /portal/tasks.
  '/home': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P1-22.md, section 4: "More" leads on to the account; My trip, and one season of the person's in it.
  '/more': { methods: { GET: SESSION }, page: true },
  '/trip': { methods: { GET: SESSION }, page: true },
  '/trip/[season]': { methods: { GET: SESSION }, page: true },
  '/account/sessions': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/account/data': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P2-12.md ("Routes and guards"): a person's own notifications, their settings and one
  // notification opened; the database gives a person their own rows alone.
  '/notifications': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/notifications/settings': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/notifications/[notification]': { methods: { GET: SESSION }, page: true },
  '/offline': { methods: { GET: PUBLIC } },
  '/manifest.webmanifest': { methods: { GET: PUBLIC } },
  '/sw.js': { methods: { GET: PUBLIC } },
  '/icons/[icon]': { methods: { GET: PUBLIC } },
  // docs/slices/P1-22.md, repair 5: the list's post marks a request done as the request's own page does, and asks
  // the same recent sign-in.
  '/admin/requests': {
    methods: { GET: REQUESTS, POST: { ...REQUESTS, recent: true } },
    page: true,
  },
  // docs/slices/P4-02.md ("Routes and guards"): one request and the file of its export; a person's erasure,
  // whose post asks a recent sign-in; the periods of retention; a person's own export. The post of a request
  // (which makes the person's export) and the export's file ask a recent sign-in too (04 §7 item 6;
  // docs/hardening.md, "Hardening review H1", P4-02.7). The person's own file is theirs under the session
  // alone (the lead's ruling on P4-02.7): a `recent` on a session guard was read by nothing, since `guard`
  // reads it in its permission branch only, and it named a rule the route did not hold.
  '/admin/requests/[request]': {
    methods: { GET: REQUESTS, POST: { ...REQUESTS, recent: true } },
    page: true,
  },
  '/admin/requests/[request]/export': { methods: { GET: { ...REQUESTS, recent: true } } },
  '/admin/people/[person]/erase': {
    methods: { GET: DATA_DELETION, POST: { ...DATA_DELETION, recent: true } },
    page: true,
  },
  '/admin/lifecycle': { methods: { GET: DATA_DELETION, POST: DATA_DELETION }, page: true },
  // docs/slices/P4-06.md ("Routes and guards"): one season's deletion, whose post asks a recent sign-in, and
  // the file of its export, which does too.
  '/admin/lifecycle/seasons/[season]': {
    methods: { GET: DATA_DELETION, POST: { ...DATA_DELETION, recent: true } },
    page: true,
  },
  '/admin/lifecycle/seasons/[season]/export': {
    methods: { GET: { ...DATA_DELETION, recent: true } },
  },
  '/account/data/[export]': { methods: { GET: SESSION } },
  // docs/slices/P2-03.md ("Routes and guards"): the catalogue of locations, held by whoever manages teams
  // anywhere (choice 2); a season's teams, read under `teams.read` and changed under `teams.manage`; the
  // board; a member's own team page, behind the session, which finds the person's rows by the session alone.
  '/admin/locations': {
    methods: { GET: anywhere('teams.manage'), POST: anywhere('teams.manage') },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: the teams of the season in hand and one of them, whose addresses name no season.
  // Whoever reads one team alone is led on from there to their own (components/teams/office.ts). The addresses before
  // lead on behind their own guard and keep the posts; a move of one person or many, and its Undo, is a post alone.
  '/teams': { methods: { GET: anywhere('teams.read') }, page: true },
  '/teams/[team]': { methods: { GET: anywhere('teams.read') }, page: true },
  '/admin/seasons/[season]/teams/move': { methods: { POST: TEAMS_MANAGE_OF_SEASON } },
  '/admin/seasons/[season]/teams': {
    methods: { GET: TEAMS_OF_SEASON, POST: TEAMS_MANAGE_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/teams/board': {
    methods: { GET: TEAMS_MANAGE_OF_SEASON, POST: TEAMS_MANAGE_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/teams/[team]': {
    methods: { GET: TEAMS_OF_SEASON, POST: TEAMS_MANAGE_OF_SEASON },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: the page of the person's own team at its short address. Its post opens the health
  // of the team for its leader, answered with the page itself, so that no address opens it.
  '/team': { methods: { GET: SESSION, POST: TEAM_HEALTH }, page: true },
  // docs/slices/P1-22.md, 3.13: a leader's note of the day, which the database takes from the leader of the team alone.
  '/team/day': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P1-23.md, section 4: the tasks of the person's team, one of them and its page of changes. The addresses
  // before, below, lead on behind their own guard and keep the posts and the file.
  '/team/tasks': { methods: { GET: SESSION }, page: true },
  '/team/tasks/[task]': { methods: { GET: SESSION }, page: true },
  '/team/tasks/[task]/edit': { methods: { GET: anywhere('tasks.manage') }, page: true },
  // docs/slices/P1-24.md, section 3: the post is the press that opens the person's own team, which the database decides.
  '/portal/team': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P3-05.md ("Routes and guards"): a person's tasks and their teams' tasks, behind the session,
  // which the database gives by the person's own context; a leader's new task and page of changes, and the
  // upload of a file, under `tasks.manage` in any place (choice 2); a season's tasks in the panel under
  // `tasks.manage` for the season.
  '/portal/tasks': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P3-06.md ("Routes and guards"): a person's writes from their devices and what a device keeps,
  // and their own tasks kept for writing, behind the session; a team's expense kept for writing under
  // `expenses.enter` for the team the address names.
  '/portal/sync': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/portal/tasks/offline': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/portal/money/[team]/offline': {
    methods: {
      GET: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
      POST: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
    page: true,
  },
  '/portal/team/tasks': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/portal/team/tasks/new': {
    methods: { GET: anywhere('tasks.manage'), POST: anywhere('tasks.manage') },
    page: true,
  },
  '/portal/team/tasks/[task]': { methods: { GET: SESSION, POST: SESSION }, page: true },
  '/portal/team/tasks/[task]/edit': {
    methods: { GET: anywhere('tasks.manage'), POST: anywhere('tasks.manage') },
    page: true,
  },
  '/portal/team/tasks/[task]/attachment': {
    methods: { GET: SESSION, POST: anywhere('tasks.manage') },
  },
  // docs/slices/P1-23.md, section 4: a season's tasks and one of them at their short addresses, which name no season.
  // Whoever gives the tasks of a team alone is led on from there to that team's (components/tasks/office.ts). The
  // addresses before lead on behind their own guard, and keep the posts and the file.
  '/calendar/tasks': { methods: { GET: anywhere('tasks.manage') }, page: true },
  '/calendar/tasks/[task]': { methods: { GET: anywhere('tasks.manage') }, page: true },
  '/admin/seasons/[season]/tasks': {
    methods: { GET: TASKS_OF_SEASON, POST: TASKS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/tasks/[task]': {
    methods: { GET: TASKS_OF_SEASON, POST: TASKS_OF_SEASON },
    page: true,
  },
  '/admin/seasons/[season]/tasks/[task]/attachment': {
    methods: { GET: TASKS_OF_SEASON, POST: TASKS_OF_SEASON },
  },
  // docs/slices/P2-14.md ("Routes and guards"): the Chat tab under `chat.use` in any place, its address
  // naming no season; the panel's page of the chat under `chat.reset_access` for the organisation; and the
  // hook where the chat service redeems a ticket, which checks the service's credential itself.
  '/chat': { methods: { GET: anywhere('chat.use') }, page: true },
  '/admin/chat': {
    methods: {
      GET: { kind: 'permission', permission: 'chat.reset_access', target: organisation },
      POST: { kind: 'permission', permission: 'chat.reset_access', target: organisation },
    },
    page: true,
  },
  '/hooks/chat/ticket': { methods: { POST: WEBHOOK } },
  // docs/slices/P2-08.md ("Routes and guards"): the campaigns, one campaign and its preview, each under
  // `campaigns.send` held anywhere, the database giving the rows by the reader's reach; a season's
  // announcements; the newsletter's subscribers; and the page of an unsubscribe link, whose post a mail program
  // sends without `Origin` (RFC 8058): the guard of a webhook, the link's token being its key. The pages of the first
  // four are read under `/messages`, to which their old addresses lead behind the guard they had.
  '/admin/campaigns': {
    methods: { GET: anywhere('campaigns.send'), POST: anywhere('campaigns.send') },
    page: true,
  },
  '/admin/campaigns/[campaign]': {
    methods: { GET: anywhere('campaigns.send'), POST: anywhere('campaigns.send') },
    page: true,
  },
  '/admin/campaigns/[campaign]/preview': {
    methods: { GET: anywhere('campaigns.send') },
    page: true,
  },
  '/admin/seasons/[season]/announcements': {
    methods: { GET: ANNOUNCEMENTS_OF_SEASON, POST: ANNOUNCEMENTS_OF_SEASON },
    page: true,
  },
  '/admin/newsletter': { methods: { GET: NEWSLETTER, POST: NEWSLETTER }, page: true },
  '/unsubscribe': { methods: { GET: PUBLIC, POST: WEBHOOK } },
  // docs/slices/P1-S3.md: the page of a newsletter confirmation link, whose token is its only key; its post
  // comes from its own button, so it passes the origin check.
  '/newsletter/confirm': { methods: { GET: PUBLIC, POST: PUBLIC } },
  // docs/slices/P2-07.md ("Routes and guards"): the events in the panel, each asking `events.manage` in any
  // place while the database gives the rows by the reader's reach (choice 4); the person's calendar and feed
  // link, behind the session; a person's feed, whose token is its only key; the public events as a file.
  // docs/slices/P1-23.md, section 4: Calendar, at one address for everybody. A session opens it; the page draws the season's
  // calendar for whoever passes the guard of `/admin/events`, asked in the page, and their own for the others. The
  // addresses under `/admin/events` lead on and take the posts.
  '/admin/events': {
    methods: { GET: anywhere('events.manage'), POST: anywhere('events.manage') },
    page: true,
  },
  '/admin/events/new': {
    methods: { GET: anywhere('events.manage'), POST: anywhere('events.manage') },
    page: true,
  },
  '/admin/events/[event]': {
    methods: { GET: anywhere('events.manage'), POST: anywhere('events.manage') },
    page: true,
  },
  '/calendar': { methods: { GET: SESSION }, page: true },
  '/calendar/feed': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P1-22.md, question 7: the programme of a day of a leader's own team. The role is held in the team once it is
  // open; the database finds again that the team is out for its members, and gives no other (0101_day_programme.sql).
  '/calendar/programme': { methods: { GET: PROGRAMME, POST: PROGRAMME }, page: true },
  '/feeds/[token].ics': { methods: { GET: PUBLIC } },
  '/events.ics': { methods: { GET: PUBLIC } },
  // docs/slices/P2-04.md ("Routes and guards"): the travel and the contributions of a season, each asking its
  // permission in any place, the database giving the rows by the reader's own reach (choice 6); the T-shirt
  // order, a tab of the season under `teams.read`, and its file; a person's own trips and travel form, behind
  // the session, which find the person's rows by the session alone.
  //
  // docs/slices/P1-22.md, section 6, item 4: who fetches a person who arrives is read and set under the permission the
  // travel of a season stands under. docs/slices/P1-23.md, section 4: the address it had leads on.
  '/people/arrivals': {
    methods: { GET: anywhere('applications.read'), POST: anywhere('applications.read') },
    page: true,
  },
  '/admin/travel': { methods: { GET: anywhere('applications.read') }, page: true },
  // docs/slices/P1-23.md, section 4: the contributions are a view of Money. The address they had leads on behind the same
  // guard, and takes what is posted: marked paid, taken back, set, reminded.
  '/money/contributions': {
    methods: { GET: anywhere('applications.read_contribution') },
    page: true,
  },
  '/admin/contributions': {
    methods: {
      GET: anywhere('applications.read_contribution'),
      POST: anywhere('contributions.set'),
    },
    page: true,
  },
  '/admin/seasons/[season]/tshirts': { methods: { GET: TEAMS_OF_SEASON }, page: true },
  '/admin/seasons/[season]/tshirts/file': { methods: { GET: TEAMS_OF_SEASON } },
  '/travel': { methods: { GET: SESSION }, page: true },
  '/travel/[season]': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P2-06.md ("Routes and guards"): rules and checklists and the rules with their acknowledgement,
  // under `checklists.use` in any place; a season's checklists under it for the season the address names; the
  // staff view of a season under `applications.read` for that season. Read by whoever goes with a season, `/calendar`,
  // `/travel` and these three lead on to their part of My trip (docs/slices/P1-22.md, 3.12); the posts stay here.
  '/checklists': { methods: { GET: anywhere('checklists.use') }, page: true },
  '/checklists/rules': {
    methods: { GET: anywhere('checklists.use'), POST: anywhere('checklists.use') },
    page: true,
  },
  '/checklists/[season]': {
    methods: {
      GET: { kind: 'permission', permission: 'checklists.use', target: seasonTarget('season') },
      POST: { kind: 'permission', permission: 'checklists.use', target: seasonTarget('season') },
    },
    page: true,
  },
  '/admin/seasons/[season]/checklists': {
    methods: {
      GET: { kind: 'permission', permission: 'applications.read', target: seasonTarget('season') },
    },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: Materials, at one address for everybody who reads them, by the guard the readers'
  // page has. The page draws the office's screen for whoever passes the guard of `/admin/resources`, asked in the page.
  '/materials': { methods: { GET: anywhere('portal.read') }, page: true },
  '/materials/[resource]': { methods: { GET: anywhere('portal.read') }, page: true },
  // docs/slices/P2-05.md ("Routes and guards"): the resources of the portal. An address names a resource and
  // no season, so each asks `portal.read` in any place; the database gives what the reader's contexts open.
  '/portal/resources': { methods: { GET: anywhere('portal.read') }, page: true },
  '/portal/resources/offline': { methods: { GET: anywhere('portal.read') }, page: true },
  '/portal/resources/[resource]': { methods: { GET: anywhere('portal.read') }, page: true },
  '/portal/resources/[resource]/offline': { methods: { GET: anywhere('portal.read') }, page: true },
  '/portal/resources/[resource]/files/[locale]': { methods: { GET: anywhere('portal.read') } },
  '/portal/resources/[resource]/audio': { methods: { GET: anywhere('portal.read') } },
  // docs/slices/P2-13.md ("Routes and guards"): the statistics of applications and the season comparison under
  // `statistics.people` in any place, the database counting what the reader reaches; the visits and the donate
  // presses, the audit explorer and the system panels for the organisation.
  // docs/slices/P1-23.md, section 4: the figures of the season in the frame, with the seasons beside each other. The two
  // addresses they had lead on; the post of the weekly email keeps the first.
  '/people/figures': { methods: { GET: anywhere('statistics.people') }, page: true },
  '/admin/statistics': {
    methods: { GET: anywhere('statistics.people'), POST: anywhere('statistics.people') },
    page: true,
  },
  '/admin/statistics/seasons': { methods: { GET: anywhere('statistics.people') }, page: true },
  '/admin/statistics/visits': { methods: { GET: VISITS }, page: true },
  '/admin/audit': {
    methods: { GET: { kind: 'permission', permission: 'audit.read', target: organisation } },
    page: true,
  },
  '/admin/audit/access': {
    methods: { GET: { kind: 'permission', permission: 'audit.read', target: organisation } },
    page: true,
  },
  '/admin/system': {
    methods: {
      GET: { kind: 'permission', permission: 'system.manage', target: organisation },
      POST: { kind: 'permission', permission: 'system.manage', target: organisation },
    },
    page: true,
  },
  // docs/slices/P2-09.md ("Routes and guards"): testimonials in the panel under `testimonials.moderate` in any
  // place, the database giving the rows of the reader's reach; the gallery under `content.manage` for the
  // organisation; a participant's own testimonials under `testimonials.submit`, in any place for the list and
  // for the season the address names for its page and portrait.
  '/admin/testimonials': { methods: { GET: anywhere('testimonials.moderate') }, page: true },
  '/admin/testimonials/new': {
    methods: { GET: anywhere('testimonials.moderate'), POST: anywhere('testimonials.moderate') },
    page: true,
  },
  '/admin/testimonials/[testimonial]': {
    methods: { GET: anywhere('testimonials.moderate'), POST: anywhere('testimonials.moderate') },
    page: true,
  },
  '/admin/testimonials/[testimonial]/photo': {
    methods: { GET: anywhere('testimonials.moderate'), POST: anywhere('testimonials.moderate') },
  },
  '/admin/gallery': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/gallery/upload': { methods: { POST: CONTENT } },
  '/admin/gallery/[item]': { methods: { GET: CONTENT, POST: CONTENT }, page: true },
  '/admin/gallery/[item]/image': { methods: { GET: CONTENT } },
  '/portal/testimonials': { methods: { GET: anywhere('testimonials.submit') }, page: true },
  '/portal/testimonials/[season]': {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'testimonials.submit',
        target: seasonTarget('season'),
      },
      POST: {
        kind: 'permission',
        permission: 'testimonials.submit',
        target: seasonTarget('season'),
      },
    },
    page: true,
  },
  '/portal/testimonials/[season]/photo': {
    methods: {
      GET: {
        kind: 'permission',
        permission: 'testimonials.submit',
        target: seasonTarget('season'),
      },
      POST: {
        kind: 'permission',
        permission: 'testimonials.submit',
        target: seasonTarget('season'),
      },
    },
  },
  // docs/slices/P4-01.md ("Routes and guards"): the past seasons of the portal under `portal.read`, in any
  // place for the list and for the season the address names for one season's page; a season's thank-you tab
  // under `seasons.manage` for that season.
  '/portal/seasons': { methods: { GET: anywhere('portal.read') }, page: true },
  '/portal/seasons/[season]': {
    methods: {
      GET: { kind: 'permission', permission: 'portal.read', target: seasonTarget('season') },
    },
    page: true,
  },
  '/admin/seasons/[season]/thanks': {
    methods: { GET: SEASONS_OF_SEASON, POST: SEASONS_OF_SEASON },
    page: true,
  },
  // docs/slices/P3-07.md ("Routes and guards"): the posts of the surveys, of one survey and of its questions, and the
  // file, each under `surveys.manage` held anywhere, the database giving the rows by the reader's reach (the file with a
  // recent sign-in, as an export of personal data). At a `GET` these six lead on to the two pages under
  // `/messages/surveys` (docs/slices/P1-23.md, section 4), after the same guard. A person's surveys stand under the
  // session, the database giving their own rows alone.
  '/admin/surveys': {
    methods: { GET: anywhere('surveys.manage'), POST: anywhere('surveys.manage') },
    page: true,
  },
  '/admin/surveys/[survey]': {
    methods: { GET: anywhere('surveys.manage'), POST: anywhere('surveys.manage') },
    page: true,
  },
  '/admin/surveys/[survey]/questions': {
    methods: { GET: anywhere('surveys.manage'), POST: anywhere('surveys.manage') },
    page: true,
  },
  '/admin/surveys/[survey]/results': { methods: { GET: anywhere('surveys.manage') }, page: true },
  '/admin/surveys/[survey]/responses': {
    methods: { GET: anywhere('surveys.manage') },
    page: true,
  },
  '/admin/surveys/[survey]/responses/[assignment]': {
    methods: { GET: anywhere('surveys.manage') },
    page: true,
  },
  '/admin/surveys/[survey]/export': {
    methods: { GET: { ...anywhere('surveys.manage'), recent: true } },
  },
  '/surveys': { methods: { GET: SESSION }, page: true },
  '/surveys/[survey]': { methods: { GET: SESSION, POST: SESSION }, page: true },
  // docs/slices/P3-01.md ("Routes and guards"): the money of a season in the panel, each page asking its
  // permission in any place while the database gives the rows by the reader's reach; a leader's teams in the
  // portal, and one team's money, new expense and expense under the permission for the team the address names.
  '/money': { methods: { GET: anywhere('money.view') }, page: true },
  '/money/teams/[team]': { methods: { GET: anywhere('money.view') }, page: true },
  // The addresses the overview had before (docs/slices/P1-23.md, section 4): each leads on behind the guard it had, and
  // takes its posts as before.
  '/admin/money': { methods: { GET: anywhere('money.view') }, page: true },
  '/admin/money/budget': {
    methods: { GET: anywhere('budgets.set'), POST: anywhere('budgets.set') },
    page: true,
  },
  '/admin/money/advances': {
    methods: { GET: anywhere('money.view'), POST: anywhere('advances.record') },
    page: true,
  },
  // docs/slices/P1-23.md, section 4: the expenses, a new one and one opened beside the list. Their forms are posted at
  // the addresses they had, which lead on with a `GET`.
  '/money/expenses': { methods: { GET: anywhere('money.view') }, page: true },
  '/money/expenses/new': { methods: { GET: anywhere('expenses.enter') }, page: true },
  '/money/expenses/[expense]': { methods: { GET: anywhere('money.view') }, page: true },
  '/admin/money/expenses': { methods: { GET: anywhere('money.view') }, page: true },
  '/admin/money/expenses/new': {
    methods: { GET: anywhere('expenses.enter'), POST: anywhere('expenses.enter') },
    page: true,
  },
  '/admin/money/expenses/[expense]': {
    methods: { GET: anywhere('money.view'), POST: anywhere('expenses.enter') },
    page: true,
  },
  '/admin/money/categories': {
    methods: { GET: anywhere('budgets.set'), POST: anywhere('budgets.set') },
    page: true,
  },
  // docs/slices/P3-03.md: the daily rates, read under `money.view`; entered and corrected under
  // `expenses.review` without a condition, as the database asks too (`fx_rate_writer`).
  '/admin/money/rates': {
    methods: { GET: anywhere('money.view'), POST: anywhere('expenses.review') },
    page: true,
  },
  // docs/slices/P1-23.md, section 5: the two stand beside Money, and the addresses above lead on to them.
  '/money/kinds': { methods: { GET: anywhere('budgets.set') }, page: true },
  '/money/rates': { methods: { GET: anywhere('money.view') }, page: true },
  // docs/slices/P3-04.md ("Routes and guards"): the review queue under `expenses.review`, also held under
  // `entered_by_treasurer`, whose rows the database gives by that reach; the reconciliations and the summary
  // under `money.view`, a review or a close acting under its own permission inside; the season's close under
  // `reconciliation.close`; the export's form under `exports.money`, its file with a recent sign-in; a team's
  // reconciliation in the portal under `money.view` for the team the address names.
  '/admin/money/review': {
    methods: { GET: { ...anywhere('expenses.review'), holds: ['entered_by_treasurer'] } },
    page: true,
  },
  '/admin/money/review/[expense]': {
    methods: {
      GET: { ...anywhere('expenses.review'), holds: ['entered_by_treasurer'] },
      POST: { ...anywhere('expenses.review'), holds: ['entered_by_treasurer'] },
    },
    page: true,
  },
  '/admin/money/reconciliation': {
    methods: { GET: anywhere('money.view'), POST: anywhere('reconciliation.close') },
    page: true,
  },
  '/admin/money/reconciliation/[team]': {
    methods: { GET: anywhere('money.view'), POST: anywhere('money.view') },
    page: true,
  },
  '/admin/money/summary': { methods: { GET: anywhere('money.view') }, page: true },
  '/admin/money/export': { methods: { GET: anywhere('exports.money') }, page: true },
  '/admin/money/export/file': {
    methods: { GET: { ...anywhere('exports.money'), recent: true } },
  },
  // docs/slices/P4-09.md: the packs of receipt photographs; asking one and its ZIP ask a recent sign-in.
  '/admin/money/export/packs': {
    methods: {
      GET: anywhere('exports.money'),
      POST: { ...anywhere('exports.money'), recent: true },
    },
    page: true,
  },
  '/admin/money/export/packs/[pack]': {
    methods: { GET: { ...anywhere('exports.money'), recent: true } },
  },
  '/portal/money/[team]/reconciliation': {
    methods: {
      GET: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
      POST: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
    },
    page: true,
  },
  '/portal/money': { methods: { GET: anywhere('money.view') }, page: true },
  '/portal/money/[team]': {
    methods: {
      GET: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
      POST: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
    },
    page: true,
  },
  '/portal/money/[team]/new': {
    methods: {
      GET: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
      POST: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
    page: true,
  },
  '/portal/money/[team]/[expense]': {
    methods: {
      GET: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
      POST: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
    page: true,
  },
  // docs/slices/P3-02.md ("Routes and guards"): a capture of a receipt, a photograph added to an expense and
  // one photograph served, in the panel under the permission in any place, in the portal under the
  // permission for the team the address names.
  '/admin/money/receipts': { methods: { POST: anywhere('expenses.enter') } },
  '/admin/money/receipts/[receipt]': { methods: { GET: anywhere('money.view') } },
  '/admin/money/expenses/[expense]/receipts': { methods: { POST: anywhere('expenses.enter') } },
  // Whether the reading of the person's own capture is still awaited.
  '/admin/money/captures/[capture]': { methods: { GET: anywhere('expenses.enter') } },
  '/portal/money/[team]/captures/[capture]': {
    methods: {
      GET: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
  },
  '/portal/money/[team]/receipts': {
    methods: {
      POST: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
  },
  '/portal/money/[team]/receipts/[receipt]': {
    methods: {
      GET: { kind: 'permission', permission: 'money.view', target: teamTarget('team') },
    },
  },
  '/portal/money/[team]/[expense]/receipts': {
    methods: {
      POST: { kind: 'permission', permission: 'expenses.enter', target: teamTarget('team') },
    },
  },
  [STEP_UP_PATH]: { methods: { GET: PUBLIC, POST: PUBLIC } },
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
