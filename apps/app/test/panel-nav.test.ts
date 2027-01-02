// The manifests of the app's pages (src/panel/nav.ts, src/portal/nav.ts) and its places (src/shell/places.ts) against
// the routes of the service (src/routes.ts) and the matrix of the roles: docs/slices/P1-23.md, section 3, and
// docs/slices/P1-22.md, sections 3.9 and 4. Every page route under /admin has one entry, every entry one home, and every
// page of the app, the office's and a person's own, is reached from the menu by each role that may open it.
import { beforeAll, describe, expect, test } from 'vitest';

import { type Actor, type Assignment, authorize, isPlain } from '@platform/core/access/authorize';
import { type RoleKey, ROLES } from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { MESSAGES, type MessageKey, translator } from '@platform/i18n';

import { ownTestimonialPath } from '../src/components/showcase/paths.ts';
import { ownSurveyPath } from '../src/components/surveys/paths.ts';
import {
  alsoHere,
  backOf,
  chainOf,
  currentPlace,
  directory,
  hasSettings,
  headingOf,
  isFirstLevel,
  linkTo,
  type NavContext,
  PANEL_HOME,
  PANEL_PAGES,
  PANEL_PLACES,
  PANEL_SETTINGS,
  type PanelPlace,
  PLACE_LABELS,
  placeOfPath,
  placesOf,
  SEASON_SETTINGS,
  SECTIONS,
  sees,
  SETTINGS_SECTIONS,
  settingsSections,
  STAND_IN,
  tabsUnderTitle,
} from '../src/panel/nav.ts';
import {
  opensPanel,
  ownPages,
  PORTAL_HOME,
  PORTAL_PAGES,
  portalSees,
  tripPath,
} from '../src/portal/nav.ts';
import { ledTeams, type PortalPerson } from '../src/portal/person.ts';
import { ROUTES } from '../src/routes.ts';
import { ME_PATH, PLACE, VIEWS } from '../src/shell/places.ts';

/**
 * The short addresses of the season's settings whose page had one before, which has the entry (src/shell/places.ts). The
 * name with the website, and who may know the teams, are pages of their own.
 */
const SEASON_SHORT: readonly string[] = [
  '/season',
  '/season/form',
  '/season/state',
  '/season/thanks',
];

/** The addresses of Messages, which open the inbox or "For me" (src/pages/messages): each of these has its entry. */
const SHARED: readonly string[] = ['/messages', '/messages/for-me'];

/**
 * The page routes of the office: those under /admin, and those of People, of All people, of Money, of Materials, of a
 * message and of the season's settings, which have their short address (docs/slices/P1-23.md, section 4).
 */
const ADMIN_PAGES = Object.entries(ROUTES)
  .filter(
    ([pattern, entry]) =>
      entry.page === true &&
      /^\/(admin|people|everyone|messages|money|materials|season)(\/|$)/.test(pattern) &&
      !SHARED.includes(pattern) &&
      !SEASON_SHORT.includes(pattern),
  )
  .map(([pattern]) => pattern);

function isEnglishKey(key: string): key is MessageKey {
  return Object.hasOwn(MESSAGES.en, key);
}

const t = translator('en');
/** An invented record of season A. */
const RECORD = '5ca1e0ff-0000-4000-8000-000000000001';

/** Every parameter a pattern names: the season of the frame, the harness's team, or an invented record. */
function paramsOf(pattern: string, season: string = PLACES.seasonA): Record<string, string> {
  const known: Record<string, string> = { season, region: PLACES.regionA, team: PLACES.teamA };
  const filled: Record<string, string> = {};
  for (const [, name] of pattern.matchAll(/\[(\w+)\]/g)) {
    if (name !== undefined) filled[name] = known[name] ?? RECORD;
  }
  return filled;
}

/** Where `actor` stands on the page of `pattern`, with a season in the frame. */
function at(
  actor: Actor,
  pattern: string,
  season: { id: string; carried: boolean } | undefined = { id: PLACES.seasonA, carried: false },
): NavContext {
  return {
    actor,
    place: { pattern, params: paramsOf(pattern, season.id) },
    t,
    url: new URL('https://app.example.org/admin'),
    season,
  };
}

/** The roles that come with a team, once it is known. */
const OF_A_TEAM: readonly string[] = ['missionary', 'assistant_leader', 'team_leader'];

/** Who `actor` is to the frame, as src/portal/person.ts reads them: with the roles that wait for the second step. */
function personOf(actor: Actor): PortalPerson {
  const roles = { ...actor, secondFactor: true };
  return {
    name: undefined,
    roles,
    team: roles.assignments.some((each) => OF_A_TEAM.includes(each.role)),
    leads: ledTeams(roles, [PLACES.teamA]),
  };
}

/** Works in the office, as the frame asks it. */
const isOffice = (actor: Actor): boolean => actor.secondFactor && opensPanel(actor);

