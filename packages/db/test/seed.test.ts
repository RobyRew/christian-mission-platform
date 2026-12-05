import { isRoleKey, ROLES } from '@platform/core/access/catalogue';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, test } from 'vitest';

import {
  contactRoute,
  person,
  resource,
  resourceItem,
  resourceSeason,
  roleAssignment,
  season,
} from '../src/schema.ts';
import {
  SEED_ASSIGNMENTS,
  SEED_CONTACT_ROUTES,
  SEED_DATA,
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PEOPLE,
  SEED_RESOURCE_ITEMS,
  SEED_RESOURCE_SEASONS,
  SEED_RESOURCES,
  SEED_SEASONS,
  type SeedData,
} from '../src/seed/data.ts';
import { seedIds } from '../src/seed/seed.ts';

// docs/slices/P0-03b.md, acceptance tests 1 to 5. Nothing here connects to a database. Tests 6 to 9, which
// read the tool and the workflow of CI, are in tools/db/seed-local.test.ts.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOCALES = ['en', 'ro', 'es'];
const SOURCES = ['self', 'imported', 'staff'];
const KINDS = ['mission', 'event', 'training'];
const STATES = [
  'draft',
  'announced',
  'registration_open',
  'preparation',
  'in_mission',
  'thanks',
  'archived',
];

/** Whether an optional column of a row holds a value. */
function present<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) throw new Error('The list is empty.');
  return item;
}

/** The `is_translation` function of 0004_base_tables.sql, in TypeScript. */
function isTranslation(value: unknown, longest: number): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  if (!entries.some(([language]) => language === 'en')) return false;
  return entries.every(
    ([language, words]) =>
      LOCALES.includes(language) &&
      typeof words === 'string' &&
      words !== '' &&
      words.length <= longest,
  );
}

const allIds = (data: SeedData): string[] => [
  ...data.people.map((row) => row.id),
  ...data.seasons.map((row) => row.id),
  ...data.assignments.map((row) => row.id),
  ...data.pages.map((row) => row.id),
  ...data.pageRevisions.map((row) => row.id),
  ...data.resources.map((row) => row.id),
];

describe('the ids of the seed', () => {
  test('are UUIDs, each one once across every table', () => {
    const ids = allIds(SEED_DATA);

    expect(ids).toHaveLength(8 + 2 + 4 + 8 + 8 + 5);
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids.map((id) => id.toLowerCase())).size).toBe(ids.length);
  });

  test('are the ones seedIds gives, per table and in the order of the data', () => {
    expect(seedIds(SEED_DATA)).toEqual({
      person: SEED_PEOPLE.map((row) => row.id),
      season: SEED_SEASONS.map((row) => row.id),
      role_assignment: SEED_ASSIGNMENTS.map((row) => row.id),
      page: SEED_PAGES.map((row) => row.id),
      page_revision: SEED_PAGE_REVISIONS.map((row) => row.id),
      person_contact: SEED_PEOPLE.map((row) => row.id),
      notification_pref: [first(SEED_PEOPLE.filter((row) => row.givenName === 'Mara')).id],
      region: SEED_DATA.regions.map((row) => row.id),
      country_region: [...new Set(SEED_DATA.countryRegions.map((row) => row.regionId))],
      season_cost: [first(SEED_SEASONS).id],
      season_state_text: [first(SEED_SEASONS).id],
      season_region_contact: [first(SEED_SEASONS).id],
      resource: SEED_RESOURCES.map((row) => row.id),
      resource_season: [...new Set(SEED_RESOURCE_SEASONS.map((row) => row.resourceId))],
      resource_item: [...new Set(SEED_RESOURCE_ITEMS.map((row) => row.resourceId))],
      contact_route: ['director'],
    });
    expect(SEED_DATA.people).toBe(SEED_PEOPLE);
    expect(SEED_DATA.seasons).toBe(SEED_SEASONS);
    expect(SEED_DATA.assignments).toBe(SEED_ASSIGNMENTS);
    expect(SEED_DATA.pages).toBe(SEED_PAGES);
    expect(SEED_DATA.pageRevisions).toBe(SEED_PAGE_REVISIONS);
    expect(SEED_DATA.resources).toBe(SEED_RESOURCES);
    expect(SEED_DATA.resourceSeasons).toBe(SEED_RESOURCE_SEASONS);
    expect(SEED_DATA.resourceItems).toBe(SEED_RESOURCE_ITEMS);
    expect(SEED_DATA.contactRoutes).toBe(SEED_CONTACT_ROUTES);
  });

  test('are listed in the order of the data for any data, and a table without rows has none', () => {
    const data: SeedData = {
      people: [{ ...first(SEED_PEOPLE) }],
      seasons: [],
      assignments: [],
      pages: [],
      pageRevisions: [{ ...first(SEED_PAGE_REVISIONS) }],
      contacts: [],
      notificationPrefs: [],
      regions: [],
      countryRegions: [],
      seasonCosts: [],
      seasonStateTexts: [],
      seasonContacts: [],
      resources: [],
      resourceSeasons: [],
      resourceItems: [{ ...first(SEED_RESOURCE_ITEMS) }],
      contactRoutes: [],
    };

    expect(seedIds(data)).toEqual({
      person: [first(SEED_PEOPLE).id],
      season: [],
      role_assignment: [],
      page: [],
      page_revision: [first(SEED_PAGE_REVISIONS).id],
      person_contact: [],
      notification_pref: [],
      region: [],
      country_region: [],
      season_cost: [],
      season_state_text: [],
      season_region_contact: [],
      resource: [],
      resource_season: [],
      resource_item: [first(SEED_RESOURCE_ITEMS).resourceId],
      contact_route: [],
    });
  });
});

