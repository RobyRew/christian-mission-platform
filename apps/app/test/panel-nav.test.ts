// The manifest of the control panel (src/panel/nav.ts) against the routes of the service (src/routes.ts) and the
// matrix of the roles: docs/slices/P1-18.md, decision 13, and docs/slices/P1-22.md, sections 2, 3.9 and 4. Every page
// route under /admin has one entry, every entry one home, and every page is reached from a place by each role that
// may open it, in the season of the frame.
import { beforeAll, describe, expect, test } from 'vitest';

import type { Actor, Assignment } from '@platform/core/access/authorize';
import { type RoleKey, ROLES } from '@platform/core/access/catalogue';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { MESSAGES, type MessageKey, translator } from '@platform/i18n';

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
  phonePlaces,
  PLACE_LABELS,
  placeOfPath,
  placesOf,
  SEASON_PLACES,
  SECTIONS,
  sees,
  SETTINGS_SECTIONS,
  settingsSections,
  STAND_IN,
  tabsUnderTitle,
  trailOf,
} from '../src/panel/nav.ts';
import { ROUTES } from '../src/routes.ts';

/** The page routes under /admin: the patterns a person opens. */
const ADMIN_PAGES = Object.entries(ROUTES)
  .filter(
    ([pattern, entry]) =>
      entry.page === true && (pattern === '/admin' || pattern.startsWith('/admin/')),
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
const EDITOR = persona('editor');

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
      ...Object.values(PANEL_PAGES).flatMap((page) => [
        page.label,
        page.tab,
        page.title,
        page.heading,
      ]),
    ];
    expect(keys.filter((key) => key !== undefined && !isEnglishKey(key))).toEqual([]);
  });

  test('a page has one home: a place, a section of Settings, the menu of the picture or its parent', () => {
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      const homes = [
        page.place !== undefined,
        page.section !== undefined,
        page.menu === true,
        page.leadsOn === true,
      ].filter(Boolean).length;
      expect(homes, pattern).toBeLessThanOrEqual(1);
      // A page straight under Today or under Settings is reached from the frame, so it says from where.
      if (page.parent === PANEL_HOME || page.parent === PANEL_SETTINGS) {
        expect(homes, pattern).toBe(1);
      }
    }
  });

  test('the seven places, the season’s first', () => {
    expect(PANEL_PLACES).toEqual([
      'today',
      'people',
      'teams',
      'money',
      'messages',
      'website',
      'settings',
    ]);
    expect([...SEASON_PLACES]).toEqual(['today', 'people', 'teams', 'money']);
  });
});

/**
 * The pages a person reaches by the links the frame draws, page after page from the places of the side bar, and
 * from each page the pages under it, which its rows and its buttons open.
 */
