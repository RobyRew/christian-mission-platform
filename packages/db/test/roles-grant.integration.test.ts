import { randomUUID } from 'node:crypto';

import { type Actor, ownContext } from '@platform/core/access/authorize';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import {
  changeAssignmentEnd,
  grantRole,
  listAssignments,
  revokeAssignment,
  ROLE_ASSIGNMENT_LOCK,
  RoleError,
} from '../src/roles.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-02.md, acceptance tests 7 to 15 and the part of 21 that concerns granting, changing and
// revoking, with decision 12 (one lock). Written from the contract alone.

const LONG_TIMEOUT = 60_000;
const DAY = 86_400_000;

interface World {
  database: MigratedDatabase;
  pool: pg.Pool;
  ana: string;
  mara: string;
  dan: string;
  sam: string;
  season: string;
  seasonB: string;
  anaRow: string;
  maraRow: string;
  close(): Promise<void>;
}

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function seededAssignment(person: string): string {
  const found = SEED_ASSIGNMENTS.find((each) => each.personId === person);
  if (found === undefined) throw new Error('The seed has no assignment for the person');
  return found.id;
}

/** A database of its own with the seed and a second season. */
async function createWorld(): Promise<World> {
  const database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  const seasonB = randomUUID();
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone) values ($1, 'autumn-camps-2027', $2::jsonb, 'Europe/Madrid')`,
      [seasonB, JSON.stringify({ en: 'Autumn Camps 2027' })],
    );
  });
  const pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
  return {
    database,
    pool,
    ana: seeded('Ana'),
    mara: seeded('Mara'),
    dan: seeded('Dan'),
    sam: seeded('Sam'),
    season: SEED_SEASONS[0]?.id ?? '',
    seasonB,
    anaRow: seededAssignment(seeded('Ana')),
    maraRow: seededAssignment(seeded('Mara')),
    close: async () => {
      await pool.end();
      await database.drop();
    },
  };
}

async function actorOf(world: World, person: string, secondFactor = true): Promise<Actor> {
  const actor = await loadActor(world.pool, person, { secondFactor });
  if (actor === undefined) throw new Error('The test relies on a person who exists');
  return actor;
}

async function addPerson(world: World, givenName: string): Promise<string> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id`,
      [givenName],
    );
    return result.rows[0]?.id ?? '';
  });
}