/** Where `actor` stands in the app: with their own pages, and with the office's when they have a part in it. */
function inApp(
  actor: Actor,
  pattern: string,
  season?: { id: string; carried: boolean },
): NavContext {
  return {
    ...at(isOffice(actor) ? actor : { ...actor, assignments: [] }, pattern, season),
    own: ownPages(personOf(actor), true, { office: isOffice(actor) }),
  };
}

const homeOf = (actor: Actor): string => (isOffice(actor) ? PANEL_HOME : PORTAL_HOME);

/** A person of one assignment, with the second factor. */
function holder(role: RoleKey, scope: Assignment['scope'], permission?: string): Actor {
  return {
    person: '5ca1e0ff-0000-4000-8000-000000000002',
    secondFactor: true,
    assignments: [
      {
        role,
        staff: ROLES[role].staff,
        scope,
        grants: ROLE_GRANTS[role].filter(
          (grant) => permission === undefined || grant.permission === permission,
        ),
        ...(permission === undefined ? {} : { delegated: permission }),
      },
    ],
  };
}

function persona(name: string): Actor {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return actor;
}

const ADMIN = persona('system admin');
const COORDINATOR_A = persona('coordinator of season A');
const TREASURER = persona('treasurer of the organisation');

/** Everybody the harness knows by a role, whether they work in the office or go. */
const people = (): { name: string; actor: Actor }[] =>
  PERSONAS.flatMap((who) => {
    const actor = actorOf(who);
    return actor === undefined ? [] : [{ name: who.name, actor }];
  });

/** Whoever may open the panel: the harness's staff, and a stand-in for each permission of a role of staff. */
function everyone(): { name: string; actor: Actor }[] {
  const list: { name: string; actor: Actor }[] = [];
  for (const who of PERSONAS) {
    const actor = actorOf(who);
    if (actor !== undefined && sees(actor, PANEL_HOME, {})) list.push({ name: who.name, actor });
  }
  const seen = new Set<string>();
  for (const role of Object.keys(ROLE_GRANTS) as RoleKey[]) {
    if (!ROLES[role].staff) continue;
    for (const { permission } of ROLE_GRANTS[role]) {
      if (seen.has(`${role}/${permission}`)) continue;
      seen.add(`${role}/${permission}`);
      for (const scope of [
        { type: 'org' },
        { type: 'season', id: PLACES.seasonA },
      ] as const satisfies readonly Assignment['scope'][]) {
        list.push({
          name: `stand-in ${role}/${permission} (${scope.type})`,
          actor: holder(role, scope, permission),
        });
      }
    }
  }
  return list;
}

describe('the manifest of the panel and the routes', () => {
  test('every page route under /admin has an entry, and every entry is one', () => {
    expect(ADMIN_PAGES.length).toBeGreaterThan(0);
    expect(Object.keys(PANEL_PAGES).sort()).toEqual([...ADMIN_PAGES].sort());
  });

  test('every parent is an entry, only Today has none, and every chain of parents reaches it', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      if (pattern === PANEL_HOME) expect(page.parent).toBeUndefined();
      else expect(Object.hasOwn(PANEL_PAGES, page.parent ?? ''), pattern).toBe(true);
      const chain = chainOf(pattern);
      expect(chain[0], pattern).toBe(PANEL_HOME);
      expect(chain.at(-1), pattern).toBe(pattern);
      expect(new Set(chain).size, pattern).toBe(chain.length);
    }
  });

  test('every name is a key of the English messages', () => {
    const keys: (string | undefined)[] = [
      ...Object.values(PLACE_LABELS),
      ...Object.values(SECTIONS).flatMap((section) => [section.label, section.about]),
      ...Object.values(PANEL_PAGES).flatMap((page) => [page.label, page.tab, page.title]),
      ...Object.values(PORTAL_PAGES).map((page) => page.label),
      ...Object.values(PLACE).flatMap((place) =>
        place.pages.flatMap((page) => [page.view, page.also, page.place]),
      ),
    ];
    expect(keys.filter((key) => key !== undefined && !isEnglishKey(key))).toEqual([]);
  });

  test('a page has one home: a place, a section of Settings, the menu of the picture, the field or its parent', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      const homes = [
        page.place !== undefined,
        page.section !== undefined,
        page.menu === true,
        page.field === true,
        // An address of before may stand in its place for whoever is not let in at the new one.
        page.leadsOn === true && page.place === undefined,
      ].filter(Boolean).length;
      expect(homes, pattern).toBeLessThanOrEqual(1);
      // A page straight under Today or under Settings is reached from the frame, so it says from where.
      if (page.parent === PANEL_HOME || page.parent === PANEL_SETTINGS) {
        expect(homes, pattern).toBe(1);
      }
    }
  });

  test('the places in their three groups, the order and the names of docs/slices/P1-23.md, section 3', () => {
    const inGroup = (group: string) =>
      PANEL_PLACES.filter((place) => PLACE[place].group === group).map((place) =>
        t(PLACE_LABELS[place]),
      );
    expect(inGroup('yours')).toEqual(['Today', 'Messages']);
    expect(inGroup('season')).toEqual([
      'My trip',
      'Calendar',
      'People',
      'Teams',
      'Money',
      'Materials',
      'Season settings',
    ]);
    expect(inGroup('organisation')).toEqual(['All people', 'Website', 'Settings']);
    // The groups follow one another in the list, which is the order of the menu too.
    expect(PANEL_PLACES.map((place) => PLACE[place].group).join(' ')).toMatch(
      /^(yours ?)+(season ?)+(organisation ?)+$/,
    );
  });

  test('a page stands in one place, and every page of a place has an entry', () => {
    const pages = PANEL_PLACES.flatMap((place) => PLACE[place].pages.map((each) => each.page));
    expect(new Set(pages).size).toBe(pages.length);
    expect(
      pages.filter(
        (page) => !Object.hasOwn(PANEL_PAGES, page) && !Object.hasOwn(PORTAL_PAGES, page),
      ),
    ).toEqual([]);
  });
});

