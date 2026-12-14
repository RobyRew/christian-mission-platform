import { randomUUID } from 'node:crypto';

import {
  type Actor,
  type Assignment,
  contextsFor,
  type HeldGrant,
} from '@platform/core/access/authorize';
import { PERMISSION_KEYS } from '@platform/core/access/catalogue';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { findPerson, loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-02c.md, acceptance tests 21 to 23 (decision 13): the actor read from the rows of the
// database, and the context it gives a transaction. Each test file works in a database of its own.

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let season: string;
/** A person added by the test, with one row of each kind. */
let mixed: string;
/** A seeded person with no role assignment. */
let unassigned: string;
/** A person added by the test who holds a role that is not a staff role. */
let missionary: string;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = SEED_SEASONS[0]?.id ?? '';
  unassigned = seeded('Grace');
  await withClient(database.urls.admin, async (client) => {
    const people = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Rowan', 'Example', 'staff') returning id`,
    );
    mixed = people.rows[0]?.id ?? '';
    // One row for each way a row can fail to count, and one that counts, all of the same person.
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, ends_at, revoked_at, active) values
         ($1, 'treasurer', 'org', null, now() - interval '1 day', null, null, true),
         ($1, 'editor', 'org', null, now() - interval '1 day', null, now() - interval '1 hour', true),
         ($1, 'director', 'org', null, now() - interval '3 days', now() - interval '1 day', null, true),
         ($1, 'coordinator', 'season', $2, now() + interval '1 day', null, null, true),
         ($1, 'system_admin', 'org', null, now() - interval '1 day', null, null, false)`,
      [mixed, season],
    );
    const others = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Robin', 'Example', 'staff') returning id`,
    );
    missionary = others.rows[0]?.id ?? '';
    await client.query(
      `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'missionary', 'season', $2)`,
      [missionary, season],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** What the rows give for a person, read as the superuser and with the database's moment in the filter. */
async function expectedAssignments(person: string): Promise<Assignment[]> {
  return withClient(database.urls.admin, async (client) => {
    const rows = await client.query<{
      role: string;
      scope_type: string;
      season_id: string | null;
      staff: boolean;
      permission: string | null;
    }>(
      `select a.role, a.scope_type, a.season_id, r.staff, a.permission
         from role_assignment a join role r on r.key = a.role
        where a.person_id = $1 and a.active and a.revoked_at is null
          and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())`,
      [person],
    );
    const assignments: Assignment[] = [];
    for (const row of rows.rows) {
      const grants = await client.query<{
        permission: string;
        conditions: string[];
        reach: string;
      }>(
        // A delegation of one permission gives that permission alone (docs/slices/P2-11.md).
        `select permission, conditions, reach from role_permission
          where role = $1 and ($2::text is null or permission = $2)`,
        [row.role, row.permission],
      );
      assignments.push({
        role: row.role,
        staff: row.staff,
        scope:
          row.scope_type === 'org' || row.season_id === null
            ? { type: 'org' }
            : { type: 'season', id: row.season_id },
        grants: grants.rows.map(
          (grant) =>
            ({
              permission: grant.permission,
              conditions: grant.conditions,
              reach: grant.reach,
            }) as HeldGrant,
        ),
        // A delegation carries its one permission, so the grant table never reads it as its role (H1, P2-11).
        ...(row.permission === null ? {} : { delegated: row.permission }),
      });
    }
    return assignments;
  });
}

/** The same assignments in an order and with grants in an order that do not depend on how they were read. */
function normalised(assignments: readonly Assignment[]): unknown[] {
  return assignments
    .map((assignment) => ({
      ...assignment,
      grants: assignment.grants
        .map((grant) => ({ ...grant, conditions: [...grant.conditions].sort() }))
        .sort((one, other) => one.permission.localeCompare(other.permission)),
    }))
    .sort((one, other) => one.role.localeCompare(other.role));
}

describe('findPerson', () => {
  test('gives the id of a seeded person, in lower case, for their account', async () => {
    const found = await withClient(database.urls.app, (client) => findPerson(client, 'user-ana'));
    expect(found).toBe(seeded('Ana'));
    expect(found).toBe(found?.toLowerCase());
    expect(await withClient(database.urls.app, (client) => findPerson(client, 'user-sam'))).toBe(
      seeded('Sam'),
    );
  });

  test.each(['user-nobody', '', 'user-%', 'USER-ANA'])('gives nothing for %j', async (sub) => {
    expect(
      await withClient(database.urls.app, (client) => findPerson(client, sub)),
    ).toBeUndefined();
  });
});

describe.each([
  ['app_rw', () => database.urls.app],
  ['worker_rw', () => database.urls.worker],
])('loadActor as %s', (_role, urlOf) => {
  async function actorOf(person: string, secondFactor = true): Promise<Actor | undefined> {
    return withClient(urlOf(), (client) => loadActor(client, person, { secondFactor }));
  }

  test.each([['Ana'], ['Dan'], ['Sam']])(
    'gives %s the assignments, staff and grants the rows give',
    async (name) => {
      const person = seeded(name);
      const actor = await actorOf(person);
      const expected = await expectedAssignments(person);
      expect(expected.length).toBeGreaterThan(0);
      expect(expected.every((each) => each.grants.length > 0)).toBe(true);
      expect(actor?.person).toBe(person);
      expect(normalised(actor?.assignments ?? [])).toEqual(normalised(expected));
    },
  );

  test('gives the seeded assignments their roles and scopes', async () => {
    const sam = await actorOf(seeded('Sam'));
    expect(sam?.assignments.map((each) => [each.role, each.scope])).toEqual([
      ['coordinator', { type: 'season', id: season }],
    ]);
    const row = SEED_ASSIGNMENTS.find((each) => each.personId === seeded('Ana'));
    const ana = await actorOf(seeded('Ana'));
    expect(ana?.assignments.map((each) => [each.role, each.staff, each.scope])).toEqual([
      [row?.role, true, { type: 'org' }],
    ]);
  });

  // docs/slices/P1-01.md, decision 4: a role held in a region.
  test('gives a role held in a region its region as its scope', async () => {
    const regional = await withClient(database.urls.admin, async (client) => {
      const person = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Reza', 'Example', 'staff') returning id`,
      );
      // This test runs once for each role that reads an actor: each run has a region of its own.
      const region = await client.query<{ id: string }>(
        `insert into region (key, name) values ($1, '{"en":"North"}') returning id`,
        [`test-${randomUUID().slice(0, 8)}`],
      );
      const personId = person.rows[0]?.id ?? '';
      const regionId = region.rows[0]?.id ?? '';
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, region_id) values ($1, 'regional_coordinator', 'region', $2)`,
        [personId, regionId],
      );
      return { personId, regionId };
    });
    const actor = await actorOf(regional.personId);
    expect(actor?.assignments.map((each) => [each.role, each.scope])).toEqual([
      ['regional_coordinator', { type: 'region', id: regional.regionId }],
    ]);
  });

  test('gives nothing for a row that is revoked, ended, not yet begun or inactive', async () => {
    const actor = await actorOf(mixed);
    expect(actor?.assignments.map((each) => each.role)).toEqual(['treasurer']);
    expect(normalised(actor?.assignments ?? [])).toEqual(
      normalised(await expectedAssignments(mixed)),
    );
  });

  test('takes from the role whether it is a staff role: a missionary holds none', async () => {
    const actor = await actorOf(missionary);
    expect(actor?.assignments.map((each) => [each.role, each.staff, each.scope])).toEqual([
      ['missionary', false, { type: 'season', id: season }],
    ]);
    expect(normalised(actor?.assignments ?? [])).toEqual(
      normalised(await expectedAssignments(missionary)),
    );
  });

  test('gives an actor with no assignment for a person who has none', async () => {
    const actor = await actorOf(unassigned);
    expect(actor).toEqual({ person: unassigned, secondFactor: true, assignments: [] });
  });

  test('gives no assignment of another person', async () => {
    const actor = await actorOf(seeded('Dan'));
    // His Director role, and the permission of the season's Coordinator Sam delegated to him (P2-11).
    expect(actor?.assignments.map((each) => each.role).sort()).toEqual(['coordinator', 'director']);
    expect(actor?.assignments.map((each) => each.role)).not.toContain('system_admin');
  });

  test('gives nothing for an id with no person and for a text that is no id', async () => {
    expect(await actorOf(randomUUID())).toBeUndefined();
    expect(await actorOf('not-an-id')).toBeUndefined();
    expect(await actorOf('')).toBeUndefined();
  });

  test('carries the second factor as it was given', async () => {
    expect((await actorOf(seeded('Ana'), true))?.secondFactor).toBe(true);
    expect((await actorOf(seeded('Ana'), false))?.secondFactor).toBe(false);
  });

  test('reads through a pool as it does through a connection', async () => {
    const pool = createPool(urlOf(), 2);
    try {
      const actor = await loadActor(pool, seeded('Dan'), { secondFactor: true });
      expect(normalised(actor?.assignments ?? [])).toEqual(
        normalised(await expectedAssignments(seeded('Dan'))),
      );
    } finally {
      await pool.end();
    }
  });

  test('is refused on a connection already inside a transaction, which it leaves open', async () => {
    const client = new pg.Client({ connectionString: urlOf() });
    await client.connect();
    try {
      await client.query('begin');
      // A setting made local to the caller's transaction is gone after its rollback; a commit by the refused
      // call would end that transaction, and the setting with it, before the rollback.
      await client.query(`select set_config('probe.mark', 'set', true)`);
      await expect(loadActor(client, seeded('Ana'), { secondFactor: true })).rejects.toThrow();
      const mark = await client.query<{ mark: string }>(
        `select current_setting('probe.mark', true) as mark`,
      );
      expect(mark.rows[0]?.mark).toBe('set');
    } finally {
      await client.query('rollback').catch(() => undefined);
      await client.end();
    }
  });
});

describe('contextsFor of the seeded System Admin', () => {
  test('gives a context that withContext takes, inside which ctx_has of the permission holds', async () => {
    const admin = await withClient(database.urls.app, (client) =>
      loadActor(client, seeded('Ana'), { secondFactor: true }),
    );
    expect(admin).toBeDefined();
    if (admin === undefined) return;
    let checked = 0;
    for (const permission of PERMISSION_KEYS) {
      const plain = contextsFor(admin, permission).find((each) => each.conditions.length === 0);
      if (plain === undefined) continue;
      const held = await withClient(database.urls.app, (client) =>
        withContext(client, { actor: plain }, async (inside) => {
          const result = await inside.query<{ held: boolean; person: string }>(
            'select ctx_has($1) as held, ctx_person() as person',
            [permission],
          );
          return result.rows[0];
        }),
      );
      expect(held).toEqual({ held: true, person: seeded('Ana') });
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
});