/** A person who holds a missionary row in the season, so that a granter of that season sees them. */
async function addMissionary(world: World, givenName: string, season: string): Promise<string> {
  const person = await addPerson(world, givenName);
  await withClient(world.database.urls.admin, async (client) => {
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'missionary', 'season', $2)`,
      [person, season],
    );
  });
  return person;
}

interface Row {
  id: string;
  person_id: string;
  role: string;
  scope_type: string;
  season_id: string | null;
  starts_at: Date;
  ends_at: Date | null;
  granted_by: string | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  active: boolean;
  reason: string | null;
}

async function rowsOf(world: World, person: string): Promise<Row[]> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<Row>(
      'select * from role_assignment where person_id = $1 order by created_at, id',
      [person],
    );
    return result.rows;
  });
}

async function rowById(world: World, id: string): Promise<Row> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<Row>('select * from role_assignment where id = $1', [id]);
    const row = result.rows[0];
    if (row === undefined) throw new Error('The row the test relies on is missing');
    return row;
  });
}

interface Audit {
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
  actor_person: string | null;
  actor_system: string | null;
  occurred_at: Date;
}

async function auditOf(world: World, id: string): Promise<Audit[]> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<Audit>(
      `select action, entity, entity_id, fields, actor_person, actor_system, occurred_at
         from audit_event where entity = 'role_assignment' and entity_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

async function counts(world: World): Promise<{ assignments: number; audit: number }> {
  return withClient(world.database.urls.admin, async (client) => {
    const result = await client.query<{ assignments: string; audit: string }>(
      `select (select count(*) from role_assignment) as assignments, (select count(*) from audit_event) as audit`,
    );
    return {
      assignments: Number(result.rows[0]?.assignments),
      audit: Number(result.rows[0]?.audit),
    };
  });
}

/** The rejection of a promise, or a failed test when it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call was not refused');
}

async function expectReason(promise: Promise<unknown>, reason: string): Promise<void> {
  const error = await rejection(promise);
  expect(error).toBeInstanceOf(RoleError);
  expect((error as RoleError).reason).toBe(reason);
}

/** A refusal that writes nothing: no row and no audit entry. */
async function expectRefused(
  world: World,
  promise: () => Promise<unknown>,
  reason: string,
): Promise<void> {
  const before = await counts(world);
  await expectReason(promise(), reason);
  expect(await counts(world)).toEqual(before);
}

async function grant(
  world: World,
  by: Actor,
  request: Partial<Parameters<typeof grantRole>[2]> & { role: string; to: string },
): Promise<{ id: string; active: boolean }> {
  return grantRole(world.pool, by, {
    scope: { type: 'org' },
    secondFactor: true,
    ...request,
  });
}

/** Whether `call` waits for the lock of the assignments while another transaction holds it. */
async function waitsForTheLock(world: World, call: () => Promise<unknown>): Promise<boolean> {
  const holder = new pg.Client({ connectionString: world.database.urls.admin });
  await holder.connect();
  let settled = false;
  let running: Promise<void> | undefined;
  try {
    await holder.query('begin');
    await holder.query('select pg_advisory_xact_lock($1)', [ROLE_ASSIGNMENT_LOCK]);
    running = call().then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    return !settled;
  } finally {
    await holder.query('commit').catch(() => undefined);
    await holder.end();
    if (running !== undefined) await running;
  }
}

let world: World;
let ana: Actor;
let dan: Actor;
let sam: Actor;

beforeAll(async () => {
  world = await createWorld();
  ana = await actorOf(world, world.ana);
  dan = await actorOf(world, world.dan);
  sam = await actorOf(world, world.sam);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.close();
}, LONG_TIMEOUT);

describe('a System Admin grants a Director to a person with a second factor (test 7)', () => {
  let person: string;
  let result: { id: string; active: boolean };

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee7');
    result = await grant(world, ana, { role: 'director', to: person });
  }, LONG_TIMEOUT);

  test('writes one row for the person', async () => {
    expect(await rowsOf(world, person)).toHaveLength(1);
    expect((await rowsOf(world, person))[0]?.id).toBe(result.id);
  });

  test('answers that the assignment is active', () => {
    expect(result.active).toBe(true);
  });

  test('stores the row active', async () => {
    expect((await rowById(world, result.id)).active).toBe(true);
  });

  test('stores the role and the organisation scope', async () => {
    const row = await rowById(world, result.id);
    expect([row.role, row.scope_type, row.season_id]).toEqual(['director', 'org', null]);
  });

  test('stores the granter as granted_by', async () => {
    expect((await rowById(world, result.id)).granted_by).toBe(world.ana);
  });

  test('leaves the row not revoked and without an end', async () => {
    const row = await rowById(world, result.id);
    expect([row.revoked_at, row.revoked_by, row.ends_at]).toEqual([null, null, null]);
  });

  test('starts the row at the moment of the transaction', async () => {
    const row = await rowById(world, result.id);
    const [entry] = await auditOf(world, result.id);
    expect(row.starts_at.getTime()).toBe(entry?.occurred_at.getTime());
    expect(Math.abs(Date.now() - row.starts_at.getTime())).toBeLessThan(120_000);
  });

  test('writes exactly one audit entry for the row', async () => {
    expect(await auditOf(world, result.id)).toHaveLength(1);
  });

  test('gives the entry the action role_assignment.grant', async () => {
    expect((await auditOf(world, result.id))[0]?.action).toBe('role_assignment.grant');
  });

  test('gives the entry the entity role_assignment and the id of the row', async () => {
    const [entry] = await auditOf(world, result.id);
    expect([entry?.entity, entry?.entity_id]).toEqual(['role_assignment', result.id]);
  });

  test('names the fields written, and no others', async () => {
    const [entry] = await auditOf(world, result.id);
    expect([...(entry?.fields ?? [])].sort()).toEqual(
      ['active', 'granted_by', 'person_id', 'role', 'scope_type'].sort(),
    );
  });

  test('records the granter as the actor', async () => {
    const [entry] = await auditOf(world, result.id);
    expect([entry?.actor_person, entry?.actor_system]).toEqual([world.ana, null]);
  });

  test('holds no value of any field in the entry', async () => {
    const [entry] = await auditOf(world, result.id);
    for (const field of entry?.fields ?? []) {
      expect(field).toMatch(/^[a-z_]+$/);
      expect([person, 'director', 'org', world.ana, 'true']).not.toContain(field);
    }
  });

  test('names season_id, ends_at and reason when they are set', async () => {
    const holder = await addMissionary(world, 'Grantee7b', world.season);
    const created = await grant(world, ana, {
      role: 'coordinator',
      scope: { type: 'season', id: world.season },
      to: holder,
      endsAt: new Date(Date.now() + 30 * DAY),
      reason: 'Covers the summer',
    });
    const [entry] = await auditOf(world, created.id);
    expect([...(entry?.fields ?? [])].sort()).toEqual(
      [
        'active',
        'ends_at',
        'granted_by',
        'person_id',
        'reason',
        'role',
        'scope_type',
        'season_id',
      ].sort(),
    );
    expect((entry?.fields ?? []).join(',')).not.toContain('Covers the summer');
  });

  test('stores the end and the reason given', async () => {
    const holder = await addPerson(world, 'Grantee7c');
    const ends = new Date(Date.now() + 10 * DAY);
    const created = await grant(world, ana, {
      role: 'editor',
      to: holder,
      endsAt: ends,
      reason: 'Edits the newsletter',
    });
    const row = await rowById(world, created.id);
    expect(row.ends_at?.getTime()).toBe(ends.getTime());
    expect(row.reason).toBe('Edits the newsletter');
  });
});