/** Whether the calendar the app opens for `actor` is the season's (components/events/screen.ts). */
const keepsEvents = (actor: Actor): boolean => opensInApp(actor, '/admin/events');

/** The page an address of the app opens: the door draws Today at its root, for the office and for whoever goes. */
function pageAt(actor: Actor, href: string): string {
  const { pathname } = new URL(href, 'https://app.example.org');
  if (pathname === '/') return homeOf(actor);
  // Messages opens the inbox for whoever answers it, and "For me" for everybody else (src/pages/messages/index.astro).
  if (pathname === '/messages' && !opensInApp(actor, '/admin/inbox')) return '/notifications';
  // Money opens the season's money for the office, and the money of their team for a leader (src/pages/money/index.astro).
  if (pathname === '/money' && !isOffice(actor)) return '/portal/money';
  // Materials is one address for whoever changes them and whoever reads them (src/pages/materials).
  if (pathname === '/materials' && !isOffice(actor)) return '/portal/resources';
  // Calendar opens the season's for whoever keeps the events, and everybody else's own (src/pages/calendar/index.astro).
  if (pathname === '/calendar' && !keepsEvents(actor)) return '/calendar';
  const office = placeOfPath(pathname);
  if (office !== undefined) return office.pattern;
  const own = Object.keys(PORTAL_PAGES)
    .filter((pattern) => new RegExp(`^${pattern.replace(/\[\w+\]/g, '[^/]+')}$`).test(pathname))
    .sort((a, b) => a.split('[').length - b.split('[').length)[0];
  if (own === undefined) throw new Error(`The frame links ${href}, which is no page`);
  return own;
}

/**
 * The pages a person reaches by the links the frame draws, page after page from the places of the menu and from the
 * page of their own settings, and from each page the pages under it, which its rows and its buttons open.
 */
function reached(actor: Actor, season = { id: PLACES.seasonA, carried: false }): Set<string> {
  const found = new Set<string>();
  const start = inApp(actor, homeOf(actor), season);
  // Whoever waits has no menu: their one page, and their picture (layouts/One.astro).
  const open = [homeOf(actor), ...placesOf(start).map((place) => place.href), ME_PATH];
  // "Let someone stand in for me" is on the page of their own settings (src/pages/account.astro).
  const standIn = linkTo(start, STAND_IN);
  if (standIn !== undefined) open.push(standIn.href);
  for (let href = open.pop(); href !== undefined; href = open.pop()) {
    const page = pageAt(actor, href);
    if (found.has(page)) continue;
    found.add(page);
    const context = inApp(actor, page, season);
    open.push(
      ...tabsUnderTitle(context).map((link) => link.href),
      ...alsoHere(context).map((link) => link.href),
      ...settingsSections(context)
        .filter(() => currentPlace(context) === 'settings')
        .map((link) => link.href),
      // The menu of the season's card and the person's years lead to a season of theirs (src/shell/frame.ts).
      ...(linkTo(start, '/trip') === undefined ? [] : [tripPath('example-2027')]),
      // A survey's notice opens it (components/notifications/load.ts), for whoever has another Today than a trip's.
      ...(page === '/notifications' ? [ownSurveyPath(RECORD)] : []),
      // The season's calendar has the way to a calendar of one's own phone (components/events/OfficeCalendar.astro).
      ...(page === '/admin/events' ? ['/calendar/feed'] : []),
      // The address of the words leads on to a season they may write of (src/pages/portal/testimonials/index.astro).
      ...(page === '/portal/testimonials' && opensInApp(actor, '/portal/testimonials/[season]')
        ? [ownTestimonialPath(PLACES.seasonA)]
        : []),
    );
    for (const [pattern, { parent }] of Object.entries({ ...PORTAL_PAGES, ...PANEL_PAGES })) {
      const under = inApp(actor, pattern, season);
      if (parent !== page || isFirstLevel(under)) continue;
      if (!opensInApp(actor, pattern)) continue;
      open.push(
        Object.entries(under.place.params).reduce(
          (path, [name, value]) => path.replace(`[${name}]`, value ?? ''),
          pattern,
        ),
      );
    }
  }
  return found;
}