function reached(actor: Actor, season = { id: PLACES.seasonA, carried: false }): Set<string> {
  const found = new Set<string>();
  const start = at(actor, PANEL_HOME, season);
  const open = placesOf(start).map((place) => place.href);
  const standIn = linkTo(start, STAND_IN);
  if (standIn !== undefined) open.push(standIn.href);
  for (let href = open.pop(); href !== undefined; href = open.pop()) {
    const place = placeOfPath(new URL(href, 'https://app.example.org').pathname);
    if (place === undefined) throw new Error(`The frame links ${href}, which is no page`);
    if (found.has(place.pattern)) continue;
    found.add(place.pattern);
    const context = at(actor, place.pattern, season);
    open.push(
      ...tabsUnderTitle(context).map((link) => link.href),
      ...alsoHere(context).map((link) => link.href),
      ...settingsSections(context)
        .filter(() => currentPlace(context) === 'settings')
        .map((link) => link.href),
    );
    for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
      const under = at(actor, pattern, season);
      if (page.parent !== place.pattern || isFirstLevel(under)) continue;
      if (!sees(actor, pattern, under.place.params)) continue;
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

/**
 * The erasure of one person's data for a stand-in who holds `seasons.delete_data` alone. Its address names a person,
 * and they see no list of people to come from: whoever let them stand in gives them the address, as before.
 */
const BY_ITS_ADDRESS = '/admin/people/[person]/erase';

describe('every page is reached from a place', () => {
  // The walk of each person is made once, for both questions, with time for a machine that is busy.
  let walks: { name: string; actor: Actor; found: Set<string> }[] = [];
  beforeAll(() => {
    walks = everyone().map(({ name, actor }) => ({ name, actor, found: reached(actor) }));
  }, 120_000);

  test('by each role that may open it, the pages of a season in the season of the frame', () => {
    const lost: string[] = [];
    let pages = 0;
    for (const { name, actor, found } of walks) {
      for (const [pattern, page] of Object.entries(PANEL_PAGES)) {
        if (page.leadsOn === true || !sees(actor, pattern, paramsOf(pattern))) continue;
        if (pattern === PANEL_SETTINGS && !hasSettings(at(actor, PANEL_HOME))) continue;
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

  test('and none is linked that the person may not open', () => {
    const refused: string[] = [];
    for (const { name, actor, found } of walks) {
      for (const pattern of found) {
        if (!sees(actor, pattern, paramsOf(pattern))) refused.push(`${name}: ${pattern}`);
      }
    }
    expect(refused).toEqual([]);
  }, 60_000);

  test('another season in the frame is the one every link of a season opens', () => {
    const context = at(ADMIN, '/admin/applications', { id: PLACES.seasonB, carried: true });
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
    expect(href('money')).toBe(`/admin/money?season=${PLACES.seasonA}`);
    expect(href('teams')).toBe(`/admin/seasons/${PLACES.seasonA}/teams`);
    expect(href('messages')).toBe('/admin/inbox');
  });

  test('a page a button of its parent opens is not said again, but to whoever does not see the parent', () => {
    const context = at(ADMIN, '/admin/applications');
    expect(alsoHere(context).map((link) => link.pattern)).not.toContain(
      '/admin/applications/export',
    );
    expect(isFirstLevel(at(ADMIN, '/admin/applications/export'))).toBe(false);
    const exporter = holder('coordinator', { type: 'org' }, 'exports.people');
    expect(sees(exporter, '/admin/applications', {})).toBe(false);
    expect(placesOf(at(exporter, PANEL_HOME)).map((link) => link.place)).toContain('people');
    expect(isFirstLevel(at(exporter, '/admin/applications/export'))).toBe(true);
  });
});

describe('the places by role', () => {
  const placesFor = (actor: Actor) => placesOf(at(actor, PANEL_HOME)).map((link) => link.place);

  test('a System Admin has the seven; on a phone Website and Settings stand in the sheet of the picture', () => {
    const places = placesOf(at(ADMIN, PANEL_HOME));
    expect(places.map((link) => link.place)).toEqual([...PANEL_PLACES]);
    const phone = phonePlaces(places);
    expect(phone.bar.map((link) => link.place)).toEqual([
      'today',
      'people',
      'teams',
      'money',
      'messages',
    ]);
    expect(phone.sheet.map((link) => link.place)).toEqual(['website', 'settings']);
  });

  test('each role has the places of the table of docs/slices/P1-22.md, section 2, and no other', () => {
    const table: Record<string, readonly string[]> = {
      director: PANEL_PLACES,
      'coordinator of the organisation': PANEL_PLACES,
      'coordinator of season A': PANEL_PLACES,
      'treasurer of the organisation': ['today', 'money', 'messages'],
      'treasurer of season A': ['today', 'money', 'messages'],
      'regional coordinator of region A': ['today', 'people', 'messages'],
      editor: ['today', 'website'],
      'team leader of team A': ['today', 'money'],
    };
    for (const [name, places] of Object.entries(table)) {
      expect(placesFor(persona(name)), name).toEqual(places);
    }
    // Today has the Calendar beside it for the two of them who prepare events.
    const calendar = (name: string) =>
      tabsUnderTitle(at(persona(name), PANEL_HOME)).map((link) => link.pattern);
    for (const name of ['editor', 'regional coordinator of region A']) {
      expect(calendar(name), name).toEqual([PANEL_HOME, '/admin/events']);
    }
    expect(calendar('treasurer of the organisation')).toEqual([]);
  });

  test('whoever has five at most has them all in the bar, and nothing in the sheet', () => {
    for (const actor of [TREASURER, EDITOR]) {
      const places = placesOf(at(actor, PANEL_HOME));
      expect(places.length).toBeLessThanOrEqual(5);
      expect(phonePlaces(places)).toEqual({ bar: places, sheet: [] });
    }
  });

  test('a Treasurer has no Settings: the rates stand under Money, in "Also here"', () => {
    expect(placesFor(TREASURER)).not.toContain('settings');
    const context = at(TREASURER, '/admin/money');
    expect(alsoHere(context).map((link) => link.pattern)).toContain('/admin/money/rates');
    expect(currentPlace(at(TREASURER, '/admin/money/rates'))).toBe('money');
    // The same page for a System Admin, who has Settings, is one of its lists.
    expect(alsoHere(at(ADMIN, '/admin/money')).map((link) => link.pattern)).not.toContain(
      '/admin/money/rates',
    );
    expect(currentPlace(at(ADMIN, '/admin/money/rates'))).toBe('settings');
  });

  test('a person without the second factor has no place, and a stand-in the one of what they stand in for', () => {
    expect(placesFor(persona('coordinator without a second factor'))).toEqual([]);
    const entering = holder('treasurer', { type: 'org' }, 'expenses.enter');
    expect(placesFor(entering)).toContain('money');
    expect(placesFor(entering)).not.toContain('people');
    expect(placesOf(at(entering, PANEL_HOME)).at(-1)?.href.split('?')[0]).toBe(
      '/admin/money/expenses/new',
    );
  });

  test('the place that holds the page drawn is marked, and none for a page of the picture’s menu', () => {
    const marked = (pattern: string) =>
      placesOf(at(ADMIN, pattern))
        .filter((link) => link.current)
        .map((link) => link.place);
    expect(marked(PANEL_HOME)).toEqual(['today']);
    expect(marked('/admin/applications/[application]')).toEqual(['people']);
    expect(marked('/admin/seasons/[season]/teams/[team]')).toEqual(['teams']);
    expect(marked('/admin/audit')).toEqual(['settings']);
    expect(marked(STAND_IN)).toEqual([]);
  });
});

describe('Settings', () => {
  test('has the sections of a System Admin in their order, each at its first page', () => {
    const sections = settingsSections(at(ADMIN, PANEL_SETTINGS));
    expect(sections.map((section) => section.section)).toEqual([...SETTINGS_SECTIONS]);
    expect(sections[0]?.href).toBe(`/admin/seasons/${PLACES.seasonA}`);
    expect(sections.every((section) => !section.current)).toBe(true);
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
    // Before the first season the section leads to the list of them, and says so.
    const none = settingsSections({ ...at(ADMIN, PANEL_SETTINGS), season: undefined });
    expect(none.find((section) => section.section === 'season')).toMatchObject({
      about: t('panel.page.seasons'),
      href: '/admin/seasons',
    });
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
  test('a tab of a place has the place’s name, the calendar its own', () => {
    expect(headingOf(at(ADMIN, '/admin/applications'), 'Applications', undefined)).toBe('People');
    expect(headingOf(at(ADMIN, '/admin/money/expenses'), 'Expenses', undefined)).toBe('Money');
    expect(headingOf(at(ADMIN, '/admin/events'), 'Events', undefined)).toBe(
      t('panel.tab.calendar'),
    );
  });

  test('a page that gave the season’s name, which the frame says, has its own', () => {
    const teams = at(ADMIN, '/admin/seasons/[season]/teams');
    expect(headingOf(teams, 'Example Season', 'Example Season')).toBe('Teams');
    // The season's settings are the page of the season itself.
    const own = at(ADMIN, '/admin/seasons/[season]');
    expect(headingOf(own, 'Example Season', 'Example Season')).toBe('Example Season');
  });

  test('a title of its own, a refusal’s, stands', () => {
    const context = at(ADMIN, '/admin/applications');
    expect(headingOf(context, 'Not found', 'Example Season')).toBe('Not found');
  });
});

// Hardening review H2, P1-18.1: the trail and the link back on a phone lead only to pages the person sees.
// They used to link every page above the page drawn, so a Coordinator of one season was led to the list of
// seasons and a delegate of one permission to pages their delegation does not open, each a refusal.
describe('the trail and the link back', () => {
  test('a page of the frame has no trail, and a link back only inside Settings', () => {
    for (const pattern of [PANEL_HOME, '/admin/applications', '/admin/people']) {
      expect(trailOf(at(ADMIN, pattern), {}), pattern).toEqual([]);
      expect(backOf(at(ADMIN, pattern), {}, undefined), pattern).toBeUndefined();
    }
    expect(trailOf(at(ADMIN, '/admin/audit'), {})).toEqual([]);
    expect(backOf(at(ADMIN, '/admin/audit'), {}, undefined)).toEqual({
      label: 'Settings',
      href: PANEL_SETTINGS,
    });
  });

  test('a page under one is led back to it, by the name of its place', () => {
    const context = at(COORDINATOR_A, '/admin/seasons/[season]/teams/[team]');
    expect(trailOf(context, { '/admin/seasons/[season]/teams/[team]': 'Example Hill' })).toEqual([
      { label: 'Teams', href: `/admin/seasons/${PLACES.seasonA}/teams` },
      { label: 'Example Hill', href: undefined },
    ]);
    expect(backOf(context, {}, undefined)).toEqual({
      label: 'Teams',
      href: `/admin/seasons/${PLACES.seasonA}/teams`,
    });
  });

  test('a stand-in for expenses.enter is led back past the pages of money they do not see', () => {
    const entering = holder('treasurer', { type: 'season', id: PLACES.seasonA }, 'expenses.enter');
    const context = at(entering, '/admin/money/expenses/new');
    for (const crumb of trailOf(context, {})) {
      const place =
        crumb.href === undefined ? undefined : placeOfPath(crumb.href.split('?')[0] ?? '');
      if (place !== undefined) expect(sees(entering, place.pattern, place.params)).toBe(true);
    }
  });

  test('every linked step and every link back is a page the person sees, for every role', () => {
    const refused: string[] = [];
    for (const { name, actor } of everyone()) {
      for (const pattern of Object.keys(PANEL_PAGES)) {
        const context = at(actor, pattern);
        if (!sees(actor, pattern, context.place.params)) continue;
        const links = [...trailOf(context, {}), backOf(context, {}, undefined)];
        for (const link of links) {
          if (link?.href === undefined) continue;
          const place = placeOfPath(link.href.split('?')[0] ?? '');
          if (place === undefined || !sees(actor, place.pattern, place.params)) {
            refused.push(`${name} @ ${pattern}: ${link.href}`);
          }
        }
      }
    }
    expect(refused).toEqual([]);
  });
});

describe('what the panel opens', () => {
  test('is every page of the frame but Today, by its place, and nothing for a role that opens none', () => {
    const groups = directory(at(ADMIN, PANEL_HOME));
    expect(groups.map((group) => group.place)).toEqual([...PANEL_PLACES]);
    expect(groups.flatMap((group) => group.items).map((item) => item.pattern)).not.toContain(
      PANEL_HOME,
    );
    expect(directory(at(persona('account without a role'), PANEL_HOME))).toEqual([]);
  });
});
