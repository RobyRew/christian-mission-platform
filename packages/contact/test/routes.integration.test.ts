/**
 * Acceptance test 16 of docs/slices/P1-09.md, part 1: the routing list (decisions 3, 4 and 18; "As built:
 * part 1" 9). `saveRoute` refuses an addressee who holds no way to `inbox.manage`, listing `location`, a
 * new route's label without English, a stale version and a context that does not hold `inbox.manage`
 * plainly; `contact_inbox_people()` names nobody outside an inbox context. The database is this file's own;
 * people and assignments are written through the superuser.
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type ActorContext, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { inboxPeople } from '../src/inbox.ts';
import {
  listRoutes,
  removeRoute,
  routeRoles,
  type Route,
  RouteError,
  saveRoute,
} from '../src/routes.ts';

const LONG_TIMEOUT = 60_000;

const SEASON = '5eed0109-0000-4000-8000-000000000411';

const PEOPLE = {
  director: '5eed0109-0000-4000-8000-000000000401',
  coordinator: '5eed0109-0000-4000-8000-000000000402',
  treasurer: '5eed0109-0000-4000-8000-000000000403',
  missionary: '5eed0109-0000-4000-8000-000000000404',
  nobody: '5eed0109-0000-4000-8000-000000000405',
  revoked: '5eed0109-0000-4000-8000-000000000406',
  seasonCoordinator: '5eed0109-0000-4000-8000-000000000407',
} as const;

/** The names given to the people, in the order `contact_inbox_people()` sorts them. */
const NAMES: Readonly<Record<keyof typeof PEOPLE, [string, string]>> = {
  director: ['Doina', 'Examplea'],
  coordinator: ['Costin', 'Exampleb'],
  treasurer: ['Toma', 'Examplec'],
  missionary: ['Mara', 'Exampled'],
  nobody: ['Nelu', 'Examplee'],
  revoked: ['Radu', 'Examplef'],
  seasonCoordinator: ['Sorin', 'Exampleg'],
};

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