describe('a grant to a person without a second factor (test 8)', () => {
  let person: string;
  let result: { id: string; active: boolean };

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee8');
    result = await grant(world, ana, { role: 'director', to: person, secondFactor: false });
  }, LONG_TIMEOUT);

  test('stores the row inactive', async () => {
    expect((await rowById(world, result.id)).active).toBe(false);
  });

  test('answers active: false', () => {
    expect(result.active).toBe(false);
  });

  test('gives no assignment when the actor is read from the rows', async () => {
    const grantee = await actorOf(world, person);
    expect(grantee.assignments).toEqual([]);
  });

  test('writes the audit entry all the same', async () => {
    expect((await auditOf(world, result.id)).map((entry) => entry.action)).toEqual([
      'role_assignment.grant',
    ]);
  });
});

describe('a Coordinator of season A grants (test 9)', () => {
  let person: string;

  beforeAll(async () => {
    person = await addMissionary(world, 'Grantee9', world.season);
  }, LONG_TIMEOUT);

  test('grants a Treasurer of season A', async () => {
    const result = await grant(world, sam, {
      role: 'treasurer',
      scope: { type: 'season', id: world.season },
      to: person,
    });
    const row = await rowById(world, result.id);
    expect([row.role, row.season_id, row.granted_by, row.active]).toEqual([
      'treasurer',
      world.season,
      world.sam,
      true,
    ]);
  });

  test('is refused a Treasurer of season B with not-in-table', async () => {
    await expectRefused(
      world,
      () =>
        grant(world, sam, {
          role: 'treasurer',
          scope: { type: 'season', id: world.seasonB },
          to: person,
        }),
      'not-in-table',
    );
  });

  test('is refused a Coordinator of season A with not-in-table', async () => {
    await expectRefused(
      world,
      () =>
        grant(world, sam, {
          role: 'coordinator',
          scope: { type: 'season', id: world.season },
          to: person,
        }),
      'not-in-table',
    );
  });

  test('is refused an Editor with not-in-table', async () => {
    await expectRefused(
      world,
      () => grant(world, sam, { role: 'editor', to: person }),
      'not-in-table',
    );
  });
});

describe('what nobody is granted (test 10)', () => {
  let person: string;

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee10');
  }, LONG_TIMEOUT);

  test('nobody grants to themselves', async () => {
    await expectRefused(world, () => grant(world, ana, { role: 'editor', to: world.ana }), 'self');
  });

  test('nobody grants an automatic role', async () => {
    await expectRefused(
      world,
      () =>
        grant(world, ana, {
          role: 'missionary',
          scope: { type: 'season', id: world.season },
          to: person,
        }),
      'automatic',
    );
  });

  test('an unknown role is refused', async () => {
    await expectRefused(
      world,
      () => grant(world, ana, { role: 'wizard', to: person }),
      'unknown-role',
    );
  });

  test('a text that is no id is refused as a person', async () => {
    await expectRefused(
      world,
      () => grant(world, ana, { role: 'editor', to: 'not-an-id' }),
      'person',
    );
  });

  test('an id with no person row is refused with person-unknown', async () => {
    await expectRefused(
      world,
      () => grant(world, ana, { role: 'editor', to: randomUUID() }),
      'person-unknown',
    );
  });
});