describe('the rows of the seed against the checks of 0004_base_tables.sql', () => {
  test.each(SEED_PEOPLE.map((row) => [row.givenName, row] as const))('the person %s', (_, row) => {
    expect(row.givenName.length).toBeGreaterThanOrEqual(1);
    expect(row.givenName.length).toBeLessThanOrEqual(100);
    expect(row.familyName.length).toBeGreaterThanOrEqual(1);
    expect(row.familyName.length).toBeLessThanOrEqual(100);
    if (row.country !== undefined && row.country !== null) {
      expect(row.country).toMatch(/^[A-Z]{2}$/);
    }
    if (row.city !== undefined && row.city !== null) {
      expect(row.city.length).toBeLessThanOrEqual(100);
    }
    expect(LOCALES).toContain(row.locale);
    expect(SOURCES).toContain(row.source);
    if (row.accountSub !== undefined && row.accountSub !== null) {
      expect(row.accountSub).not.toBe('');
      expect(row.accountSub.length).toBeLessThanOrEqual(200);
    }
  });

  test('the account ids are unique', () => {
    const subs = SEED_PEOPLE.flatMap((row) => (!present(row.accountSub) ? [] : [row.accountSub]));

    expect(new Set(subs).size).toBe(subs.length);
  });

  test.each(SEED_SEASONS.map((row) => [row.slug, row] as const))('the season %s', (_, row) => {
    expect(row.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(row.slug.length).toBeLessThanOrEqual(60);
    expect(isTranslation(row.name, 200)).toBe(true);
    expect(KINDS).toContain(row.kind);
    expect(STATES).toContain(row.state);
    expect(row.timeZone).not.toBe('');
    expect(row.timeZone.length).toBeLessThanOrEqual(64);
    // ISO dates compare as text.
    if (present(row.registrationOpensOn) && present(row.registrationClosesOn)) {
      expect(row.registrationClosesOn >= row.registrationOpensOn).toBe(true);
    }
    if (present(row.startsOn) && present(row.endsOn)) {
      expect(row.endsOn >= row.startsOn).toBe(true);
    }
    if (present(row.trainingVenue)) expect(row.trainingVenue.length).toBeLessThanOrEqual(200);
    if (present(row.trainingAddress)) expect(row.trainingAddress.length).toBeLessThanOrEqual(300);
  });

  test.each(SEED_ASSIGNMENTS.map((row) => [row.id, row] as const))(
    'the role assignment %s',
    (_, row) => {
      expect(row.role).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(row.role.length).toBeLessThanOrEqual(60);
      expect(['org', 'season']).toContain(row.scopeType);
      expect(row.scopeType === 'season').toBe(present(row.seasonId));
      if (present(row.reason)) expect(row.reason.length).toBeLessThanOrEqual(500);
      if (present(row.endsAt) && present(row.startsAt)) {
        expect(new Date(row.endsAt).getTime()).toBeGreaterThan(new Date(row.startsAt).getTime());
      }
    },
  );

  test('the check function itself refuses what the database refuses', () => {
    expect(isTranslation({ ro: 'x' }, 200)).toBe(false);
    expect(isTranslation({ en: 'x', fr: 'y' }, 200)).toBe(false);
    expect(isTranslation({ en: '' }, 200)).toBe(false);
    expect(isTranslation({ en: 'x'.repeat(201) }, 200)).toBe(false);
    expect(isTranslation({ en: 'x', ro: 'y', es: 'z' }, 200)).toBe(true);
  });
});

describe('the people of the seed', () => {
  test('all have the family name Example', () => {
    expect(SEED_PEOPLE).toHaveLength(8);
    for (const row of SEED_PEOPLE) expect(row.familyName).toBe('Example');
  });

  test('set no field that is not a column of their table', () => {
    const columns = {
      person: Object.keys(getTableColumns(person)),
      season: Object.keys(getTableColumns(season)),
      assignment: Object.keys(getTableColumns(roleAssignment)),
    };

    for (const row of SEED_PEOPLE) {
      for (const key of Object.keys(row)) expect(columns.person).toContain(key);
    }
    for (const row of SEED_SEASONS) {
      for (const key of Object.keys(row)) expect(columns.season).toContain(key);
    }
    for (const row of SEED_ASSIGNMENTS) {
      for (const key of Object.keys(row)) expect(columns.assignment).toContain(key);
    }
  });

  test('leave the timestamps to the defaults of the table', () => {
    for (const row of [...SEED_PEOPLE, ...SEED_SEASONS]) {
      expect(row).not.toHaveProperty('createdAt');
      expect(row).not.toHaveProperty('updatedAt');
    }
    for (const row of SEED_SEASONS) expect(row).not.toHaveProperty('startsAt');
    for (const row of SEED_ASSIGNMENTS) expect(row).not.toHaveProperty('createdAt');
  });

  test('are each at least 18 years old on the day the seeded season starts', () => {
    const startsOn = first(SEED_SEASONS).startsOn;
    if (!present(startsOn)) throw new Error('The seeded season has no start.');

    for (const row of SEED_PEOPLE) {
      if (!present(row.birthDate)) throw new Error(`${row.givenName} has no birth date.`);
      const [year, rest] = [row.birthDate.slice(0, 4), row.birthDate.slice(4)];
      const eighteenth = `${String(Number(year) + 18)}${rest}`;
      expect(eighteenth <= startsOn, `${row.givenName} is under 18 on ${startsOn}`).toBe(true);
    }
  });
});

describe('the season of the seed', () => {
  const row = first(SEED_SEASONS);

  test('has its name in English, Romanian and Spanish', () => {
    expect(Object.keys(row.name).sort()).toEqual(['en', 'es', 'ro']);
    for (const text of Object.values(row.name)) expect(text).not.toBe('');
  });

  test('has a training venue, address and hour', () => {
    for (const value of [row.trainingVenue, row.trainingAddress, row.trainingHour]) {
      expect(value).toEqual(expect.any(String));
      expect(value).not.toBe('');
    }
  });

  test('has its training day before the start and its evaluation day after the end', () => {
    if (!present(row.trainingDay) || !present(row.startsOn)) throw new Error('Dates are missing.');
    if (!present(row.endsOn) || !present(row.evaluationDay)) throw new Error('Dates are missing.');

    expect(row.trainingDay < row.startsOn).toBe(true);
    expect(row.evaluationDay > row.endsOn).toBe(true);
  });
});

describe('the role assignments of the seed', () => {
  const seasonId = first(SEED_SEASONS).id;

  test('are the four the decision A-09 names', () => {
    const summary = SEED_ASSIGNMENTS.map((row) => ({
      role: row.role,
      scopeType: row.scopeType,
      seasonId: row.seasonId ?? null,
    })).sort((a, b) => a.role.localeCompare(b.role));

    expect(summary).toEqual([
      { role: 'coordinator', scopeType: 'season', seasonId },
      { role: 'director', scopeType: 'org', seasonId: null },
      { role: 'system_admin', scopeType: 'org', seasonId: null },
      { role: 'system_admin', scopeType: 'org', seasonId: null },
    ]);
  });

  test('each name a person of the seed, no person holds two, and four people hold none', () => {
    const people = new Set(SEED_PEOPLE.map((row) => row.id));
    const holders = SEED_ASSIGNMENTS.map((row) => row.personId);

    for (const holder of holders) expect(people.has(holder)).toBe(true);
    expect(new Set(holders).size).toBe(holders.length);
    expect(SEED_PEOPLE.filter((row) => !holders.includes(row.id))).toHaveLength(4);
  });

  test('are of roles of the catalogue, each in a kind of scope its role is held in', () => {
    for (const row of SEED_ASSIGNMENTS) {
      expect(isRoleKey(row.role), row.role).toBe(true);
      if (!isRoleKey(row.role)) continue;
      expect(ROLES[row.role].scopes as readonly string[], row.role).toContain(row.scopeType);
    }
  });

  test('carry the reason of the demo and no grantor, delegation, end or revocation', () => {
    for (const row of SEED_ASSIGNMENTS) {
      expect(row.reason).toBe('Seeded demo organisation');
      expect(row.active).toBe(true);
      expect(row.grantedBy ?? null).toBeNull();
      expect(row.delegatedFrom ?? null).toBeNull();
      expect(row.endsAt ?? null).toBeNull();
      expect(row.revokedAt ?? null).toBeNull();
    }
  });
});

describe('the seasons of the seed', () => {
  test('are the featured season first and the archived summer before it, not featured', () => {
    expect(SEED_SEASONS.map((row) => [row.slug, row.state, row.featured])).toEqual([
      ['summer-camps-2027', 'registration_open', true],
      ['summer-camps-2025', 'archived', false],
    ]);
    const past = SEED_SEASONS[1];
    expect(Object.keys(past?.name ?? {}).sort()).toEqual(['en', 'ro']);
  });
});

describe('the resources of the seed (docs/slices/P1-08.md, "The seed")', () => {
  const KIND_ORDER = ['lesson', 'song', 'planning', 'game'];
  const seasonIds = new Set(SEED_SEASONS.map((row) => row.id));
  const resourceIds = new Set(SEED_RESOURCES.map((row) => row.id));

  test('are five, with the kinds and the places the migration allows, one place each in its kind', () => {
    expect(SEED_RESOURCES.map((row) => row.kind)).toEqual([
      'lesson',
      'song',
      'planning',
      'game',
      'game',
    ]);
    for (const row of SEED_RESOURCES) {
      expect(KIND_ORDER).toContain(row.kind);
      expect(row.position).toBeGreaterThanOrEqual(1);
      expect(isTranslation(row.title, 120)).toBe(true);
      if (present(row.description)) expect(isTranslation(row.description, 600)).toBe(true);
    }
    const places = SEED_RESOURCES.map((row) => `${row.kind}:${String(row.position)}`);
    expect(new Set(places).size).toBe(places.length);
  });

  test('have Romanian or Spanish in some titles and not in others', () => {
    const translated = SEED_RESOURCES.filter((row) => Object.keys(row.title).length > 1);
    expect(translated.length).toBeGreaterThan(0);
    expect(translated.length).toBeLessThan(SEED_RESOURCES.length);
  });

  test('are tagged with seasons of the seed and have items that are links to example.org only', () => {
    for (const row of SEED_RESOURCE_SEASONS) {
      expect(resourceIds.has(row.resourceId)).toBe(true);
      expect(seasonIds.has(row.seasonId)).toBe(true);
    }
    const keys = SEED_RESOURCE_ITEMS.map((row) => `${row.resourceId}:${row.locale}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const row of SEED_RESOURCE_ITEMS) {
      expect(resourceIds.has(row.resourceId)).toBe(true);
      expect(LOCALES).toContain(row.locale);
      expect(row.assetId ?? null).toBeNull();
      expect(row.url).toMatch(/^https:\/\/example\.org\/[a-z0-9/-]+$/);
    }
  });

  test('when published, each have an item, as the visibility rule of 0017_resources.sql asks', () => {
    for (const row of SEED_RESOURCES.filter((each) => present(each.publishedAt))) {
      expect(SEED_RESOURCE_ITEMS.some((item) => item.resourceId === row.id)).toBe(true);
    }
  });

  test('set no field that is not a column of their table, and leave the timestamps to the table', () => {
    const tables = [
      [SEED_RESOURCES, Object.keys(getTableColumns(resource))],
      [SEED_RESOURCE_SEASONS, Object.keys(getTableColumns(resourceSeason))],
      [SEED_RESOURCE_ITEMS, Object.keys(getTableColumns(resourceItem))],
      [SEED_CONTACT_ROUTES, Object.keys(getTableColumns(contactRoute))],
    ] as const;
    for (const [rows, columns] of tables) {
      for (const row of rows) {
        for (const key of Object.keys(row)) expect(columns).toContain(key);
        expect(row).not.toHaveProperty('createdAt');
        expect(row).not.toHaveProperty('updatedAt');
      }
    }
  });
});

describe('the route of the contact form the seed adds (docs/slices/P1-09.md, decision 20)', () => {
  test('is director, listed, addressed to the role director, with words in the three languages', () => {
    expect(SEED_CONTACT_ROUTES).toHaveLength(1);
    const [route] = SEED_CONTACT_ROUTES;
    expect(route).toMatchObject({
      key: 'director',
      addressedRole: 'director',
      listed: true,
      position: 1,
    });
    expect(route?.addressedPerson ?? null).toBeNull();
    expect(Object.keys(route?.label ?? {}).sort()).toEqual(['en', 'es', 'ro']);
    expect(route?.key).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
    expect(isTranslation(route?.label, 60)).toBe(true);
    expect(isRoleKey(String(route?.addressedRole))).toBe(true);
  });
});