/** Whether the guard of a page lets `actor` in, as the frame asks it of a page of either kind. */
function opensInApp(actor: Actor, pattern: string): boolean {
  if (Object.hasOwn(PANEL_PAGES, pattern)) {
    return isOffice(actor) && sees(actor, pattern, paramsOf(pattern));
  }
  return portalSees(personOf(actor).roles, pattern, paramsOf(pattern));
}

/**
 * The pages of a trip that hold only what somebody who applied has: their season, their application, their travel. A
 * person of the office who never applied finds nothing there, and no link leads to it.
 */
const OF_WHOEVER_APPLIED = ['/trip', '/travel', '/applications'];

/** Whether a page of a person's own has something for them: a team page for whoever has a team, and so on. */
function hasSomething(actor: Actor, pattern: string): boolean {
  const { roles, team, leads } = personOf(actor);
  const within = (top: string) => pattern === top || pattern.startsWith(`${top}/`);
  const goes = portalSees(roles, '/portal/resources', {});
  if (OF_WHOEVER_APPLIED.some(within) && linkTo(inApp(actor, PORTAL_HOME), '/trip') === undefined) {
    return false;
  }
  if (within('/travel')) return goes;
  // The programme of a day is changed in the calendar by whoever keeps the events of the season, and led there from its
  // own page (components/events/team-day.ts).
  if (within('/calendar/programme')) {
    return team && !isPlain(authorize(actor, 'events.manage', { season: PLACES.seasonA }));
  }
  // A task is of a team: its page leads to its tasks (components/reveal/Open.astro), and Today to each.
  if (within('/portal/tasks')) return goes && team;
  if (within('/team') || within('/portal/team')) return team;
  return within('/portal/money') ? leads.length > 0 : true;
}

/**
 * The erasure of one person's data for a stand-in who holds `seasons.delete_data` alone. Its address names a person,
 * and they see no list of people to come from: whoever let them stand in gives them the address, as before.
 */
const BY_ITS_ADDRESS = '/admin/people/[person]/erase';

/**
 * Who may know the teams is chosen by whoever arranges the teams or changes the season, two rights, so its guard lets the
 * staff in and the page asks for them itself (src/pages/season/teams.astro). It is linked in the list of the season's
 * settings, for whoever opens those.
 */
const BY_TWO_RIGHTS = '/season/teams';