describe('a second grant of the same role in the same scope (test 11)', () => {
  let person: string;
  let first: { id: string; active: boolean };

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee11');
    first = await grant(world, ana, { role: 'editor', to: person });
  }, LONG_TIMEOUT);

  test('is refused with already-held', async () => {
    await expectRefused(
      world,
      () => grant(world, ana, { role: 'editor', to: person }),
      'already-held',
    );
  });

  test('is refused while the first assignment waits for a second factor', async () => {
    const other = await addPerson(world, 'Grantee11b');
    await grant(world, ana, { role: 'editor', to: other, secondFactor: false });
    await expectRefused(
      world,
      () => grant(world, ana, { role: 'editor', to: other }),
      'already-held',
    );
  });

  test('is accepted after the first assignment is revoked', async () => {
    await revokeAssignment(world.pool, ana, { id: first.id });
    const second = await grant(world, ana, { role: 'editor', to: person });
    expect(second.id).not.toBe(first.id);
    expect((await rowsOf(world, person)).map((row) => row.revoked_at !== null)).toEqual([
      true,
      false,
    ]);
  });
});

describe('a System Admin and their own System Admin assignment (test 12)', () => {
  test('cannot revoke it through the function', async () => {
    await expectRefused(
      world,
      () => revokeAssignment(world.pool, ana, { id: world.anaRow }),
      'self',
    );
  });

  test('cannot shorten it through the function', async () => {
    await expectRefused(
      world,
      () =>
        changeAssignmentEnd(world.pool, ana, {
          id: world.anaRow,
          endsAt: new Date(Date.now() + DAY),
        }),
      'self',
    );
  });

  test('cannot lengthen it through the function', async () => {
    await expectRefused(
      world,
      () => changeAssignmentEnd(world.pool, ana, { id: world.anaRow, endsAt: null }),
      'self',
    );
  });

  test.each([
    ['ends_at', `ends_at = now() + interval '1 day'`],
    ['revoked_at', 'revoked_at = now()'],
  ])('a hand-written update of %s under their own context changes nothing', async (_name, set) => {
    const before = await rowById(world, world.anaRow);
    await withClient(world.database.urls.app, async (client) => {
      try {
        await withContext(client, { actor: ownContext(ana) }, (inside) =>
          inside.query(`update role_assignment set ${set} where id = $1`, [world.anaRow]),
        );
      } catch {
        // A refusal by the trigger is as good as a row left unchanged.
      }
    });
    expect(await rowById(world, world.anaRow)).toEqual(before);
  });
});

