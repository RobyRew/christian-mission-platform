import { describe, expect, test } from 'vitest';

import { CONDITIONS, isPermissionKey } from '@platform/core/access/catalogue';
import { ORGANISATION } from '@platform/core/access/scopes';
import { IDENTITY_PATHS } from '@platform/core/identity';
import { isMethod, patternOf } from '@platform/core/routes';

import { guard, type Loaders, refusal } from '../src/guard.ts';
import {
  type Guard,
  organisation,
  PUBLIC,
  ROUTE_FILES,
  type RouteEntry,
  routeOf,
  ROUTES,
  seasonTarget,
  SESSION,
  STAFF,
  WEBHOOK,
} from '../src/routes.ts';
import { FIXTURE } from './support/fixture.ts';

const KINDS = ['public', 'webhook', 'session', 'applicant', 'staff', 'permission'];

describe('the route files of app and the manifest', () => {
  test('are found under src/pages, each named from the service source', () => {
    expect(ROUTE_FILES.length).toBeGreaterThan(0);
    expect(ROUTE_FILES).toContain('./pages/healthz.ts');
    expect(ROUTE_FILES.every((file) => /^\.\/pages\/.+\.(astro|ts)$/.test(file))).toBe(true);
  });

  test('give no two files the same pattern', () => {
    const patterns = ROUTE_FILES.map(patternOf);
    expect(new Set(patterns).size).toBe(patterns.length);
  });

  test('leave no route file without an entry under the pattern of the file', () => {
    const without = ROUTE_FILES.filter((file) => !Object.hasOwn(ROUTES, patternOf(file)));
    expect(without).toEqual([]);
  });

  test('leave no entry without a route file', () => {
    const patterns = new Set(ROUTE_FILES.map(patternOf));
    const without = Object.keys(ROUTES).filter((pattern) => !patterns.has(pattern));
    expect(without).toEqual([]);
  });
});

/** What is wrong with the entries of a manifest, each as a sentence; nothing when all is in form. */
function problemsOf(routes: Readonly<Record<string, RouteEntry>>): string[] {
  const problems: string[] = [];
  for (const [pattern, entry] of Object.entries(routes)) {
    const named = Object.entries(entry.methods);
    if (named.length === 0) problems.push(`${pattern} names no method`);
    if (!['undefined', 'boolean'].includes(typeof entry.page)) {
      problems.push(`${pattern} marks a page with something that is no boolean`);
    }
    for (const [method, guard] of named) {
      const where = `${pattern} ${method}`;
      if (!isMethod(method)) problems.push(`${where} is no method`);
      if (!KINDS.includes(guard.kind)) problems.push(`${where} has a guard of no kind`);
      // A webhook is exempt from the origin check: it takes what its sender posts and nothing else.
      if (guard.kind === 'webhook' && method !== 'POST') {
        problems.push(`${where} is a webhook on a method other than POST`);
      }
      if (guard.kind !== 'permission') continue;
      if (!isPermissionKey(guard.permission)) problems.push(`${where} names no permission`);
      if (typeof guard.target !== 'function') problems.push(`${where} has no target`);
      for (const condition of guard.holds ?? []) {
        if (!(CONDITIONS as readonly string[]).includes(condition)) {
          problems.push(`${where} holds a condition that is none`);
        }
      }
    }
  }
  return problems;
}

describe('every entry of the manifest', () => {
  test('names its methods, gives each a guard of one of the six kinds, and marks a page with a boolean', () => {
    expect(problemsOf(ROUTES)).toEqual([]);
  });

  // The manifest holds one permission guard, so the checks of a permission guard are run over the
  // fixture of the route matrix too, which has them with conditions.
  test('holds, in each permission guard, a key of the catalogue, a target and only known conditions', () => {
    expect(problemsOf(FIXTURE)).toEqual([]);
    const guards = Object.values(FIXTURE).flatMap((entry) => Object.values(entry.methods));
    expect(guards.filter((guard) => guard.kind === 'permission').length).toBeGreaterThan(0);
    expect(guards.some((guard) => guard.kind === 'permission' && guard.holds !== undefined)).toBe(
      true,
    );
  });

  test('is found at fault for each thing these checks look for', () => {
    // Entries the type checker would refuse, as a route file edited without it could hold them.
    const broken = {
      '/none': { methods: {} },
      '/trace': { methods: { TRACE: PUBLIC } },
      '/kind': { methods: { GET: { kind: 'open' } } },
      '/key': {
        methods: { GET: { kind: 'permission', permission: 'everything', target: organisation } },
      },
      '/target': { methods: { GET: { kind: 'permission', permission: 'audit.read' } } },
      '/holds': {
        methods: {
          GET: {
            kind: 'permission',
            permission: 'audit.read',
            target: organisation,
            holds: ['on_tuesdays'],
          },
        },
      },
      '/page': { methods: { GET: PUBLIC }, page: 'yes' },
      '/hooks/read': { methods: { GET: { kind: 'webhook' }, POST: { kind: 'webhook' } } },
    } as unknown as Readonly<Record<string, RouteEntry>>;

    expect(problemsOf(broken)).toEqual([
      '/none names no method',
      '/trace TRACE is no method',
      '/kind GET has a guard of no kind',
      '/key GET names no permission',
      '/target GET has no target',
      '/holds GET holds a condition that is none',
      '/page marks a page with something that is no boolean',
      '/hooks/read GET is a webhook on a method other than POST',
    ]);
  });
});

describe('the target of a route', () => {
  const SEASON = '5ca1e000-0000-4000-8000-00000000000a';

  test('on the organisation names no scope', () => {
    expect(organisation()).toEqual({});
  });

  test('in a season is the season its parameter names, in lower case', () => {
    const target = seasonTarget('season');
    expect(target({ season: SEASON })).toEqual({ season: SEASON });
    expect(target({ season: SEASON.toUpperCase() })).toEqual({ season: SEASON });
  });

  test('in a season is nothing for a parameter that is no id, that is missing, or that has another name', () => {
    const target = seasonTarget('season');
    for (const value of ['summer-2027', '', ` ${SEASON}`, `${SEASON}/x`, SEASON.slice(1)]) {
      expect(target({ season: value }), value).toBeUndefined();
    }
    expect(target({})).toBeUndefined();
    expect(target({ year: SEASON })).toBeUndefined();
    expect(seasonTarget('year')({ year: SEASON })).toEqual({ season: SEASON });
  });
});