async function admin<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<pg.QueryResult<T>> {
  return withClient(db().urls.admin, (client) => client.query<T>(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  await admin(
    `insert into season (id, slug, name, time_zone) values
       ($1, 'example-routes-season', '{"en": "Example Routes Season"}', 'Europe/Bucharest')`,
    [SEASON],
  );
  for (const [key, id] of Object.entries(PEOPLE) as [keyof typeof PEOPLE, string][]) {
    const [given, family] = NAMES[key];
    await admin(
      `insert into person (id, given_name, family_name, source) values ($1, $2, $3, 'staff')`,
      [id, given, family],
    );
  }
  await admin(
    `insert into role_assignment (person_id, role, scope_type) values
       ($1, 'director', 'org'), ($2, 'coordinator', 'org'), ($3, 'treasurer', 'org')`,
    [PEOPLE.director, PEOPLE.coordinator, PEOPLE.treasurer],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, season_id) values
       ($1, 'missionary', 'season', $3), ($2, 'coordinator', 'season', $3)`,
    [PEOPLE.missionary, PEOPLE.seasonCoordinator, SEASON],
  );
  await admin(
    `insert into role_assignment (person_id, role, scope_type, revoked_at)
     values ($1, 'coordinator', 'org', now() - interval '1 hour')`,
    [PEOPLE.revoked],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function actor(person: string, changes: Partial<ActorContext> = {}): ActorContext {
  return {
    person,
    purpose: 'inbox.manage',
    permissions: ['inbox.manage'],
    regions: [],
    seasons: [],
    teams: [],
    ...changes,
  };
}

const directorContext = (): ActorContext => actor(PEOPLE.director);

async function asDirector<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(app(), { actor: directorContext() }, work);
}

interface StoredRoute {
  key: string;
  label: Record<string, string> | null;
  addressed_person: string | null;
  addressed_role: string | null;
  listed: boolean;
  position: number;
  built_in: boolean;
  version: number;
  updated_by: string | null;
}

async function storedRoute(key: string): Promise<StoredRoute | undefined> {
  const found = await admin<StoredRoute>(
    `select key, label, addressed_person, addressed_role, listed, position, built_in, version, updated_by
       from contact_route where key = $1`,
    [key],
  );
  return found.rows[0];
}

async function auditMark(): Promise<string> {
  const found = await admin<{ mark: string }>(
    'select coalesce(max(id), 0)::text as mark from audit_event',
  );
  return found.rows[0]?.mark ?? '0';
}

async function auditSince(
  mark: string,
): Promise<{ action: string; actor_person: string | null; fields: string[] }[]> {
  const found = await admin<{ action: string; actor_person: string | null; fields: string[] }>(
    'select action, actor_person, fields from audit_event where id > $1 order by id',
    [mark],
  );
  return found.rows;
}

type RouteInput = Parameters<typeof saveRoute>[1];

function newRoute(changes: Partial<RouteInput> = {}): RouteInput {
  return {
    key: 'families',
    label: { en: 'Families', ro: 'Familii', es: 'Familias' },
    addressedPerson: null,
    addressedRole: 'coordinator',
    listed: true,
    position: 4,
    ...changes,
  };
}

/** A save refused: the error, and no row written and no entry recorded. */
async function expectSaveRefused(
  input: RouteInput,
  context: ActorContext = directorContext(),
): Promise<void> {
  const before = await storedRoute(input.key);
  const mark = await auditMark();
  await rejection(withContext(app(), { actor: context }, (client) => saveRoute(client, input)));
  expect(await storedRoute(input.key)).toEqual(before);
  expect(await auditSince(mark)).toEqual([]);
}

describe('test 16: saveRoute and removeRoute', () => {
  test(
    'saves a new route to a role that holds inbox.manage, with one audit entry, and lists it',
    async () => {
      const mark = await auditMark();
      const saved: Route = await asDirector((client) =>
        saveRoute(client, newRoute({ key: 'families_role' })),
      );

      expect(saved).toMatchObject({
        key: 'families_role',
        label: { en: 'Families', ro: 'Familii', es: 'Familias' },
        addressedPerson: null,
        addressedRole: 'coordinator',
        listed: true,
        position: 4,
        builtIn: false,
        version: 1,
      });
      expect(await storedRoute('families_role')).toMatchObject({
        addressed_role: 'coordinator',
        built_in: false,
        updated_by: PEOPLE.director,
      });
      const entries = await auditSince(mark);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.actor_person).toBe(PEOPLE.director);
      expect(JSON.stringify(entries)).not.toContain('Familii');

      const listed = await asDirector((client) => listRoutes(client));
      expect(listed.map((route) => route.key)).toEqual(
        expect.arrayContaining(['general', 'location', 'families_role']),
      );
      expect(listed.find((route) => route.key === 'general')).toMatchObject({
        label: null,
        addressedRole: 'coordinator',
        listed: true,
        builtIn: true,
      });
      expect(listed.find((route) => route.key === 'location')).toMatchObject({
        listed: false,
        builtIn: true,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'saves a route to a person who holds inbox.manage in some way, plainly or under addressed_to_actor',
    async () => {
      await asDirector((client) =>
        saveRoute(
          client,
          newRoute({
            key: 'to_coordinator',
            addressedPerson: PEOPLE.coordinator,
            addressedRole: null,
          }),
        ),
      );
      await asDirector((client) =>
        saveRoute(
          client,
          newRoute({ key: 'to_treasurer', addressedPerson: PEOPLE.treasurer, addressedRole: null }),
        ),
      );
      await asDirector((client) =>
        saveRoute(client, newRoute({ key: 'to_treasury', addressedRole: 'treasurer' })),
      );
      expect((await storedRoute('to_coordinator'))?.addressed_person).toBe(PEOPLE.coordinator);
      expect((await storedRoute('to_treasurer'))?.addressed_person).toBe(PEOPLE.treasurer);
      expect((await storedRoute('to_treasury'))?.addressed_role).toBe('treasurer');
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an addressee who holds no way to inbox.manage: a role, a person of such a role, a person with none, one whose role was revoked',
    async () => {
      await expectSaveRefused(newRoute({ key: 'to_missionaries', addressedRole: 'missionary' }));
      for (const person of [PEOPLE.missionary, PEOPLE.nobody, PEOPLE.revoked]) {
        await expectSaveRefused(
          newRoute({ key: 'to_someone', addressedPerson: person, addressedRole: null }),
        );
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a Coordinator of one season as a route’s person, and takes a Coordinator of the organisation',
    async () => {
      // A Coordinator of one season holds inbox.manage for that season, and the inbox has none (ruling 15).
      const error = await rejection(
        asDirector((client) =>
          saveRoute(
            client,
            newRoute({
              key: 'to_season_coordinator',
              addressedPerson: PEOPLE.seasonCoordinator,
              addressedRole: null,
            }),
          ),
        ),
      );
      expect(error).toBeInstanceOf(RouteError);
      expect((error as RouteError).reason).toBe('addressee');
      expect(await storedRoute('to_season_coordinator')).toBeUndefined();

      await asDirector((client) =>
        saveRoute(
          client,
          newRoute({
            key: 'to_org_coordinator',
            addressedPerson: PEOPLE.coordinator,
            addressedRole: null,
          }),
        ),
      );
      expect((await storedRoute('to_org_coordinator'))?.addressed_person).toBe(PEOPLE.coordinator);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses unlisting general as unlisted, and leaves it listed',
    async () => {
      const general = await storedRoute('general');
      if (general === undefined) throw new Error('The route general is missing.');
      const input: RouteInput = {
        key: 'general',
        label: null,
        addressedPerson: null,
        addressedRole: general.addressed_role,
        listed: false,
        position: general.position,
        expected: general.version,
      };
      await expectSaveRefused(input);
      const error = await rejection(asDirector((client) => saveRoute(client, input)));
      expect(error).toBeInstanceOf(RouteError);
      expect((error as RouteError).reason).toBe('unlisted');
      expect(await storedRoute('general')).toEqual(general);
    },
    LONG_TIMEOUT,
  );

  test(
    'the table refuses unlisting general for every role that can write it',
    async () => {
      const general = await storedRoute('general');
      if (general === undefined) throw new Error('The route general is missing.');
      const unlist = 'update contact_route set listed = false where key = $1';
      // app_rw holds the update of the column; the owner and the superuser are held by the check alone.
      for (const url of [db().urls.app, db().urls.migrator, db().urls.admin]) {
        const error = await rejection(
          withClient(url, (client) => client.query(unlist, ['general'])),
        );
        expect(error).toMatchObject({ code: '23514', constraint: 'contact_route_general' });
      }
      expect(await storedRoute('general')).toEqual(general);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses listing location, and leaves it unlisted',
    async () => {
      const location = await storedRoute('location');
      if (location === undefined) throw new Error('The route location is missing.');
      await expectSaveRefused({
        key: 'location',
        label: null,
        addressedPerson: null,
        addressedRole: 'coordinator',
        listed: true,
        position: 0,
        expected: location.version,
      });
      expect((await storedRoute('location'))?.listed).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a label without English for a new route, and a new route without a label',
    async () => {
      await expectSaveRefused(
        newRoute({
          key: 'no_english',
          // Out of the type on purpose: what a form post could carry before it is checked.
          label: { ro: 'Fără engleză', es: 'Sin inglés' } as unknown as RouteInput['label'],
        }),
      );
      await expectSaveRefused(newRoute({ key: 'no_label', label: null }));
    },
    LONG_TIMEOUT,
  );

  test(
    "a built-in route's label may be null, and its addressee may change to another reader",
    async () => {
      const general = await storedRoute('general');
      if (general === undefined) throw new Error('The route general is missing.');
      const saved = await asDirector((client) =>
        saveRoute(client, {
          key: 'general',
          label: null,
          addressedPerson: null,
          addressedRole: 'director',
          listed: true,
          position: 0,
          expected: general.version,
        }),
      );
      expect(saved).toMatchObject({ key: 'general', addressedRole: 'director', builtIn: true });
      expect(await storedRoute('general')).toMatchObject({
        addressed_role: 'director',
        version: general.version + 1,
      });
      await asDirector((client) =>
        saveRoute(client, {
          key: 'general',
          label: null,
          addressedPerson: null,
          addressedRole: 'coordinator',
          listed: true,
          position: 0,
          expected: general.version + 1,
        }),
      );
      expect((await storedRoute('general'))?.addressed_role).toBe('coordinator');
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a stale version of a saved route',
    async () => {
      await asDirector((client) => saveRoute(client, newRoute({ key: 'stale_route' })));
      await asDirector((client) =>
        saveRoute(client, newRoute({ key: 'stale_route', position: 5, expected: 1 })),
      );
      expect(await storedRoute('stale_route')).toMatchObject({ position: 5, version: 2 });
      await expectSaveRefused(newRoute({ key: 'stale_route', position: 6, expected: 1 }));
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a context that holds inbox.manage only under addressed_to_actor, or not at all',
    async () => {
      await expectSaveRefused(
        newRoute({ key: 'by_treasurer' }),
        actor(PEOPLE.treasurer, { conditions: ['addressed_to_actor'] }),
      );
      await expectSaveRefused(
        newRoute({ key: 'by_missionary' }),
        actor(PEOPLE.missionary, { purpose: undefined, permissions: [] }),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'removeRoute removes a route that is not built in with one entry, and refuses a built-in one and a stale version',
    async () => {
      await asDirector((client) => saveRoute(client, newRoute({ key: 'removable' })));
      await rejection(
        asDirector((client) => removeRoute(client, { key: 'removable', expected: 7 })),
      );
      expect(await storedRoute('removable')).toBeDefined();

      const mark = await auditMark();
      await asDirector((client) => removeRoute(client, { key: 'removable', expected: 1 }));
      expect(await storedRoute('removable')).toBeUndefined();
      expect(await auditSince(mark)).toHaveLength(1);

      const general = await storedRoute('general');
      if (general === undefined) throw new Error('The route general is missing.');
      await rejection(
        asDirector((client) => removeRoute(client, { key: 'general', expected: general.version })),
      );
      expect(await storedRoute('general')).toEqual(general);

      await asDirector((client) => saveRoute(client, newRoute({ key: 'kept_route' })));
      await rejection(
        withContext(
          app(),
          { actor: actor(PEOPLE.treasurer, { conditions: ['addressed_to_actor'] }) },
          (client) => removeRoute(client, { key: 'kept_route', expected: 1 }),
        ),
      );
      expect(await storedRoute('kept_route')).toBeDefined();
    },
    LONG_TIMEOUT,
  );
});

describe('routeRoles (part 2)', () => {
  test(
    'names each role role_permission gives inbox.manage, once, whatever its conditions',
    async () => {
      expect(await asDirector((client) => routeRoles(client))).toEqual([
        'coordinator',
        'director',
        'regional_coordinator',
        'system_admin',
        'treasurer',
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('test 16: contact_inbox_people()', () => {
  const READERS = [
    { person: PEOPLE.director, givenName: 'Doina', familyName: 'Examplea' },
    { person: PEOPLE.coordinator, givenName: 'Costin', familyName: 'Exampleb' },
    { person: PEOPLE.treasurer, givenName: 'Toma', familyName: 'Examplec' },
  ];

  test(
    'inside an inbox context names the people with a live assignment of a role that holds inbox.manage',
    async () => {
      expect(await asDirector((client) => inboxPeople(client))).toEqual(READERS);
      expect(
        await withContext(
          app(),
          { actor: actor(PEOPLE.treasurer, { conditions: ['addressed_to_actor'] }) },
          (client) => inboxPeople(client),
        ),
      ).toEqual(READERS);
    },
    LONG_TIMEOUT,
  );

  test(
    'a read that gave somebody is one record of access, with its reader and the number of people; one that gave nobody leaves none',
    async () => {
      // docs/slices/P1-09.md, "As built: part 1", 10.
      const recorded = async (work: () => Promise<unknown>): Promise<unknown[]> => {
        const before = await admin<{ mark: string }>(
          'select coalesce(max(id), 0)::text as mark from data_access_event',
        );
        await work();
        const found = await admin(
          `select actor_person, kind, subject, row_count from data_access_event
            where id > $1 order by id`,
          [before.rows[0]?.mark ?? '0'],
        );
        return found.rows;
      };
      expect(await recorded(() => asDirector((client) => inboxPeople(client)))).toEqual([
        {
          actor_person: PEOPLE.director,
          kind: 'read',
          subject: 'contact_inbox_people',
          row_count: READERS.length,
        },
      ]);
      expect(
        await recorded(() =>
          withContext(
            app(),
            { actor: actor(PEOPLE.missionary, { purpose: undefined, permissions: [] }) },
            (client) => inboxPeople(client),
          ),
        ),
      ).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'returns nobody outside an inbox context',
    async () => {
      expect(
        await withContext(
          app(),
          { actor: actor(PEOPLE.missionary, { purpose: undefined, permissions: [] }) },
          (client) => inboxPeople(client),
        ),
      ).toEqual([]);
      expect(
        await withContext(
          app(),
          { actor: actor(PEOPLE.director, { conditions: ['own_region_only'] }) },
          (client) => inboxPeople(client),
        ),
      ).toEqual([]);
      expect(
        await withContext(app(), { system: 'contact-alert' }, (client) => inboxPeople(client)),
      ).toEqual([]);
      // No context at all: the function itself, as app_rw.
      await withClient(db().urls.app, async (client) => {
        expect(await inboxPeople(client)).toEqual([]);
        const raw = await client.query('select * from contact_inbox_people()');
        expect(raw.rows).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );
});