describe('the last System Admin (test 13)', () => {
  describe('after one System Admin has revoked the other', () => {
    let local: World;
    let anaActor: Actor;
    let maraActor: Actor;
    let danActor: Actor;

    beforeAll(async () => {
      local = await createWorld();
      anaActor = await actorOf(local, local.ana);
      // Read before the revocation: this actor still carries the assignment the revocation ends.
      maraActor = await actorOf(local, local.mara);
      danActor = await actorOf(local, local.dan);
      await revokeAssignment(local.pool, anaActor, { id: local.maraRow });
    }, LONG_TIMEOUT);

    afterAll(async () => {
      await local.close();
    }, LONG_TIMEOUT);

    test('the revocation of the other is stored', async () => {
      expect((await rowById(local, local.maraRow)).revoked_at).not.toBeNull();
    });

    // Changed after the review: the functions read the granter again under the lock, so the System Admin
    // just revoked is refused as someone who grants nothing, whatever the actor loaded before says.
    test('the remaining one cannot be revoked by the System Admin just revoked', async () => {
      await expectRefused(
        local,
        () => revokeAssignment(local.pool, maraActor, { id: local.anaRow }),
        'not-in-table',
      );
    });

    test('the remaining one cannot be given an end by the System Admin just revoked', async () => {
      await expectRefused(
        local,
        () =>
          changeAssignmentEnd(local.pool, maraActor, {
            id: local.anaRow,
            endsAt: new Date(Date.now() + DAY),
          }),
        'not-in-table',
      );
    });

    // Who can still reach the last one: a System Admin whose own assignment stands and has an end. Theirs
    // does not count as the one that remains, so the last without an end is refused to them.
    test('the remaining one cannot be revoked, nor given an end, by a System Admin whose own assignment has an end', async () => {
      const temporary = await addPerson(local, 'Temporary');
      await withClient(local.database.urls.admin, async (client) => {
        await client.query(
          `insert into role_assignment (person_id, role, scope_type, ends_at)
           values ($1, 'system_admin', 'org', now() + interval '30 days')`,
          [temporary],
        );
      });
      const temporaryActor = await actorOf(local, temporary);
      await expectRefused(
        local,
        () => revokeAssignment(local.pool, temporaryActor, { id: local.anaRow }),
        'last-system-admin',
      );
      await expectRefused(
        local,
        () =>
          changeAssignmentEnd(local.pool, temporaryActor, {
            id: local.anaRow,
            endsAt: new Date(Date.now() + DAY),
          }),
        'last-system-admin',
      );
    });

    test('the remaining one cannot revoke themselves', async () => {
      await expectRefused(
        local,
        () => revokeAssignment(local.pool, anaActor, { id: local.anaRow }),
        'self',
      );
    });

    test('the Director cannot revoke the remaining one', async () => {
      await expectRefused(
        local,
        () => revokeAssignment(local.pool, danActor, { id: local.anaRow }),
        'not-in-table',
      );
    });

    test('the remaining assignment is still standing', async () => {
      const row = await rowById(local, local.anaRow);
      expect([row.revoked_at, row.ends_at, row.active]).toEqual([null, null, true]);
    });
  });

  test(
    'two revocations of each other at once: one succeeds and the other is refused',
    async () => {
      const local = await createWorld();
      const poolOne = createPool(local.database.urls.app, 1);
      const poolTwo = createPool(local.database.urls.app, 1);
      poolOne.on('error', () => undefined);
      poolTwo.on('error', () => undefined);
      try {
        const anaActor = await actorOf(local, local.ana);
        const maraActor = await actorOf(local, local.mara);
        const results = await Promise.allSettled([
          revokeAssignment(poolOne, anaActor, { id: local.maraRow }),
          revokeAssignment(poolTwo, maraActor, { id: local.anaRow }),
        ]);
        const fulfilled = results.filter((each) => each.status === 'fulfilled');
        const rejected = results.filter((each) => each.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        const reason: unknown = rejected[0]?.status === 'rejected' ? rejected[0].reason : undefined;
        expect(reason).toBeInstanceOf(RoleError);
        // Changed after the review: the one that came second was revoked by the first, and is read
        // again under the lock: it is refused as someone who grants nothing.
        expect((reason as RoleError).reason).toBe('not-in-table');
        const standing = await withClient(local.database.urls.admin, async (client) => {
          const result = await client.query<{ count: string }>(
            `select count(*) from role_assignment
            where role = 'system_admin' and revoked_at is null and active`,
          );
          return Number(result.rows[0]?.count);
        });
        expect(standing).toBe(1);
      } finally {
        await poolOne.end();
        await poolTwo.end();
        await local.close();
      }
    },
    LONG_TIMEOUT,
  );
});

describe('a revocation (test 14)', () => {
  let person: string;
  let id: string;

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee14');
    id = (await grant(world, ana, { role: 'editor', to: person })).id;
    await revokeAssignment(world.pool, ana, { id });
  }, LONG_TIMEOUT);

  test('sets revoked_at to the moment of the transaction', async () => {
    const row = await rowById(world, id);
    const entries = await auditOf(world, id);
    expect(row.revoked_at?.getTime()).toBe(entries[1]?.occurred_at.getTime());
  });

  test('sets revoked_by to the revoker', async () => {
    expect((await rowById(world, id)).revoked_by).toBe(world.ana);
  });

  test('keeps the row', async () => {
    expect((await rowsOf(world, person)).map((row) => row.id)).toEqual([id]);
  });

  test('writes role_assignment.revoke naming revoked_at and revoked_by', async () => {
    const entries = await auditOf(world, id);
    const entry = entries.find((each) => each.action === 'role_assignment.revoke');
    expect([...(entry?.fields ?? [])].sort()).toEqual(['revoked_at', 'revoked_by']);
    expect([entry?.entity, entry?.entity_id, entry?.actor_person]).toEqual([
      'role_assignment',
      id,
      world.ana,
    ]);
  });

  test('writes one entry for the revocation', async () => {
    const entries = await auditOf(world, id);
    expect(entries.filter((each) => each.action === 'role_assignment.revoke')).toHaveLength(1);
  });

  test('refuses a second revocation with revoked', async () => {
    await expectRefused(world, () => revokeAssignment(world.pool, ana, { id }), 'revoked');
  });

  test('refuses a change of the end with revoked', async () => {
    await expectRefused(
      world,
      () => changeAssignmentEnd(world.pool, ana, { id, endsAt: new Date(Date.now() + DAY) }),
      'revoked',
    );
  });

  test('refuses a hand-written update of the revoked row, even by a superuser', async () => {
    const error = await withClient(world.database.urls.admin, async (client) => {
      try {
        await client.query(
          `update role_assignment set ends_at = now() + interval '1 day' where id = $1`,
          [id],
        );
      } catch (caught) {
        return caught as { code?: string };
      }
      return undefined;
    });
    expect(error?.code).toBe('23514');
  });

  test('refuses the revocation of an assignment that cannot be found with not-found', async () => {
    await expectRefused(
      world,
      () => revokeAssignment(world.pool, ana, { id: randomUUID() }),
      'not-found',
    );
  });
});