describe('every page is reached from the menu', () => {
  // The walk of each person is made once, for every question, with time for a machine that is busy.
  let walks: { name: string; actor: Actor; found: Set<string> }[] = [];
  beforeAll(() => {
    const office = everyone();
    const others = people().filter(({ name }) => office.every((each) => each.name !== name));
    walks = [...office, ...others].map(({ name, actor }) => ({
      name,
      actor,
      found: reached(actor),
    }));
  }, 120_000);

  test('by each role that may open it, the pages of a season in the season of the frame', () => {
    const lost: string[] = [];
    let pages = 0;
    for (const { name, actor, found } of walks) {
      if (!isOffice(actor)) continue;
      for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
        // The search stands in the frame itself, as a field and not as a link (components/search).
        if (page.leadsOn === true || page.field === true) continue;
        if (!sees(actor, pattern, paramsOf(pattern))) continue;
        if (pattern === PANEL_SETTINGS && !hasSettings(at(actor, PANEL_HOME))) continue;
        if (
          pattern === BY_TWO_RIGHTS &&
          !sees(actor, SEASON_SETTINGS, { season: PLACES.seasonA })
        ) {
          continue;
        }
        if (
          pattern === BY_ITS_ADDRESS &&
          !sees(actor, '/admin/people/[person]', { person: RECORD })
        ) {
          continue;
        }
        pages += 1;
        if (!found.has(pattern)) lost.push(`${name}: ${pattern}`);
      }
    }
    expect(pages).toBeGreaterThan(400);
    expect(lost).toEqual([]);
  }, 60_000);

  test('the expenses at the address of the review, by whoever reviews and is let in to no page of Money', () => {
    const review = '/admin/money/review';
    const alone: string[] = [];
    for (const { name, actor, found } of walks) {
      if (!isOffice(actor) || !sees(actor, review, {})) continue;
      const elsewhere = sees(actor, '/money/expenses', {});
      expect(found.has(review), name).toBe(!elsewhere);
      if (elsewhere) continue;
      alone.push(name);
      const money = placesOf(at(actor, review)).find(({ place }) => place === 'money');
      expect(money, name).toMatchObject({ pattern: review, current: true });
    }
    expect(alone).toContain('stand-in treasurer/expenses.review (org)');
  });

  test('the plan at the address of the budget, by whoever sets it and is let in to no page of Money', () => {
    const budget = '/admin/money/budget';
    const alone: string[] = [];
    for (const { name, actor, found } of walks) {
      if (!isOffice(actor) || !sees(actor, budget, {})) continue;
      const elsewhere = sees(actor, '/money', {});
      expect(found.has(budget), name).toBe(!elsewhere);
      if (elsewhere) continue;
      alone.push(name);
      const money = placesOf(at(actor, budget)).find(({ place }) => place === 'money');
      expect(money, name).toMatchObject({ pattern: budget, current: true });
      expect(money?.href, name).toBe(`${budget}?season=${PLACES.seasonA}`);
    }
    expect(alone).toContain('stand-in coordinator/budgets.set (season)');
  });

  test('both, and the contributions beside them, by whoever was handed more than one', () => {
    const scope = { type: 'season', id: PLACES.seasonA } as const;
    const holds = (...permissions: string[]): Actor => ({
      ...holder('coordinator', scope),
      assignments: permissions.flatMap(
        (permission) => holder('coordinator', scope, permission).assignments,
      ),
    });
    const [budget, review, came] = [
      '/admin/money/budget',
      '/admin/money/review',
      '/money/contributions',
    ];
    const linked = (actor: Actor, pattern: string): string[] =>
      [...tabsUnderTitle(at(actor, pattern)), ...alsoHere(at(actor, pattern))]
        .filter((link) => !link.current && [budget, review, came].includes(link.pattern))
        .map((link) => link.pattern);
    const two = holds('budgets.set', 'expenses.review');
    expect(linked(two, budget)).toEqual([review]);
    expect(linked(two, review)).toEqual([budget]);
    const three = holds('budgets.set', 'expenses.review', 'applications.read_contribution');
    expect(linked(three, budget)).toEqual([came, review]);
    expect(linked(three, came)).toEqual([budget, review]);
    // Whoever sees the money has the pages themselves, and no link to an address of before.
    expect(linked(COORDINATOR_A, '/money')).toEqual([came]);
  });

  test('by each person, whoever works in the office too, the pages that are their own', () => {
    const lost: string[] = [];
    let pages = 0;
    for (const { name, actor, found } of walks) {
      for (const [pattern, page] of Object.entries(PORTAL_PAGES)) {
        // The door draws one Today for each person, and the office's is another page (src/door.ts).
        if (page.leadsOn === true || (pattern === PORTAL_HOME && isOffice(actor))) continue;
        // At the address of their own calendar whoever keeps the events has the season's.
        if (pattern === '/calendar' && keepsEvents(actor)) continue;
        if (!portalSees(personOf(actor).roles, pattern, paramsOf(pattern))) continue;
        if (!hasSomething(actor, pattern)) continue;
        pages += 1;
        if (!found.has(pattern)) lost.push(`${name}: ${pattern}`);
      }
    }
    expect(pages).toBeGreaterThan(1000);
    expect(lost).toEqual([]);
  }, 60_000);

  test('and none is linked that the person may not open', () => {
    const refused: string[] = [];
    for (const { name, actor, found } of walks) {
      for (const pattern of found) {
        if (!opensInApp(actor, pattern)) refused.push(`${name}: ${pattern}`);
      }
    }
    expect(refused).toEqual([]);
  }, 60_000);

  test('another season in the frame is the one every link of a season opens', () => {
    const context = at(ADMIN, '/people', { id: PLACES.seasonB, carried: true });
    const links = [
      ...placesOf(context).map((link) => link.href),
      ...tabsUnderTitle(context).map((link) => link.href),
      ...alsoHere(context).map((link) => link.href),
    ];
    expect(links.length).toBeGreaterThan(8);
    for (const href of links) {
      expect(href.includes(PLACES.seasonB), href).toBe(true);
      expect(href.includes(PLACES.seasonA), href).toBe(false);
    }
  });

  test('the season shown unasked is said only to the pages that show one season', () => {
    const context = at(ADMIN, PANEL_HOME);
    const href = (place: string) => placesOf(context).find((link) => link.place === place)?.href;
    expect(href('money')).toBe(`/money?season=${PLACES.seasonA}`);
    expect(href('teams')).toBe('/teams');
    expect(href('messages')).toBe('/messages');
  });

  test('a short address that is written out is no message: /messages/for-me is "For me"', () => {
    expect(placeOfPath('/messages')?.pattern).toBe('/admin/inbox');
    expect(placeOfPath('/messages/for-me')?.pattern).toBe('/notifications');
    expect(placeOfPath(`/messages/${RECORD}`)).toEqual({
      pattern: '/messages/[id]',
      params: { id: RECORD },
    });
  });

  test('a page a button of its parent opens is not said again, but to whoever does not see the parent', () => {
    const context = at(ADMIN, '/people');
    expect(alsoHere(context).map((link) => link.pattern)).not.toContain(
      '/admin/applications/export',
    );
    expect(isFirstLevel(at(ADMIN, '/admin/applications/export'))).toBe(false);
    const exporter = holder('coordinator', { type: 'org' }, 'exports.people');
    expect(sees(exporter, '/people', {})).toBe(false);
    expect(placesOf(at(exporter, PANEL_HOME)).map((link) => link.place)).toContain('people');
    expect(isFirstLevel(at(exporter, '/admin/applications/export'))).toBe(true);
  });
});

