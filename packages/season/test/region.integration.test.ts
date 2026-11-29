import { type Actor, contextsFor, plainContext } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../../db/src/actor.ts';
import { type Client, createPool, withClient } from '../../db/src/client.ts';
import { withContext } from '../../db/src/context.ts';
import { grantRole, listAssignments } from '../../db/src/roles.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

// docs/slices/P1-01.md, acceptance test 19 (decision 4): a grant of `regional_coordinator` in a region is
// stored by P1-02's functions, `loadActor` reads it as a region scope, and a region assignment without
// `region_id` is refused. Written from the contract alone, on the seed: Ana is a System Admin, who grants a
// Regional Coordinator in a region by the grant table.

const LONG_TIMEOUT = 60_000;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function region(key: string): string {
  const found = SEED_REGIONS.find((each) => each.key === key);
  if (found === undefined) throw new Error(`The seed has no region ${key}`);
  return found.id;
}

const ANA = seeded('Ana');
const EAST = region('east');
const WEST = region('west');
const SEASON = SEED_SEASONS[0]?.id ?? '';

let database: MigratedDatabase;
let pool: pg.Pool;
let ana: Actor;
/** The person the test grants the role to. */
let rina: string;
let grant: { id: string; active: boolean };

async function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function addPerson(givenName: string): Promise<string> {
  return admin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id`,
      [givenName],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
}

async function actorOf(person: string): Promise<Actor> {
  const actor = await loadActor(pool, person, { secondFactor: true });
  if (actor === undefined) throw new Error('The test relies on a person who exists');
  return actor;
}

/** The error a statement ends with, or nothing when it succeeds. */
async function failureOf(
  work: Promise<unknown>,
): Promise<{ code?: unknown; constraint?: unknown }> {
  const error: unknown = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeDefined();
  return error as { code?: unknown; constraint?: unknown };
}

async function assignmentCount(person: string): Promise<number> {
  return admin(async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from role_assignment where person_id = $1`,
      [person],
    );
    return result.rows[0]?.count ?? 0;
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
  ana = await actorOf(ANA);
  rina = await addPerson('Rina');
  grant = await grantRole(pool, ana, {
    role: 'regional_coordinator',
    scope: { type: 'region', id: EAST },
    to: rina,
    secondFactor: true,
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('19. a grant of regional_coordinator in a region', () => {
  test('19: grantRole stores it active, in the region, with no season', async () => {
    expect(grant.active).toBe(true);
    const row = await admin(async (client) => {
      const result = await client.query<{
        person_id: string;
        role: string;
        scope_type: string;
        season_id: string | null;
        region_id: string | null;
        granted_by: string | null;
      }>(
        `select person_id::text as person_id, role, scope_type, season_id::text as season_id,
                region_id::text as region_id, granted_by::text as granted_by
           from role_assignment where id = $1`,
        [grant.id],
      );
      return result.rows[0];
    });
    expect(row).toEqual({
      person_id: rina,
      role: 'regional_coordinator',
      scope_type: 'region',
      season_id: null,
      region_id: EAST,
      granted_by: ANA,
    });
  });

  test('19: listAssignments gives it with its region scope', async () => {
    const views = await listAssignments(pool, ana, { include: 'standing' });
    const view = views.find((each) => each.id === grant.id);
    expect(view?.scope).toEqual({ type: 'region', id: EAST });
    expect(view?.role).toBe('regional_coordinator');
  });

  test('19: loadActor reads it as a region scope', async () => {
    const actor = await actorOf(rina);
    const held = actor.assignments.filter((each) => each.role === 'regional_coordinator');
    expect(held).toHaveLength(1);
    expect(held[0]?.scope).toEqual({ type: 'region', id: EAST });
    expect(held[0]?.staff).toBe(true);
  });

  test('19: the region scope opens that region, and no other place, to the contexts of its permissions', async () => {
    const actor = await actorOf(rina);
    // `events.manage` is the Regional Coordinator's in the scope the role is held in.
    const contexts = contextsFor(actor, 'events.manage');
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.regions).toEqual([EAST]);
    expect(contexts[0]?.seasons).toEqual([]);
    expect(contexts[0]?.permissions).toEqual([]);
  });
});

describe('19. a region assignment without region_id is refused', () => {
  test('19: the table refuses the superuser a region assignment without region_id', async () => {
    const person = await addPerson('Rafe');
    const error = await failureOf(
      admin((client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type) values ($1, 'regional_coordinator', 'region')`,
          [person],
        ),
      ),
    );
    expect(error.code).toBe('23514');
    expect(error.constraint).toBe('role_assignment_scope');
    expect(await assignmentCount(person)).toBe(0);
  });

  test('19: the table refuses the staff application a region assignment without region_id under a granter context', async () => {
    const person = await addPerson('Rory');
    const error = await failureOf(
      withContext(pool, { actor: plainContext(ana, 'roles.assign') }, (client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, granted_by)
           values ($1, 'regional_coordinator', 'region', $2)`,
          [person, ANA],
        ),
      ),
    );
    expect(error.code).toBe('23514');
    expect(error.constraint).toBe('role_assignment_scope');
    expect(await assignmentCount(person)).toBe(0);
  });

  test('19: a region_id is refused on an assignment of the organisation or of a season', async () => {
    const person = await addPerson('Ruth');
    const onOrg = await failureOf(
      admin((client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, region_id) values ($1, 'director', 'org', $2)`,
          [person, EAST],
        ),
      ),
    );
    expect(onOrg.code).toBe('23514');
    expect(onOrg.constraint).toBe('role_assignment_scope');
    const onSeason = await failureOf(
      admin((client) =>
        client.query(
          `insert into role_assignment (person_id, role, scope_type, season_id, region_id)
           values ($1, 'coordinator', 'season', $2, $3)`,
          [person, SEASON, EAST],
        ),
      ),
    );
    expect(onSeason.code).toBe('23514');
    expect(onSeason.constraint).toBe('role_assignment_scope');
    expect(await assignmentCount(person)).toBe(0);
  });

  test('19: the region of a stored assignment does not change, for any role', async () => {
    const error = await failureOf(
      admin((client) =>
        client.query(`update role_assignment set region_id = $2 where id = $1`, [grant.id, WEST]),
      ),
    );
    expect(error.code).toBe('23514');
    expect(error.constraint).toBe('role_assignment_guard');
    const stored = await admin(async (client) => {
      const result = await client.query<{ region_id: string }>(
        `select region_id::text as region_id from role_assignment where id = $1`,
        [grant.id],
      );
      return result.rows[0]?.region_id;
    });
    expect(stored).toBe(EAST);
  });
});