describe('a change of the end (test 15)', () => {
  let id: string;

  beforeAll(async () => {
    const person = await addPerson(world, 'Grantee15');
    id = (await grant(world, ana, { role: 'editor', to: person })).id;
  }, LONG_TIMEOUT);

  test('writes ends_at', async () => {
    const ends = new Date(Date.now() + 20 * DAY);
    await changeAssignmentEnd(world.pool, ana, { id, endsAt: ends });
    expect((await rowById(world, id)).ends_at?.getTime()).toBe(ends.getTime());
  });

  test('writes role_assignment.change_end naming ends_at', async () => {
    const entry = (await auditOf(world, id)).find(
      (each) => each.action === 'role_assignment.change_end',
    );
    expect(entry?.fields).toEqual(['ends_at']);
    expect([entry?.entity, entry?.entity_id, entry?.actor_person]).toEqual([
      'role_assignment',
      id,
      world.ana,
    ]);
  });

  test('takes the end away when given none', async () => {
    await changeAssignmentEnd(world.pool, ana, { id, endsAt: null });
    expect((await rowById(world, id)).ends_at).toBeNull();
  });

  test('refuses an end in the past with end', async () => {
    await expectRefused(
      world,
      () => changeAssignmentEnd(world.pool, ana, { id, endsAt: new Date(Date.now() - DAY) }),
      'end',
    );
  });

  test('refuses an assignment that cannot be found with not-found', async () => {
    await expectRefused(
      world,
      () => changeAssignmentEnd(world.pool, ana, { id: randomUUID(), endsAt: null }),
      'not-found',
    );
  });

  test('refuses a Director changing a System Admin with not-in-table', async () => {
    await expectRefused(
      world,
      () =>
        changeAssignmentEnd(world.pool, dan, {
          id: world.maraRow,
          endsAt: new Date(Date.now() + DAY),
        }),
      'not-in-table',
    );
  });
});