describe('the places by role', () => {
  const placesFor = (actor: Actor) =>
    placesOf(inApp(actor, homeOf(actor))).map((link) => link.place);
  const OF_A_SEASON: readonly PanelPlace[] = [
    'calendar',
    'people',
    'teams',
    'money',
    'materials',
    'season',
  ];

  test('each role has the places of the table of docs/slices/P1-23.md, section 3, and no other', () => {
    const whole = ['today', 'messages', ...OF_A_SEASON, 'everyone', 'website', 'settings'];
    const table: Record<string, readonly string[]> = {
      'applicant of season A': ['today'],
      'missionary of season A': ['today', 'messages', 'trip', 'teams', 'materials'],
      'assistant leader of team A': ['today', 'messages', 'trip', 'teams', 'materials'],
      'team leader of team A': ['today', 'messages', 'trip', 'teams', 'money', 'materials'],
      'regional coordinator of region A': ['today', 'messages', 'calendar', 'people', 'materials'],
      'treasurer of the organisation': ['today', 'messages', 'calendar', 'money', 'materials'],
      'treasurer of season A': ['today', 'messages', 'calendar', 'money', 'materials'],
      // The table gives an Editor no Messages; what the platform tells them stands there, since there is no bell.
      editor: ['today', 'messages', 'calendar', 'materials', 'website'],
      'coordinator of season A': ['today', 'messages', ...OF_A_SEASON, 'website'],
      'coordinator of the organisation': whole,
      director: whole,
      'system admin': whole,
    };
    for (const [name, places] of Object.entries(table)) {
      expect(placesFor(persona(name)), name).toEqual(places);
    }
  });

  test('what somebody without a trip is asked for in their own name stands under Messages, and is no place', () => {
    const waiting = persona('coordinator without a second factor');
    expect(portalSees(personOf(waiting).roles, '/portal/testimonials', {})).toBe(true);
    const places = placesFor(waiting);
    expect(places).not.toContain('trip');
    expect(places).not.toContain('website');
    const also = alsoHere(inApp(waiting, '/notifications')).map((link) => link.pattern);
    expect(also).toContain('/portal/testimonials');
  });

  test('somebody of one team has "Team", and whoever keeps the list of them "Teams"', () => {
    const called = (actor: Actor) =>
      placesOf(inApp(actor, homeOf(actor))).find((link) => link.place === 'teams')?.label;
    expect(called(persona('missionary of season A'))).toBe('Team');
    expect(called(persona('director'))).toBe('Teams');
  });

  test('Tasks belong to Calendar, community and the list of all people to All people', () => {
    const director = persona('director');
    const calendar = tabsUnderTitle(inApp(director, '/admin/events'));
    expect(calendar.map((link) => link.label)).toEqual(['Calendar', 'Tasks']);
    expect(currentPlace(inApp(director, '/everyone'))).toBe('everyone');
    expect(currentPlace(inApp(director, '/everyone/[person]'))).toBe('everyone');
    expect(currentPlace(inApp(director, '/people'))).toBe('people');
  });

  test('Messages holds what the platform tells the person, the chat, and the office’s for whoever may', () => {
    const views = (name: string, page: string) =>
      tabsUnderTitle(inApp(persona(name), page)).map((link) => link.label);
    const director = inApp(persona('director'), '/admin/inbox');
    // The four of docs/slices/P1-23.md, section 4; "For me" of whoever has the inbox stands in "Also here".
    expect(views('director', '/admin/inbox')).toEqual(['Inbox', 'Chat', 'Sent', 'Surveys']);
    expect(alsoHere(director)[0]).toMatchObject({ label: 'For me', href: '/messages/for-me' });
    expect(tabsUnderTitle(director)[0]?.href).toBe('/messages');
    // The control: for whoever has no inbox "For me" is the first view, at the address of the place.
    expect(
      tabsUnderTitle(inApp(persona('missionary of season A'), '/notifications'))[0],
    ).toMatchObject({ label: 'For me', href: '/messages', current: true });
    expect(views('coordinator of season A', '/notifications')).toEqual([
      'For me',
      'Chat',
      'Sent',
      'Surveys',
    ]);
    expect(views('missionary of season A', '/notifications')).toEqual(['For me', 'Chat']);
  });

  test('a title has four views at most, and the pages after them stand first in "Also here"', () => {
    for (const { name, actor } of people()) {
      for (const link of placesOf(inApp(actor, homeOf(actor)))) {
        const views = tabsUnderTitle(inApp(actor, link.pattern));
        expect(views.length, `${name}: ${link.place}`).toBeLessThanOrEqual(VIEWS);
        expect(views.length, `${name}: ${link.place}`).not.toBe(1);
      }
    }
  });

  test('a Treasurer has no Settings: the rates stand under Money, in "Also here"', () => {
    expect(placesFor(TREASURER)).not.toContain('settings');
    const context = at(TREASURER, '/money');
    expect(alsoHere(context).map((link) => link.pattern)).toContain('/admin/money/rates');
    expect(currentPlace(at(TREASURER, '/admin/money/rates'))).toBe('money');
    // The same page for a System Admin, who has Settings, is one of its lists.
    expect(alsoHere(at(ADMIN, '/money')).map((link) => link.pattern)).not.toContain(
      '/admin/money/rates',
    );
    expect(currentPlace(at(ADMIN, '/admin/money/rates'))).toBe('settings');
  });

  test('a person without the second factor has no page of the office, and a stand-in the one of what they stand in for', () => {
    const waiting = persona('coordinator without a second factor');
    expect(placesOf(at(waiting, PANEL_HOME))).toEqual([]);
    const own = placesOf(inApp(waiting, PORTAL_HOME));
    expect(own.map((link) => link.place)).toContain('messages');
    expect(own.filter((link) => Object.hasOwn(PANEL_PAGES, link.pattern))).toEqual([]);
    const entering = holder('treasurer', { type: 'org' }, 'expenses.enter');
    expect(placesFor(entering)).toContain('money');
    expect(placesFor(entering)).not.toContain('people');
    expect(placesOf(at(entering, PANEL_HOME)).at(-1)?.href.split('?')[0]).toBe(
      '/money/expenses/new',
    );
  });

  test('the place that holds the page drawn is marked, and none for a page of the picture’s menu', () => {
    const marked = (pattern: string) =>
      placesOf(at(ADMIN, pattern))
        .filter((link) => link.current)
        .map((link) => link.place);
    expect(marked(PANEL_HOME)).toEqual(['today']);
    expect(marked('/people/[application]')).toEqual(['people']);
    expect(marked('/admin/seasons/[season]/teams/[team]')).toEqual(['teams']);
    expect(marked('/admin/audit')).toEqual(['settings']);
    expect(marked(STAND_IN)).toEqual([]);
  });
});