describe('the health route in the manifest', () => {
  test('is answered to GET alone and is public', () => {
    const entry = ROUTES['/healthz'];
    expect(entry).toBeDefined();
    expect(Object.keys(entry?.methods ?? {})).toEqual(['GET']);
    expect(entry?.methods.GET).toEqual({ kind: 'public' });
    expect(entry?.page).not.toBe(true);
  });

  test('uses the shared guards without fields as constants', () => {
    expect(PUBLIC).toEqual({ kind: 'public' });
    expect(SESSION).toEqual({ kind: 'session' });
  });
});

// docs/slices/P0-02c.md, part 2, decision 22 and acceptance 28: the routes of the session.
describe('the routes of the session in the manifest (P0-02c acceptance 28)', () => {
  /** Each route of decision 22: its methods and their guards, and whether it is a page. */
  const EXPECTED = [
    // The door (docs/slices/P1-23.md, section 2): it reads the session or the pass, and asks for neither.
    { path: '/', methods: { GET: 'applicant' }, page: true },
    { path: '/auth/sign-in', methods: { GET: 'public' }, page: false },
    { path: '/auth/callback', methods: { GET: 'public' }, page: false },
    { path: '/auth/sign-out', methods: { POST: 'public' }, page: false },
    { path: '/hooks/idp', methods: { POST: 'webhook' }, page: false },
    // docs/slices/P1-23.md, section 5.1: a person's own settings.
    { path: '/me', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P2-02.md: the account's address also saves the person's language.
    { path: '/account', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P1-18.md, decision 10: the overview of the control panel is opened with a staff role.
    { path: '/admin', methods: { GET: 'staff' }, page: true },
  ] as const;

  /** The routes later slices add beside those of decision 22: P1-12 part 2's guardian link. */
  const LATER = [
    { path: '/guardian/[token]', methods: { GET: 'public', POST: 'public' }, page: false },
    // An invitation to a role by email (0061_role_invitation.sql).
    { path: '/invite/[token]', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P1-22.md, sections 3.9 and 4: the old address of "More", which leads on to Today; the sections of
    // Settings; the language of the person, saved from the menu of their picture.
    { path: '/admin/more', methods: { GET: 'staff' }, page: true },
    { path: '/admin/settings', methods: { GET: 'staff' }, page: true },
    { path: '/settings', methods: { GET: 'staff' }, page: true },
    { path: '/admin/settings/language', methods: { POST: 'staff' }, page: false },
    // The search of the panel (3.2), whose words are posted.
    { path: '/admin/search', methods: { GET: 'staff', POST: 'staff' }, page: true },
    // docs/slices/P1-23.md, section 9: the answers of a field that completes, posted as the words of the search are.
    { path: '/admin/complete/people', methods: { POST: 'permission' }, page: false },
    { path: '/admin/complete/places', methods: { POST: 'permission' }, page: false },
    { path: '/admin/complete/shops', methods: { POST: 'permission' }, page: false },
    { path: '/admin/complete/access', methods: { POST: 'permission' }, page: false },
    { path: '/admin/complete/churches', methods: { POST: 'permission' }, page: false },
    // Section 5, the lists of Settings, and beside Money the kinds of expense and the rates; each posts where it stood.
    { path: '/settings/places', methods: { GET: 'permission' }, page: true },
    { path: '/settings/churches', methods: { GET: 'permission' }, page: true },
    { path: '/settings/contact', methods: { GET: 'permission' }, page: true },
    { path: '/money/kinds', methods: { GET: 'permission' }, page: true },
    { path: '/money/rates', methods: { GET: 'permission' }, page: true },
    // Section 5, "Access": who holds what, what each role may do, and who runs a season; the posts stay where they were.
    { path: '/settings/access', methods: { GET: 'permission' }, page: true },
    { path: '/settings/access/roles', methods: { GET: 'permission' }, page: true },
    // Personal data and one season's part of it, and the history with its file and the names its field completes with;
    // the posts about the data stay where they were.
    { path: '/settings/data', methods: { GET: 'permission' }, page: true },
    { path: '/settings/data/seasons/[season]', methods: { GET: 'permission' }, page: true },
    { path: '/settings/history', methods: { GET: 'permission' }, page: true },
    { path: '/settings/history/people', methods: { POST: 'permission' }, page: false },
    { path: '/settings/history/file', methods: { GET: 'permission' }, page: false },
    { path: '/season/roles', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-01.md, part 2: the season editor and the regions (ruling 24).
    // docs/slices/P1-23.md, sections 4 and 5: the settings of the season in hand, each section at its short address.
    // Who may know the teams is a choice of two rights, so its guard lets the staff in and the page asks for them.
    { path: '/season', methods: { GET: 'permission' }, page: true },
    { path: '/season/website', methods: { GET: 'permission' }, page: true },
    { path: '/season/form', methods: { GET: 'permission' }, page: true },
    { path: '/season/state', methods: { GET: 'permission' }, page: true },
    { path: '/season/thanks', methods: { GET: 'permission' }, page: true },
    { path: '/season/teams', methods: { GET: 'staff', POST: 'staff' }, page: true },
    { path: '/admin/seasons', methods: { GET: 'permission' }, page: true },
    { path: '/admin/seasons/new', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/state',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/seasons/[season]/feature', methods: { POST: 'permission' }, page: false },
    // docs/slices/P2-10.md: the clone of a season.
    {
      path: '/admin/seasons/[season]/clone',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/files/[asset]/[width].[format]',
      methods: { GET: 'permission' },
      page: false,
    },
    // docs/slices/P1-21.md: the photographs of a season's pictures.
    { path: '/admin/seasons/[season]/pictures', methods: { POST: 'permission' }, page: false },
    {
      path: '/admin/seasons/[season]/pictures/photo/[asset]',
      methods: { GET: 'permission' },
      page: false,
    },
    {
      path: '/admin/seasons/[season]/pictures/file/[name]',
      methods: { GET: 'permission' },
      page: false,
    },
    { path: '/admin/regions', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P1-11.md, part 2: the questions of a season (ruling 32).
    {
      path: '/admin/seasons/[season]/questions',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/questions/[version]',
      methods: { GET: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/questions/[version]/preview',
      methods: { GET: 'permission' },
      page: true,
    },
    // docs/slices/P1-04.md, part 2: the page editor (ruling 30).
    { path: '/admin/pages', methods: { GET: 'permission' }, page: true },
    { path: '/admin/pages/[key]', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/admin/pages/[key]/upload', methods: { POST: 'permission' }, page: false },
    { path: '/admin/pages/[key]/preview', methods: { GET: 'permission' }, page: true },
    { path: '/admin/pages/[key]/history', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-23.md, section 4: the place Website, whose posts stay above; the page in the editor's frame, the
    // save while somebody types, and the opening of Home (docs/slices/P1-22.md, 3.8 and question 3).
    { path: '/website', methods: { GET: 'permission' }, page: true },
    { path: '/website/[key]', methods: { GET: 'permission' }, page: true },
    { path: '/website/visits', methods: { GET: 'permission' }, page: true },
    { path: '/admin/pages/[key]/canvas', methods: { GET: 'permission' }, page: false },
    { path: '/admin/pages/[key]/save', methods: { POST: 'permission' }, page: false },
    {
      path: '/admin/pages/[key]/opening',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/pages/files/[asset]/[width].[format]',
      methods: { GET: 'permission' },
      page: false,
    },
    // docs/slices/P1-08.md, part 2: the resources.
    { path: '/admin/resources', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/resources/new',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/resources/[resource]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/resources/[resource]/upload', methods: { POST: 'permission' }, page: false },
    {
      path: '/admin/resources/[resource]/files/[asset]',
      methods: { GET: 'permission' },
      page: false,
    },
    // docs/slices/P1-09.md, part 2: the inbox and the routes a visitor chooses among.
    { path: '/admin/inbox', methods: { GET: 'permission' }, page: true },
    { path: '/admin/inbox/[id]', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/admin/inbox/routes', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P1-23.md, section 4: Messages opens the inbox or "For me", which asks for the inbox's guard itself.
    { path: '/messages', methods: { GET: 'session' }, page: true },
    { path: '/messages/for-me', methods: { GET: 'session' }, page: true },
    { path: '/messages/[id]', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-12.md, part 3: applying, a person's own applications, and the page of a refusal.
    // docs/slices/P1-19.md, rule 7: what an applicant's pass opens (applicant-pass.test.ts), and the picture.
    { path: '/apply', methods: { GET: 'applicant' }, page: true },
    { path: '/apply/[season]', methods: { GET: 'applicant', POST: 'applicant' }, page: true },
    { path: '/apply/[season]/file/[asset]', methods: { GET: 'applicant' }, page: true },
    { path: '/apply/[season]/dates.ics', methods: { GET: 'applicant' }, page: false },
    { path: '/apply/[season]/photo', methods: { GET: 'public' }, page: false },
    { path: '/applications', methods: { GET: 'applicant', POST: 'applicant' }, page: true },
    { path: '/refused', methods: { GET: 'public' }, page: false },
    // docs/slices/P1-02.md, part 2: the roles screen, the second-factor page, the step-up (ruling 25).
    { path: '/admin/roles', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]/roles',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P2-11.md: the role editor and a holder's delegations.
    {
      path: '/admin/roles/definitions',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/roles/definitions/[role]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/delegations', methods: { GET: 'staff', POST: 'staff' }, page: true },
    { path: '/account/second-factor', methods: { GET: 'session' }, page: true },
    { path: '/auth/step-up', methods: { GET: 'public', POST: 'public' }, page: false },
    // docs/slices/P1-13.md, part 2: what staff do with applications.
    {
      path: '/admin/applications',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/applications/status', methods: { POST: 'permission' }, page: false },
    // docs/slices/P1-22.md, section 4: Remind.
    { path: '/admin/applications/remind', methods: { POST: 'permission' }, page: false },
    // docs/slices/P1-S4.md: the saved views of the table.
    {
      path: '/admin/applications/views',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/applications/export',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/applications/export/file', methods: { POST: 'permission' }, page: false },
    { path: '/admin/applications/reasons', methods: { GET: 'permission' }, page: true },
    { path: '/admin/applications/[application]', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-23.md, section 4: the list at its short address.
    { path: '/people', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-23.md, section 4: the record of a person, in a season and outside it, and "Mark paid" on it.
    { path: '/people/[application]', methods: { GET: 'permission' }, page: true },
    { path: '/everyone/[person]', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-23.md, sections 4 and 7: everybody, and the four posts of the ticked rows.
    { path: '/everyone', methods: { GET: 'permission' }, page: true },
    { path: '/everyone/invite', methods: { POST: 'permission' }, page: false },
    { path: '/everyone/write', methods: { POST: 'permission' }, page: false },
    { path: '/everyone/export', methods: { POST: 'permission' }, page: false },
    { path: '/everyone/export/file', methods: { POST: 'permission' }, page: false },
    {
      path: '/admin/applications/[application]/contribution',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/status',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/undo',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/notes',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/consent',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/reason',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/documents',
      methods: { POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/applications/[application]/documents/[document]',
      methods: { GET: 'permission' },
      page: false,
    },
    // docs/slices/P1-14.md, part 2c (decisions 25 and 26, ruling 21): a person's own notices, and the
    // template editor at the organisation's level and at a season's.
    { path: '/settings/notifications', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P1-23.md, section 4: the emails and one of them, at both levels; the addresses of before lead on here
    // and keep the posts.
    { path: '/settings/emails', methods: { GET: 'permission' }, page: true },
    { path: '/settings/emails/[key]', methods: { GET: 'permission' }, page: true },
    { path: '/season/emails', methods: { GET: 'permission' }, page: true },
    { path: '/season/emails/[key]', methods: { GET: 'permission' }, page: true },
    { path: '/admin/email-templates', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/email-templates/[key]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/seasons/[season]/email-templates', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]/email-templates/[key]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/auth/failed', methods: { GET: 'public' }, page: true },
    // docs/slices/P2-01.md ("Routes and guards"): the people directory, a person, a merge, a suspension, and the
    // list of known churches.
    { path: '/admin/people', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/admin/people/[person]', methods: { GET: 'permission' }, page: true },
    { path: '/admin/people/[person]/merge', methods: { POST: 'permission' }, page: false },
    { path: '/admin/people/[person]/suspension', methods: { POST: 'permission' }, page: false },
    { path: '/admin/churches', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P2-02.md (the route table): the portal, its install, the requests about one's data.
    { path: '/home', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/more', methods: { GET: 'session' }, page: true },
    // docs/slices/P1-22.md, section 4: My trip, whose page of a season answers 404 for one that is not theirs.
    { path: '/trip', methods: { GET: 'session' }, page: true },
    { path: '/trip/[season]', methods: { GET: 'session' }, page: true },
    { path: '/account/sessions', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/account/data', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P2-12.md ("Routes and guards"): notifications, their settings, one opened.
    { path: '/notifications', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/notifications/settings', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/notifications/[notification]', methods: { GET: 'session' }, page: true },
    { path: '/offline', methods: { GET: 'public' }, page: false },
    { path: '/manifest.webmanifest', methods: { GET: 'public' }, page: false },
    { path: '/sw.js', methods: { GET: 'public' }, page: false },
    { path: '/icons/[icon]', methods: { GET: 'public' }, page: false },
    { path: '/admin/requests', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P4-02.md ("Routes and guards"): one request, its export's file, a person's erasure, the
    // periods of retention, a person's own export.
    {
      path: '/admin/requests/[request]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/requests/[request]/export', methods: { GET: 'permission' }, page: false },
    {
      path: '/admin/people/[person]/erase',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/lifecycle', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P4-06.md ("Routes and guards"): one season's deletion and the file of its export.
    {
      path: '/admin/lifecycle/seasons/[season]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/lifecycle/seasons/[season]/export',
      methods: { GET: 'permission' },
      page: false,
    },
    { path: '/account/data/[export]', methods: { GET: 'session' }, page: false },
    // docs/slices/P2-03.md ("Routes and guards"): the locations, a season's teams, its board, one team, whose addresses
    // lead on, and a member's own team page.
    { path: '/admin/locations', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]/teams',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/teams/board',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/teams/[team]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P1-23.md, sections 4 and 8: the teams at their short addresses, whose posts stay with the season's, and
    // the post that moves people between them.
    { path: '/teams', methods: { GET: 'permission' }, page: true },
    { path: '/teams/[team]', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]/teams/move',
      methods: { POST: 'permission' },
      page: false,
    },
    // docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.13: the person's own team, whose post opens its health for
    // whoever leads it; the leader's note of a day; the tasks of the team, whose posts stay at the addresses before.
    { path: '/team', methods: { GET: 'session', POST: 'permission' }, page: true },
    { path: '/team/day', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/team/tasks', methods: { GET: 'session' }, page: true },
    { path: '/team/tasks/[task]', methods: { GET: 'session' }, page: true },
    { path: '/team/tasks/[task]/edit', methods: { GET: 'permission' }, page: true },
    { path: '/portal/team', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P3-05.md ("Routes and guards"): "My tasks", a team's tasks, a new task, one task, its page
    // of changes and its file; a season's tasks in the panel, one task and its file.
    { path: '/portal/tasks', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P3-06.md ("Routes and guards"): the writes from a person's devices, their tasks and a
    // team's expense kept for writing.
    { path: '/portal/sync', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/portal/tasks/offline', methods: { GET: 'session', POST: 'session' }, page: true },
    {
      path: '/portal/money/[team]/offline',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/portal/team/tasks', methods: { GET: 'session', POST: 'session' }, page: true },
    {
      path: '/portal/team/tasks/new',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/portal/team/tasks/[task]', methods: { GET: 'session', POST: 'session' }, page: true },
    {
      path: '/portal/team/tasks/[task]/edit',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/portal/team/tasks/[task]/attachment',
      methods: { GET: 'session', POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/seasons/[season]/tasks',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/tasks/[task]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/tasks/[task]/attachment',
      methods: { GET: 'permission', POST: 'permission' },
      page: false,
    },
    // docs/slices/P1-23.md, section 4: the tasks at their short addresses; the posts stay with the season's.
    { path: '/calendar/tasks', methods: { GET: 'permission' }, page: true },
    { path: '/calendar/tasks/[task]', methods: { GET: 'permission' }, page: true },
    // docs/slices/P2-05.md ("Routes and guards"): a song, its recording, the set lists, and the portal's
    // resources.
    {
      path: '/admin/resources/[resource]/song',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/resources/[resource]/audio',
      methods: { GET: 'permission', POST: 'permission' },
      page: false,
    },
    {
      path: '/admin/resources/setlists',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P2-14.md ("Routes and guards"): the Chat tab, the panel's page of the chat, the hook.
    { path: '/chat', methods: { GET: 'permission' }, page: true },
    { path: '/admin/chat', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/hooks/chat/ticket', methods: { POST: 'webhook' }, page: false },
    // docs/slices/P1-23.md, section 4: Materials for whoever reads them and whoever changes them; the readers' addresses of
    // before lead on, and the copies a device keeps, the files and the recording stay under them.
    { path: '/materials', methods: { GET: 'permission' }, page: true },
    { path: '/materials/[resource]', methods: { GET: 'permission' }, page: true },
    { path: '/portal/resources', methods: { GET: 'permission' }, page: true },
    { path: '/portal/resources/offline', methods: { GET: 'permission' }, page: true },
    { path: '/portal/resources/[resource]', methods: { GET: 'permission' }, page: true },
    { path: '/portal/resources/[resource]/offline', methods: { GET: 'permission' }, page: true },
    {
      path: '/portal/resources/[resource]/files/[locale]',
      methods: { GET: 'permission' },
      page: false,
    },
    { path: '/portal/resources/[resource]/audio', methods: { GET: 'permission' }, page: false },
    // docs/slices/P2-13.md ("Routes and guards"): the figures, the two addresses they had (the choice of the weekly
    // email is still posted to the first), the visits, the audit explorer's two lists and the system panels.
    { path: '/people/figures', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/statistics',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/statistics/seasons', methods: { GET: 'permission' }, page: true },
    { path: '/admin/statistics/visits', methods: { GET: 'permission' }, page: true },
    { path: '/admin/audit', methods: { GET: 'permission' }, page: true },
    { path: '/admin/audit/access', methods: { GET: 'permission' }, page: true },
    // docs/slices/P1-23.md, section 4: the server, the chat's side among it; `/admin/system` and `/admin/chat` lead on here.
    { path: '/settings/server', methods: { GET: 'permission' }, page: true },
    { path: '/admin/system', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P3-07.md ("Routes and guards"): the surveys, one survey, its questions, results,
    // respondents, one respondent's answers and the file; a person's surveys in the portal.
    // Under `/messages` they are read (docs/slices/P1-23.md, section 4); the others lead there and take the posts.
    { path: '/messages/surveys', methods: { GET: 'permission' }, page: true },
    { path: '/messages/surveys/[survey]', methods: { GET: 'permission' }, page: true },
    { path: '/admin/surveys', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/surveys/[survey]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/surveys/[survey]/questions',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/surveys/[survey]/results', methods: { GET: 'permission' }, page: true },
    { path: '/admin/surveys/[survey]/responses', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/surveys/[survey]/responses/[assignment]',
      methods: { GET: 'permission' },
      page: true,
    },
    { path: '/admin/surveys/[survey]/export', methods: { GET: 'permission' }, page: false },
    { path: '/surveys', methods: { GET: 'session' }, page: true },
    { path: '/surveys/[survey]', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P2-08.md ("Routes and guards"): the campaigns, one campaign, its preview, a season's
    // announcements, the newsletter, and the page of an unsubscribe link.
    // They are read under `/messages` (docs/slices/P1-23.md, section 4); the others lead there and take the posts.
    { path: '/messages/sent', methods: { GET: 'permission' }, page: true },
    { path: '/messages/sent/[campaign]', methods: { GET: 'permission' }, page: true },
    { path: '/messages/new', methods: { GET: 'permission' }, page: true },
    { path: '/messages/new/[campaign]', methods: { GET: 'permission' }, page: true },
    { path: '/messages/subscribers', methods: { GET: 'permission' }, page: true },
    { path: '/admin/campaigns', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/campaigns/[campaign]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/campaigns/[campaign]/preview',
      methods: { GET: 'permission' },
      page: true,
    },
    {
      path: '/admin/seasons/[season]/announcements',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/newsletter', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/unsubscribe', methods: { GET: 'public', POST: 'webhook' }, page: false },
    // docs/slices/P1-S3.md: the page of a newsletter confirmation link.
    { path: '/newsletter/confirm', methods: { GET: 'public', POST: 'public' }, page: false },
    // docs/slices/P2-07.md ("Routes and guards"): the events, the person's calendar and feed link, a person's
    // feed and the public events as a file.
    { path: '/admin/events', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/admin/events/new', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/events/[event]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/calendar', methods: { GET: 'session' }, page: true },
    // docs/slices/P1-22.md, question 7: the programme of a day of a leader's own team.
    {
      path: '/calendar/programme',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/calendar/feed', methods: { GET: 'session', POST: 'session' }, page: true },
    { path: '/feeds/[token].ics', methods: { GET: 'public' }, page: false },
    { path: '/events.ics', methods: { GET: 'public' }, page: false },
    // docs/slices/P2-04.md ("Routes and guards"): the arrivals and the contributions of a season, the T-shirt
    // order and its file, a person's own trips and travel form.
    { path: '/people/arrivals', methods: { GET: 'permission', POST: 'permission' }, page: true },
    { path: '/admin/travel', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/contributions',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // Since docs/slices/P1-23.md a view of Money, which posts at the address before it.
    { path: '/money/contributions', methods: { GET: 'permission' }, page: true },
    { path: '/admin/seasons/[season]/tshirts', methods: { GET: 'permission' }, page: true },
    { path: '/admin/seasons/[season]/tshirts/file', methods: { GET: 'permission' }, page: false },
    { path: '/travel', methods: { GET: 'session' }, page: true },
    { path: '/travel/[season]', methods: { GET: 'session', POST: 'session' }, page: true },
    // docs/slices/P2-06.md ("Routes and guards"): rules and checklists, the rules, a season's checklists, and
    // the staff view of a season.
    { path: '/checklists', methods: { GET: 'permission' }, page: true },
    { path: '/checklists/rules', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/checklists/[season]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/seasons/[season]/checklists', methods: { GET: 'permission' }, page: true },
    // docs/slices/P2-09.md ("Routes and guards"): testimonials and the gallery in the panel, a participant's
    // own testimonials and portrait in the portal.
    { path: '/admin/testimonials', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/testimonials/new',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/testimonials/[testimonial]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/testimonials/[testimonial]/photo',
      methods: { GET: 'permission', POST: 'permission' },
      page: false,
    },
    // Since docs/slices/P1-23.md, section 4, both are views of the place Website, which post at the addresses before;
    // the list of pictures takes one, which puts several on the site (docs/slices/P1-22.md, repair 32).
    { path: '/website/testimonials', methods: { GET: 'permission' }, page: true },
    { path: '/website/testimonials/[testimonial]', methods: { GET: 'permission' }, page: true },
    { path: '/website/pictures', methods: { GET: 'permission' }, page: true },
    { path: '/website/pictures/[item]', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/gallery',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/gallery/upload', methods: { POST: 'permission' }, page: false },
    {
      path: '/admin/gallery/[item]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/gallery/[item]/image', methods: { GET: 'permission' }, page: false },
    { path: '/portal/testimonials', methods: { GET: 'permission' }, page: true },
    {
      path: '/portal/testimonials/[season]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/portal/testimonials/[season]/photo',
      methods: { GET: 'permission', POST: 'permission' },
      page: false,
    },
    // docs/slices/P4-01.md ("Routes and guards"): the past seasons of the portal and a season's thank-you tab.
    { path: '/portal/seasons', methods: { GET: 'permission' }, page: true },
    { path: '/portal/seasons/[season]', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/seasons/[season]/thanks',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P3-01.md ("Routes and guards"): the money of a season in the panel, a leader's teams and
    // one team's money, new expense and expense in the portal.
    // Since docs/slices/P1-23.md, section 4, Money is read at its short addresses; what is under /admin/money leads on to
    // them and takes the posts.
    { path: '/money', methods: { GET: 'permission' }, page: true },
    { path: '/money/teams/[team]', methods: { GET: 'permission' }, page: true },
    { path: '/money/expenses', methods: { GET: 'permission' }, page: true },
    { path: '/money/expenses/new', methods: { GET: 'permission' }, page: true },
    { path: '/money/expenses/[expense]', methods: { GET: 'permission' }, page: true },
    { path: '/admin/money', methods: { GET: 'permission' }, page: true },
    { path: '/admin/money/budget', methods: { GET: 'permission', POST: 'permission' }, page: true },
    {
      path: '/admin/money/advances',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/money/expenses', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/money/expenses/new',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/money/expenses/[expense]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/money/categories',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P3-03.md: the daily exchange rates.
    { path: '/admin/money/rates', methods: { GET: 'permission', POST: 'permission' }, page: true },
    // docs/slices/P3-04.md ("Routes and guards"): the review queue and one decision, the reconciliations and
    // one team's, the summary, the export's form and file, and a team's reconciliation in the portal.
    { path: '/admin/money/review', methods: { GET: 'permission' }, page: true },
    {
      path: '/admin/money/review/[expense]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/money/reconciliation',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/admin/money/reconciliation/[team]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/money/summary', methods: { GET: 'permission' }, page: true },
    { path: '/admin/money/export', methods: { GET: 'permission' }, page: true },
    { path: '/admin/money/export/file', methods: { GET: 'permission' }, page: false },
    {
      path: '/admin/money/export/packs',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/admin/money/export/packs/[pack]', methods: { GET: 'permission' }, page: false },
    {
      path: '/portal/money/[team]/reconciliation',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    { path: '/portal/money', methods: { GET: 'permission' }, page: true },
    {
      path: '/portal/money/[team]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/portal/money/[team]/new',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    {
      path: '/portal/money/[team]/[expense]',
      methods: { GET: 'permission', POST: 'permission' },
      page: true,
    },
    // docs/slices/P3-02.md ("Routes and guards"): a capture of a receipt, a photograph added to an expense and
    // one photograph served, in the panel and in the portal.
    { path: '/admin/money/receipts', methods: { POST: 'permission' }, page: false },
    { path: '/admin/money/receipts/[receipt]', methods: { GET: 'permission' }, page: false },
    {
      path: '/admin/money/expenses/[expense]/receipts',
      methods: { POST: 'permission' },
      page: false,
    },
    { path: '/portal/money/[team]/receipts', methods: { POST: 'permission' }, page: false },
    {
      path: '/portal/money/[team]/receipts/[receipt]',
      methods: { GET: 'permission' },
      page: false,
    },
    {
      path: '/portal/money/[team]/[expense]/receipts',
      methods: { POST: 'permission' },
      page: false,
    },
    // docs/slices/P3-02.md, "The reading service": whether one's own capture is still being read.
    { path: '/admin/money/captures/[capture]', methods: { GET: 'permission' }, page: false },
    {
      path: '/portal/money/[team]/captures/[capture]',
      methods: { GET: 'permission' },
      page: false,
    },
  ] as const;

  test('28: holds the seven entries of decision 22 beside the health route and the routes of later slices, and nothing else', () => {
    expect(Object.keys(ROUTES).sort()).toEqual(
      ['/healthz', ...[...EXPECTED, ...LATER].map((route) => route.path)].sort(),
    );
  });

  test.each([...EXPECTED, ...LATER])(
    '28: $path answers its methods alone, each with its guard',
    (route) => {
      const entry = routeOf(route.path);
      expect(entry).toBeDefined();
      const methods = entry?.methods ?? {};
      expect(Object.keys(methods).sort()).toEqual(Object.keys(route.methods).sort());
      for (const [method, kind] of Object.entries(route.methods)) {
        expect(methods[method as keyof typeof methods]?.kind, method).toBe(kind);
      }
      expect(entry?.page === true).toBe(route.page);
    },
  );

  test('28: the public routes and the receiver use the shared guards', () => {
    expect(routeOf('/')?.methods.GET).toEqual({ kind: 'applicant', open: true });
    expect(routeOf(IDENTITY_PATHS.signIn)?.methods.GET).toEqual(PUBLIC);
    expect(routeOf(IDENTITY_PATHS.callback)?.methods.GET).toEqual(PUBLIC);
    expect(routeOf(IDENTITY_PATHS.signOut)?.methods.POST).toEqual(PUBLIC);
    expect(routeOf(IDENTITY_PATHS.webhook)?.methods.POST).toEqual(WEBHOOK);
    expect(WEBHOOK).toEqual({ kind: 'webhook' });
    expect(routeOf('/account')?.methods.GET).toEqual(SESSION);
  });

  test('P1-18 decisions 9 and 10: /admin and /admin/more hold the staff guard, which names no permission', () => {
    expect(routeOf('/admin')?.methods.GET).toEqual(STAFF);
    expect(routeOf('/admin/more')?.methods.GET).toEqual(STAFF);
    expect(STAFF).toEqual({ kind: 'staff' });
  });

  test('P1-01 ruling 24: the editor holds seasons.manage, on the organisation or on the season the address names', () => {
    const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
    const onOrganisation = [
      ['/admin/seasons', 'GET'],
      ['/admin/seasons/new', 'GET'],
      ['/admin/seasons/new', 'POST'],
      ['/admin/seasons/[season]/feature', 'POST'],
      // docs/slices/P2-10.md: a clone makes a season, as /admin/seasons/new does.
      ['/admin/seasons/[season]/clone', 'GET'],
      ['/admin/seasons/[season]/clone', 'POST'],
      ['/admin/regions', 'GET'],
      ['/admin/regions', 'POST'],
      // docs/slices/P1-14.md, decision 8 and ruling 21: the organisation's email templates.
      ['/settings/emails', 'GET'],
      ['/settings/emails/[key]', 'GET'],
      ['/admin/email-templates', 'GET'],
      ['/admin/email-templates/[key]', 'GET'],
      ['/admin/email-templates/[key]', 'POST'],
    ] as const;
    const onSeason = [
      ['/admin/seasons/[season]', 'GET'],
      ['/admin/seasons/[season]', 'POST'],
      ['/admin/seasons/[season]/state', 'GET'],
      ['/admin/seasons/[season]/state', 'POST'],
      ['/admin/seasons/[season]/files/[asset]/[width].[format]', 'GET'],
      // docs/slices/P1-21.md, "The staff's part".
      ['/admin/seasons/[season]/pictures', 'POST'],
      ['/admin/seasons/[season]/pictures/photo/[asset]', 'GET'],
      ['/admin/seasons/[season]/pictures/file/[name]', 'GET'],
      // docs/slices/P1-11.md, part 2, decision 2: the questions follow the season's own permission.
      ['/admin/seasons/[season]/questions', 'GET'],
      ['/admin/seasons/[season]/questions', 'POST'],
      ['/admin/seasons/[season]/questions/[version]', 'GET'],
      ['/admin/seasons/[season]/questions/[version]/preview', 'GET'],
      // docs/slices/P1-14.md, decision 8 and ruling 21: a season's email templates.
      ['/admin/seasons/[season]/email-templates', 'GET'],
      ['/admin/seasons/[season]/email-templates/[key]', 'GET'],
      ['/admin/seasons/[season]/email-templates/[key]', 'POST'],
    ] as const;
    for (const [path, method] of [...onOrganisation, ...onSeason]) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, 'seasons.manage']);
      expect(taken.holds ?? []).toEqual([]);
      const aimed = taken.target({ season: SEASON });
      const wanted = onSeason.some(([p, m]) => p === path && m === method)
        ? { season: SEASON }
        : ORGANISATION;
      expect([path, method, aimed]).toEqual([path, method, wanted]);
    }
    const ofSeason = routeOf('/admin/seasons/[season]')?.methods.GET;
    if (ofSeason?.kind !== 'permission') throw new Error('no permission guard');
    expect(ofSeason.target({ season: 'not-an-id' })).toBeUndefined();
  });

  test('P1-04 ruling 30: every route of the page editor holds content.manage on the organisation, under no condition', () => {
    const routes = [
      ['/admin/pages', 'GET'],
      ['/admin/pages/[key]', 'GET'],
      ['/admin/pages/[key]', 'POST'],
      ['/admin/pages/[key]/upload', 'POST'],
      ['/admin/pages/[key]/preview', 'GET'],
      ['/admin/pages/[key]/history', 'GET'],
      ['/admin/pages/[key]/canvas', 'GET'],
      ['/admin/pages/[key]/save', 'POST'],
      // The opening of Home writes a season, and holds the guard of the pages: nothing else of a season is reached by
      // it (docs/slices/P1-22.md, question 3; packages/db/migrations/0107_page_visits.sql).
      ['/admin/pages/[key]/opening', 'GET'],
      ['/admin/pages/[key]/opening', 'POST'],
      ['/admin/pages/files/[asset]/[width].[format]', 'GET'],
      ['/website', 'GET'],
      ['/website/[key]', 'GET'],
    ] as const;
    for (const [path, method] of routes) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, 'content.manage']);
      expect([path, method, taken.holds ?? []]).toEqual([path, method, []]);
      for (const params of [{}, { key: 'home' }, { key: 'not-a-page' }, { season: 'x' }]) {
        expect([path, method, taken.target(params)]).toEqual([path, method, ORGANISATION]);
      }
    }
  });

  test('P1-08 and P1-09: the resources hold content.manage, the inbox inbox.manage under its condition, the routes plainly', () => {
    const cases = [
      ['/admin/resources', 'GET', 'content.manage', []],
      ['/admin/resources', 'POST', 'content.manage', []],
      ['/admin/resources/new', 'GET', 'content.manage', []],
      ['/admin/resources/new', 'POST', 'content.manage', []],
      ['/admin/resources/[resource]', 'GET', 'content.manage', []],
      ['/admin/resources/[resource]', 'POST', 'content.manage', []],
      ['/admin/resources/[resource]/upload', 'POST', 'content.manage', []],
      ['/admin/resources/[resource]/files/[asset]', 'GET', 'content.manage', []],
      // docs/slices/P2-05.md: a song, its recording and the set lists are held as the resources are.
      ['/admin/resources/[resource]/song', 'GET', 'content.manage', []],
      ['/admin/resources/[resource]/song', 'POST', 'content.manage', []],
      ['/admin/resources/[resource]/audio', 'GET', 'content.manage', []],
      ['/admin/resources/[resource]/audio', 'POST', 'content.manage', []],
      ['/admin/resources/setlists', 'GET', 'content.manage', []],
      ['/admin/resources/setlists', 'POST', 'content.manage', []],
      ['/messages/[id]', 'GET', 'inbox.manage', ['addressed_to_actor']],
      ['/admin/inbox', 'GET', 'inbox.manage', ['addressed_to_actor']],
      ['/admin/inbox/[id]', 'GET', 'inbox.manage', ['addressed_to_actor']],
      ['/admin/inbox/[id]', 'POST', 'inbox.manage', ['addressed_to_actor']],
      ['/admin/inbox/routes', 'GET', 'inbox.manage', []],
      ['/admin/inbox/routes', 'POST', 'inbox.manage', []],
    ] as const;
    for (const [path, method, permission, holds] of cases) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, permission]);
      expect([path, method, taken.holds ?? []]).toEqual([path, method, holds]);
      expect([path, method, taken.recent === true]).toEqual([path, method, false]);
      for (const params of [{}, { resource: 'x' }, { id: 'x' }, { season: 'x' }]) {
        expect([path, method, taken.target(params)]).toEqual([path, method, ORGANISATION]);
      }
    }
  });

  test('P1-02 ruling 25: the roles screen holds roles.assign, its posts a recent sign-in, its reads none', () => {
    const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
    const cases = [
      ['/admin/roles', 'GET', ORGANISATION, false],
      ['/admin/roles', 'POST', ORGANISATION, true],
      ['/admin/seasons/[season]/roles', 'GET', { season: SEASON }, false],
      ['/admin/seasons/[season]/roles', 'POST', { season: SEASON }, true],
    ] as const;
    for (const [path, method, wanted, recent] of cases) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, 'roles.assign']);
      expect([path, method, taken.holds ?? []]).toEqual([path, method, []]);
      expect([path, method, taken.target({ season: SEASON })]).toEqual([path, method, wanted]);
      expect([path, method, taken.recent === true]).toEqual([path, method, recent]);
    }
    expect(routeOf('/account/second-factor')?.methods.GET).toEqual(SESSION);
    expect(routeOf('/auth/step-up')?.methods.GET).toEqual(PUBLIC);
  });

  test('P2-01: the directory holds applications.read, a merge applications.decide, a suspension system.manage with a recent sign-in, the churches seasons.manage, each for the organisation', () => {
    const PERSON = '5ca1e000-0000-4000-8000-00000000000b';
    const cases = [
      ['/admin/people', 'GET', 'applications.read', false],
      ['/admin/people', 'POST', 'applications.read', false],
      ['/admin/people/[person]', 'GET', 'applications.read', false],
      ['/everyone/[person]', 'GET', 'applications.read', false],
      ['/everyone', 'GET', 'applications.read', false],
      ['/everyone/invite', 'POST', 'campaigns.send', false],
      ['/everyone/write', 'POST', 'campaigns.send', false],
      ['/everyone/export', 'POST', 'exports.people', false],
      ['/everyone/export/file', 'POST', 'exports.people', true],
      ['/admin/people/[person]/merge', 'POST', 'applications.decide', false],
      ['/admin/people/[person]/suspension', 'POST', 'system.manage', true],
      ['/admin/churches', 'GET', 'seasons.manage', false],
      ['/admin/churches', 'POST', 'seasons.manage', false],
    ] as const;
    for (const [path, method, permission, recent] of cases) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, permission]);
      expect([path, method, taken.holds ?? []]).toEqual([path, method, []]);
      expect([path, method, taken.anywhere === true]).toEqual([path, method, false]);
      expect([path, method, taken.recent === true]).toEqual([path, method, recent]);
      for (const params of [{}, { person: PERSON }, { season: PERSON }]) {
        expect([path, method, taken.target(params)]).toEqual([path, method, ORGANISATION]);
      }
    }
  });

  test('H1 P4-02.7 and P4-06.5: the exports of personal data and the season deletion hold their permission for the organisation, with a recent sign-in', () => {
    const ID = '5ca1e000-0000-4000-8000-00000000000c';
    const cases = [
      // P1-22, repair 5: the list's post marks a request done too.
      ['/admin/requests', 'GET', 'exports.people', false],
      ['/admin/requests', 'POST', 'exports.people', true],
      ['/admin/requests/[request]', 'GET', 'exports.people', false],
      ['/admin/requests/[request]', 'POST', 'exports.people', true],
      ['/admin/requests/[request]/export', 'GET', 'exports.people', true],
      // P1-23, section 4: the page is read under the guard the address before had, and one season's as its own.
      ['/settings/data', 'GET', 'exports.people', false],
      ['/settings/data/seasons/[season]', 'GET', 'seasons.delete_data', false],
      ['/admin/people/[person]/erase', 'POST', 'seasons.delete_data', true],
      ['/admin/lifecycle/seasons/[season]', 'GET', 'seasons.delete_data', false],
      ['/admin/lifecycle/seasons/[season]', 'POST', 'seasons.delete_data', true],
      ['/admin/lifecycle/seasons/[season]/export', 'GET', 'seasons.delete_data', true],
    ] as const;
    for (const [path, method, permission, recent] of cases) {
      const taken = (routeOf(path)?.methods as Record<string, Guard | undefined> | undefined)?.[
        method
      ];
      if (taken?.kind !== 'permission')
        throw new Error(`${path} ${method} holds no permission guard.`);
      expect([path, method, taken.permission]).toEqual([path, method, permission]);
      expect([path, method, taken.holds ?? []]).toEqual([path, method, []]);
      expect([path, method, taken.anywhere === true]).toEqual([path, method, false]);
      expect([path, method, taken.recent === true]).toEqual([path, method, recent]);
      // The organisation, whatever the address names: a season's own staff do not reach these.
      for (const params of [{}, { request: ID }, { person: ID }, { season: ID }]) {
        expect([path, method, taken.target(params)]).toEqual([path, method, ORGANISATION]);
      }
    }
  });

  test('H1 P4-02.7, the ruling: the person’s own export file is downloaded under their session alone', () => {
    // A plain session guard, with nothing more on it: `guard` reads `recent` in its permission branch only,
    // so a flag here would name a rule the route does not hold.
    expect(routeOf('/account/data/[export]')).toEqual({ methods: { GET: { kind: 'session' } } });
  });

  test('28: the three identity routes and the receiver are at the paths of IDENTITY_PATHS', () => {
    expect(IDENTITY_PATHS.signIn).toBe('/auth/sign-in');
    expect(IDENTITY_PATHS.callback).toBe('/auth/callback');
    expect(IDENTITY_PATHS.signOut).toBe('/auth/sign-out');
    expect(IDENTITY_PATHS.webhook).toBe('/hooks/idp');
    for (const path of [
      IDENTITY_PATHS.signIn,
      IDENTITY_PATHS.callback,
      IDENTITY_PATHS.signOut,
      IDENTITY_PATHS.webhook,
    ]) {
      expect(Object.hasOwn(ROUTES, path), path).toBe(true);
    }
    // The provider returns to `/` after a sign-out: the route it lands on is in the manifest.
    expect(Object.hasOwn(ROUTES, IDENTITY_PATHS.afterSignOut)).toBe(true);
  });

  test('28: a GET of the sign-out answers 405 with Allow: POST and reads nothing', async () => {
    const fail = (): never => {
      throw new Error('A loader was read.');
    };
    const loaders: Loaders = {
      session: fail,
      person: fail,
      pass: fail,
      actor: fail,
      secondFactor: fail,
    };
    const outcome = await guard({
      entry: routeOf(IDENTITY_PATHS.signOut),
      method: 'GET',
      params: {},
      url: new URL(IDENTITY_PATHS.signOut, 'https://app.example.org'),
      origin: 'pass',
      loaders,
    });
    if (outcome.pass) throw new Error('The guard passed a GET of the sign-out.');
    const response = refusal(outcome);
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    await expect(response.json()).resolves.toEqual({ error: 'method-not-allowed' });
  });

  test('28: a POST of the sign-out from the service itself passes the guard and reads nothing', async () => {
    const fail = (): never => {
      throw new Error('A loader was read.');
    };
    const outcome = await guard({
      entry: routeOf(IDENTITY_PATHS.signOut),
      method: 'POST',
      params: {},
      url: new URL(IDENTITY_PATHS.signOut, 'https://app.example.org'),
      origin: 'pass',
      loaders: { session: fail, person: fail, pass: fail, actor: fail, secondFactor: fail },
    });
    expect(outcome.pass).toBe(true);
  });

  test('28: a POST of the sign-out from another origin is refused by the origin check', async () => {
    const fail = (): never => {
      throw new Error('A loader was read.');
    };
    const outcome = await guard({
      entry: routeOf(IDENTITY_PATHS.signOut),
      method: 'POST',
      params: {},
      url: new URL(IDENTITY_PATHS.signOut, 'https://app.example.org'),
      origin: 'origin',
      loaders: { session: fail, person: fail, pass: fail, actor: fail, secondFactor: fail },
    });
    expect(outcome).toMatchObject({ pass: false, status: 403, error: 'origin' });
  });
});

// Hardening review H2, P3-04.2: the routes of the money export ask `exports.money`, never `money.view`, and
// the file, the ask of a pack and a pack's ZIP a recent sign-in. The season each is made for is then held to
// the reach of `exports.money` by components/finance/closing/export.ts (apps/app/test/money-export.test.ts).
describe('the guards of the money export', () => {
  function permissionGuard(pattern: string, method: 'GET' | 'POST') {
    const found = ROUTES[pattern]?.methods[method];
    if (found?.kind !== 'permission') throw new Error(`${pattern} ${method} asks no permission`);
    return found;
  }

  test.each([
    ['/admin/money/export', 'GET', false],
    ['/admin/money/export/file', 'GET', true],
    ['/admin/money/export/packs', 'GET', false],
    ['/admin/money/export/packs', 'POST', true],
    ['/admin/money/export/packs/[pack]', 'GET', true],
  ] as const)('%s %s asks exports.money in any place', (pattern, method, recent) => {
    const found = permissionGuard(pattern, method);
    expect(found.permission).toBe('exports.money');
    expect(found.anywhere).toBe(true);
    expect(found.recent === true).toBe(recent);
  });
});