describe('one lock for every change (decision 12)', () => {
  test('a grant waits while the lock is held elsewhere', async () => {
    const person = await addPerson(world, 'Locked1');
    expect(
      await waitsForTheLock(world, () => grant(world, ana, { role: 'editor', to: person })),
    ).toBe(true);
    expect(await rowsOf(world, person)).toHaveLength(1);
  });

  test('a change of the end waits while the lock is held elsewhere', async () => {
    const person = await addPerson(world, 'Locked2');
    const { id } = await grant(world, ana, { role: 'editor', to: person });
    expect(
      await waitsForTheLock(world, () =>
        changeAssignmentEnd(world.pool, ana, { id, endsAt: new Date(Date.now() + DAY) }),
      ),
    ).toBe(true);
    expect((await rowById(world, id)).ends_at).not.toBeNull();
  });

  test('a revocation waits while the lock is held elsewhere', async () => {
    const person = await addPerson(world, 'Locked3');
    const { id } = await grant(world, ana, { role: 'editor', to: person });
    expect(await waitsForTheLock(world, () => revokeAssignment(world.pool, ana, { id }))).toBe(
      true,
    );
    expect((await rowById(world, id)).revoked_at).not.toBeNull();
  });
});

describe('a connection already inside a transaction (test 21)', () => {
  let person: string;
  let target: string;

  beforeAll(async () => {
    person = await addPerson(world, 'Grantee21');
    target = (await grant(world, ana, { role: 'editor', to: await addPerson(world, 'Target21') }))
      .id;
  }, LONG_TIMEOUT);

  const calls: [string, (client: pg.Client) => Promise<unknown>][] = [
    [
      'grantRole',
      (client) =>
        grantRole(client, ana, {
          role: 'editor',
          scope: { type: 'org' },
          to: person,
          secondFactor: true,
        }),
    ],
    [
      'changeAssignmentEnd',
      (client) =>
        changeAssignmentEnd(client, ana, { id: target, endsAt: new Date(Date.now() + DAY) }),
    ],
    ['revokeAssignment', (client) => revokeAssignment(client, ana, { id: target })],
  ];

  test.each(calls)(
    '%s refuses it, writes nothing and leaves the transaction open',
    async (_name, call) => {
      const before = await counts(world);
      const client = new pg.Client({ connectionString: world.database.urls.app });
      await client.connect();
      try {
        await client.query('begin');
        await client.query(`select set_config('probe.mark', 'set', true)`);
        await expect(call(client)).rejects.toThrow();
        const mark = await client.query<{ mark: string }>(
          `select current_setting('probe.mark', true) as mark`,
        );
        expect(mark.rows[0]?.mark).toBe('set');
      } finally {
        await client.query('rollback').catch(() => undefined);
        await client.end();
      }
      expect(await counts(world)).toEqual(before);
    },
  );
});

// Added by the lead with P1-01's region scope (docs/slices/P1-01.md, decision 4): the grant functions store
// a region's assignment in `region_id` and read it back as a region scope.
describe('a grant in a region', () => {
  const east = SEED_REGIONS.find((each) => each.key === 'east')?.id ?? '';
  const west = SEED_REGIONS.find((each) => each.key === 'west')?.id ?? '';
  let person: string;
  let result: { id: string; active: boolean };

  beforeAll(async () => {
    person = await addPerson(world, 'GranteeRegion');
    result = await grant(world, ana, {
      role: 'regional_coordinator',
      to: person,
      scope: { type: 'region', id: east },
    });
  }, LONG_TIMEOUT);

  test('stores the region and no season', async () => {
    const row = (await rowById(world, result.id)) as Row & { region_id: string | null };
    expect([row.role, row.scope_type, row.season_id, row.region_id]).toEqual([
      'regional_coordinator',
      'region',
      null,
      east,
    ]);
  });

  test('names region_id among the fields of its audit entry', async () => {
    const [entry] = await auditOf(world, result.id);
    expect(entry?.fields).toContain('region_id');
    expect(entry?.fields).not.toContain('season_id');
  });

  test('refuses a second grant in the same region with already-held', async () => {
    await expectRefused(
      world,
      () =>
        grant(world, ana, {
          role: 'regional_coordinator',
          to: person,
          scope: { type: 'region', id: east },
        }),
      'already-held',
    );
  });

  test('accepts the same role in another region', async () => {
    const other = await grant(world, ana, {
      role: 'regional_coordinator',
      to: person,
      scope: { type: 'region', id: west },
    });
    const row = (await rowById(world, other.id)) as Row & { region_id: string | null };
    expect(row.region_id).toBe(west);
  });

  test('lists the assignment with its region scope', async () => {
    const views = await listAssignments(world.pool, ana, { include: 'standing' });
    const found = views.find((view) => view.id === result.id);
    expect(found?.scope).toEqual({ type: 'region', id: east });
  });
});