describe('Settings', () => {
  test('has the sections of a System Admin in their order, each at its first page, and none of a season', () => {
    const sections = settingsSections(at(ADMIN, PANEL_SETTINGS));
    expect(sections.map((section) => section.section)).toEqual([...SETTINGS_SECTIONS]);
    expect(sections[0]?.href).toBe('/admin/roles');
    expect(sections.every((section) => !section.current)).toBe(true);
    expect(sections.filter((section) => section.href.includes('/seasons'))).toEqual([]);
  });

  // Its sections stand in a list of the page itself (components/season-editor/SectionList.astro).
  test('of a season are one place without views, and nothing stands beside them', () => {
    for (const page of [SEASON_SETTINGS, '/season/website', '/admin/seasons/[season]/state']) {
      const context = at(ADMIN, page);
      expect(tabsUnderTitle(context), page).toEqual([]);
      expect(alsoHere(context), page).toEqual([]);
      expect(currentPlace(context), page).toBe('season');
    }
    const season = placesOf(at(ADMIN, PANEL_HOME)).find((link) => link.place === 'season');
    expect(season?.href).toBe('/season');
  });

  test('draws a section for whoever sees a page of it, and no other', () => {
    for (const { name, actor } of everyone()) {
      const drawn = settingsSections(at(actor, PANEL_SETTINGS)).map((section) => section.section);
      const open = SETTINGS_SECTIONS.filter((section) =>
        Object.entries(PANEL_PAGES).some(
          ([pattern, page]) => page.section === section && sees(actor, pattern, paramsOf(pattern)),
        ),
      );
      expect(drawn, name).toEqual(open);
    }
  });

  test('says of a section only what opens there: the whole in words, a part by the names of its pages', () => {
    const about = (actor: Actor) =>
      Object.fromEntries(
        settingsSections(at(actor, PANEL_SETTINGS)).map(({ section, about }) => [section, about]),
      );
    expect(about(ADMIN)).toMatchObject({
      data: t('panel.section.data.about'),
      health: t('panel.section.health.about'),
    });
    // A Director opens the chat and not the server; a Coordinator the requests and not what is deleted.
    expect(about(persona('director'))['health']).toBe(t('panel.page.chat'));
    expect(about(persona('coordinator of the organisation'))['data']).toBe(
      t('panel.page.requests'),
    );
  });

  // The page leads on to the one of a new season (components/season-editor/office.ts).
  test('before the first season "Season settings" is the same address', () => {
    const none = placesOf({ ...at(ADMIN, PANEL_SETTINGS), season: undefined });
    expect(none.find((link) => link.place === 'season')?.href).toBe('/season');
  });

  test('is a place only when two of its sections open', () => {
    for (const { name, actor } of everyone()) {
      const context = at(actor, PANEL_HOME);
      const place = placesOf(context).some((link) => link.place === 'settings');
      expect(place, name).toBe(settingsSections(context).length > 1);
    }
  });

  test('the section of the page drawn is marked, and its pages are its tabs', () => {
    const context = at(ADMIN, '/admin/audit/access');
    expect(
      settingsSections(context)
        .filter((section) => section.current)
        .map((section) => section.section),
    ).toEqual(['history']);
    const tabs = tabsUnderTitle(context);
    expect(tabs.map((tab) => tab.pattern)).toContain('/admin/audit');
    expect(tabs.filter((tab) => tab.current).map((tab) => tab.pattern)).toEqual([
      '/admin/audit/access',
    ]);
  });
});

describe('the title of a page', () => {
  test('a tab of a place has the place’s name', () => {
    expect(headingOf(at(ADMIN, '/people/figures'), 'Figures', undefined)).toBe('People');
    expect(headingOf(at(ADMIN, '/money/expenses'), 'Expenses', undefined)).toBe('Money');
    expect(headingOf(at(ADMIN, '/admin/seasons/[season]/tasks'), 'Tasks', undefined)).toBe(
      'Calendar',
    );
  });

  test('a page that gave the season’s name, which the frame says, has its own', () => {
    const teams = at(ADMIN, '/admin/seasons/[season]/teams');
    expect(headingOf(teams, 'Example Season', 'Example Season')).toBe('Teams');
    // The season's own page is its settings.
    const own = at(ADMIN, '/admin/seasons/[season]');
    expect(headingOf(own, 'Example Season', 'Example Season')).toBe('Season settings');
  });

  test('a title of its own, a refusal’s, stands', () => {
    const context = at(ADMIN, '/people');
    expect(headingOf(context, 'Not found', 'Example Season')).toBe('Not found');
  });
});

// Hardening review H2, P1-18.1: the way back leads only to pages the person sees.
// It used to link every page above the page drawn, so a Coordinator of one season was led to the list of
// seasons and a delegate of one permission to pages their delegation does not open, each a refusal.
describe('the way back', () => {
  test('a page of the menu has none, but one of Settings', () => {
    for (const pattern of [PANEL_HOME, '/people', '/everyone']) {
      expect(backOf(at(ADMIN, pattern), {}, undefined), pattern).toBeUndefined();
    }
    expect(backOf(at(ADMIN, '/admin/audit'), {}, undefined)).toEqual({
      label: 'Settings',
      href: PANEL_SETTINGS,
    });
  });

  test('a page under one is led back to it, by the name of its place', () => {
    const context = at(COORDINATOR_A, '/admin/seasons/[season]/teams/[team]');
    expect(backOf(context, {}, undefined)).toEqual({
      label: 'Teams',
      href: '/teams',
    });
  });

  test('a stand-in for expenses.enter is not led to the pages of money they do not see', () => {
    const entering = holder('treasurer', { type: 'season', id: PLACES.seasonA }, 'expenses.enter');
    const context = at(entering, '/money/expenses/new');
    // Money is closed to them, and the form is the page their menu opens under that name: nothing is above it.
    expect(sees(entering, '/money', {})).toBe(false);
    expect(backOf(context, {}, undefined)).toBeUndefined();
    const director = at(persona('director'), '/money/expenses/new');
    expect(backOf(director, {}, undefined)?.href).toMatch(/^\/money\/expenses\?/);
  });

  test('the stand-in, opened from the page of the person’s own settings, leads back to it', () => {
    const director = persona('director');
    expect(backOf(inApp(director, STAND_IN), {}, undefined)?.href).toBe(ME_PATH);
    // The control: another page of the office leads to the one above it.
    expect(backOf(inApp(director, '/everyone/[person]'), {}, undefined)?.href).toBe('/everyone');
  });

  test('leads to a page the person sees, for every role', () => {
    const refused: string[] = [];
    for (const { name, actor } of everyone()) {
      for (const pattern of Object.keys(PANEL_PAGES)) {
        const context = at(actor, pattern);
        if (!sees(actor, pattern, context.place.params)) continue;
        const link = backOf(context, {}, undefined);
        // The root of the app is Today, which the door draws for everybody (src/door.ts).
        if (link === undefined || link.href === '/') continue;
        const place = placeOfPath(link.href.split('?')[0] ?? '');
        if (place === undefined || !sees(actor, place.pattern, place.params)) {
          refused.push(`${name} @ ${pattern}: ${link.href}`);
        }
      }
    }
    expect(refused).toEqual([]);
  });
});

describe('what the panel opens', () => {
  test('is every page of the frame but Today, by its place, and nothing for a role that opens none', () => {
    const groups = directory(at(ADMIN, PANEL_HOME));
    // My trip is nobody's of the office but of whoever goes, and is asked for with their own pages.
    expect(groups.map((group) => group.place)).toEqual(
      PANEL_PLACES.filter((place) => place !== 'today' && place !== 'trip'),
    );
    expect(groups.flatMap((group) => group.items).map((item) => item.pattern)).not.toContain(
      PANEL_HOME,
    );
    expect(directory(at(persona('account without a role'), PANEL_HOME))).toEqual([]);
  });
});
