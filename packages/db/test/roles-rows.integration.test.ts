import { randomUUID } from 'node:crypto';

import { type Actor, contextsFor, ownContext, plainContext } from '@platform/core/access/authorize';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { type Client, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-02.md, decisions 10, 11, 19 and 22 and acceptance tests 17 to 20 and 22: the database
// itself, with hand-written statements run as app_rw inside a context, not the functions of roles.ts.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const GUARD = { code: '23514', constraint: 'role_assignment_guard' };

let database: MigratedDatabase;

interface World {
  seasonA: string;
  seasonB: string;
  /** Holds system_admin for the organisation, with an account. */
  sysAdmin: Actor;
  /** Holds coordinator in season A and, apart from it, treasurer for the organisation; with an account. */
  coordinator: Actor;
  /** Holds missionary in season A; no account. */
  missionaryA: Actor;
  /** Holds missionary in season B; no account. */
  missionaryB: Actor;
  /** Holds editor for the organisation; with an account. */
  editor: Actor;
  /** Holds nothing; with an account. */
  bystander: string;
  sysAdminRow: string;
  coordinatorRow: string;
  coordinatorTreasurerRow: string;
  missionaryARow: string;
  missionaryBRow: string;
  editorRow: string;
}

let world: World;

interface AssignmentSpec {
  person: string;
  role: string;
  season?: string | undefined;
  active?: boolean;
  revoked?: boolean;
}

// Puts in a person, through the superuser. A person with an account has an account_sub of their own.
async function newPerson(account = true): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const id = randomUUID();
    await client.query(
      `insert into person (id, given_name, family_name, source, account_sub)
       values ($1, 'Rowan', 'Example', 'staff', $2)`,
      [id, account ? `sub-${id}` : null],
    );
    return id;
  });
}

// Puts in an assignment, through the superuser, and gives its id.
async function newAssignment(spec: AssignmentSpec): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into role_assignment (person_id, role, scope_type, season_id, starts_at, revoked_at, active)
       values ($1, $2, $3, $4, now() - interval '1 hour', $5, $6) returning id::text as id`,
      [
        spec.person,
        spec.role,
        spec.season === undefined ? 'org' : 'season',
        spec.season ?? null,
        spec.revoked === true ? new Date().toISOString() : null,
        spec.active ?? true,
      ],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error('The assignment was not put in.');
    return row.id;
  });
}

interface RowState {
  active: boolean;
  ends_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

// What the superuser reads of one assignment.
async function stateOf(id: string): Promise<RowState> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<RowState>(
      `select active, ends_at::text, revoked_at::text, revoked_by::text from role_assignment where id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error('The assignment is missing.');
    return row;
  });
}

// The ids a statement gives, read by the superuser and sorted.
async function adminIds(text: string, values: unknown[] = []): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(text, values);
    return result.rows.map((row) => row.id).sort();
  });
}

async function actorOf(person: string): Promise<Actor> {
  const actor = await withClient(database.urls.app, (client) =>
    loadActor(client, person, { secondFactor: true }),
  );
  if (actor === undefined) throw new Error('The actor was not found.');
  return actor;
}

// Runs work as app_rw, in a transaction that acts for the context.
async function as<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

async function asActor<T>(context: ActorContext, work: (client: Client) => Promise<T>): Promise<T> {
  return as({ actor: context }, work);
}

// A context no code would make: for the permission it is given, with what it is given.
function made(person: string, over: Partial<ActorContext>): ActorContext {
  return { person, permissions: [], regions: [], seasons: [], teams: [], ...over };
}

// The code and the constraint of the error a promise ends with; a failed test when it ends without one.
async function refusal(
  work: Promise<unknown>,
): Promise<{ code: string | undefined; constraint: string | undefined }> {
  try {
    await work;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
  throw new Error('the statement was not refused');
}

// The number of rows a statement changed.
async function changed(client: Client, text: string, values: unknown[]): Promise<number> {
  const result = await client.query(text, values);
  return result.rowCount ?? -1;
}

async function readIds(client: Client, text: string, values: unknown[] = []): Promise<string[]> {
  const result = await client.query<{ id: string }>(text, values);
  return result.rows.map((row) => row.id).sort();
}

const ALL_ASSIGNMENTS = 'select id::text as id from role_assignment';
const ALL_PEOPLE = 'select id::text as id from person';
const LATER = `now() + interval '30 days'`;

beforeAll(async () => {
  database = await migratedDatabase();
  const seasonA = randomUUID();
  const seasonB = randomUUID();
  await withClient(database.urls.admin, async (client) => {
    for (const season of [seasonA, seasonB]) {
      await client.query(
        `insert into season (id, slug, name, kind, time_zone, featured, state,
                             registration_opens_on, registration_closes_on, training_day, starts_on, ends_on,
                             evaluation_day, training_venue, training_address, training_hour)
         values ($1, $2, '{"en": "Summer mission"}', 'mission', 'Europe/Bucharest',
                 false, 'draft', '2027-03-01', '2027-05-01', '2027-06-05', '2027-07-01', '2027-07-15',
                 '2027-08-01', 'Church hall', '1 Example Street', '10:00')`,
        [season, `summer-${season.slice(0, 8)}`],
      );
    }
  });
  const sysAdminId = await newPerson();
  const coordinatorId = await newPerson();
  const missionaryAId = await newPerson(false);
  const missionaryBId = await newPerson(false);
  const editorId = await newPerson();
  const bystander = await newPerson();
  const sysAdminRow = await newAssignment({ person: sysAdminId, role: 'system_admin' });
  const coordinatorRow = await newAssignment({
    person: coordinatorId,
    role: 'coordinator',
    season: seasonA,
  });
  const coordinatorTreasurerRow = await newAssignment({ person: coordinatorId, role: 'treasurer' });
  const missionaryARow = await newAssignment({
    person: missionaryAId,
    role: 'missionary',
    season: seasonA,
  });
  const missionaryBRow = await newAssignment({
    person: missionaryBId,
    role: 'missionary',
    season: seasonB,
  });
  const editorRow = await newAssignment({ person: editorId, role: 'editor' });
  world = {
    seasonA,
    seasonB,
    sysAdmin: await actorOf(sysAdminId),
    coordinator: await actorOf(coordinatorId),
    missionaryA: await actorOf(missionaryAId),
    missionaryB: await actorOf(missionaryBId),
    editor: await actorOf(editorId),
    bystander,
    sysAdminRow,
    coordinatorRow,
    coordinatorTreasurerRow,
    missionaryARow,
    missionaryBRow,
    editorRow,
  };
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// The contexts a granter acts under.
function sysAdminContext(): ActorContext {
  return plainContext(world.sysAdmin, 'roles.assign');
}

function coordinatorContext(): ActorContext {
  return plainContext(world.coordinator, 'roles.assign');
}

describe('the contexts of the fixture', () => {
  test('a System Admin context names roles.assign for the organisation and no season', () => {
    expect(sysAdminContext()).toMatchObject({
      purpose: 'roles.assign',
      permissions: ['roles.assign'],
      seasons: [],
    });
  });

  test('a Coordinator context names roles.assign for season A only', () => {
    expect(coordinatorContext()).toMatchObject({
      purpose: 'roles.assign',
      permissions: [],
      seasons: [world.seasonA],
    });
  });
});

describe('what a person does to their own assignments (test 17)', () => {
  test('a person activates their own waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    const count = await asActor(ownContext({ person }), (client) =>
      changed(client, 'update role_assignment set active = true where id = $1', [id]),
    );
    expect(count).toBe(1);
    expect((await stateOf(id)).active).toBe(true);
  });

  test('a person cannot set an end on their own waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    expect(
      await refusal(
        asActor(ownContext({ person }), (client) =>
          client.query(`update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('a person cannot set an end on their own assignment while activating it', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    expect(
      await refusal(
        asActor(ownContext({ person }), (client) =>
          client.query(
            `update role_assignment set active = true, ends_at = ${LATER} where id = $1`,
            [id],
          ),
        ),
      ),
    ).toEqual(GUARD);
    expect(await stateOf(id)).toMatchObject({ active: false, ends_at: null });
  });

  test('a person cannot revoke their own waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    expect(
      await refusal(
        asActor(ownContext({ person }), (client) =>
          client.query(
            'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
            [id, person],
          ),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).revoked_at).toBeNull();
  });

  test('a person cannot make their own active assignment inactive', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor' });
    const count = await asActor(ownContext({ person }), (client) =>
      changed(client, 'update role_assignment set active = false where id = $1', [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).active).toBe(true);
  });

  test('a person cannot change the end of their own active assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor' });
    const count = await asActor(ownContext({ person }), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('a person cannot activate the waiting assignment of someone else', async () => {
    const person = await newPerson();
    const other = await newPerson();
    const id = await newAssignment({ person: other, role: 'editor', active: false });
    const count = await asActor(ownContext({ person }), (client) =>
      changed(client, 'update role_assignment set active = true where id = $1', [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).active).toBe(false);
  });

  test('a person cannot activate a revoked assignment of their own', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false, revoked: true });
    const count = await asActor(ownContext({ person }), (client) =>
      changed(client, 'update role_assignment set active = true where id = $1', [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).active).toBe(false);
  });

  test('a System Admin cannot activate the waiting assignment of another person', async () => {
    const other = await newPerson();
    const id = await newAssignment({ person: other, role: 'editor', active: false });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query('update role_assignment set active = true where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).active).toBe(false);
  });

  test('a Coordinator cannot activate the waiting assignment of another person in their season', async () => {
    const other = await newPerson();
    const id = await newAssignment({
      person: other,
      role: 'treasurer',
      season: world.seasonA,
      active: false,
    });
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query('update role_assignment set active = true where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).active).toBe(false);
  });
});

describe('the context of the identity provider event (test 17)', () => {
  const webhook: Context = { system: 'idp-webhook' };
  const OTHERS = ['digest', 'reminders', 'season-advance', 'retention', 'mail-webhook'];

  test('reads the waiting and the active assignments and not a revoked one', async () => {
    const person = await newPerson();
    const waiting = await newAssignment({ person, role: 'editor', active: false });
    const active = await newAssignment({ person, role: 'treasurer' });
    const revoked = await newAssignment({ person, role: 'director', revoked: true });
    const seen = await as(webhook, (client) =>
      readIds(client, `${ALL_ASSIGNMENTS} where id = any($1::uuid[])`, [
        [waiting, active, revoked],
      ]),
    );
    expect(seen).toEqual([waiting, active].sort());
  });

  test('reads no person', async () => {
    const seen = await as(webhook, (client) => readIds(client, ALL_PEOPLE));
    expect(seen).toEqual([]);
  });

  test('activates a waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    const count = await as(webhook, (client) =>
      changed(client, 'update role_assignment set active = true where id = $1', [id]),
    );
    expect(count).toBe(1);
    expect((await stateOf(id)).active).toBe(true);
  });

  test('cannot set an end on a waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    expect(
      await refusal(
        as(webhook, (client) =>
          client.query(`update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('cannot revoke a waiting assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    expect(
      await refusal(
        as(webhook, (client) =>
          client.query('update role_assignment set revoked_at = now() where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).revoked_at).toBeNull();
  });

  test('changes no assignment that is active already', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor' });
    const count = await as(webhook, (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('cannot activate a revoked assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false, revoked: true });
    const count = await as(webhook, (client) =>
      changed(client, 'update role_assignment set active = true where id = $1', [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).active).toBe(false);
  });

  test('is the only system context that reads an assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    for (const system of OTHERS) {
      expect(
        await as({ system }, (client) => readIds(client, `${ALL_ASSIGNMENTS} where id = $1`, [id])),
      ).toEqual([]);
    }
  });

  test('is the only system context that activates an assignment', async () => {
    const person = await newPerson();
    const id = await newAssignment({ person, role: 'editor', active: false });
    for (const system of OTHERS) {
      expect(
        await as({ system }, (client) =>
          changed(client, 'update role_assignment set active = true where id = $1', [id]),
        ),
      ).toBe(0);
    }
    expect((await stateOf(id)).active).toBe(false);
  });
});

describe('what a context reads of assignments and of people (test 18)', () => {
  test('under the roles.assign context of a System Admin, every assignment is read', async () => {
    const every = await adminIds(ALL_ASSIGNMENTS);
    const seen = await asActor(sysAdminContext(), (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual(every);
    expect(seen).toContain(world.missionaryBRow);
    expect(seen).toContain(world.editorRow);
  });

  test('under the roles.assign context of a Coordinator of season A, the assignments of season A and their own are read', async () => {
    const expected = await adminIds(`${ALL_ASSIGNMENTS} where season_id = $1 or person_id = $2`, [
      world.seasonA,
      world.coordinator.person,
    ]);
    const seen = await asActor(coordinatorContext(), (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual(expected);
    expect(seen).toContain(world.missionaryARow);
    expect(seen).toContain(world.coordinatorTreasurerRow);
  });

  test('under the roles.assign context of a Coordinator of season A, no assignment of season B is read', async () => {
    const seen = await asActor(coordinatorContext(), (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).not.toContain(world.missionaryBRow);
  });

  test('under the roles.assign context of a Coordinator of season A, no assignment of another person for the organisation is read', async () => {
    const seen = await asActor(coordinatorContext(), (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).not.toContain(world.sysAdminRow);
    expect(seen).not.toContain(world.editorRow);
  });

  test('under the context of another permission, a Coordinator reads only their own assignments', async () => {
    const context = plainContext(world.coordinator, 'applications.read');
    expect(context.seasons).toEqual([world.seasonA]);
    const seen = await asActor(context, (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual([world.coordinatorRow, world.coordinatorTreasurerRow].sort());
  });

  test('under the context of a permission of a Missionary, only their own assignment is read', async () => {
    const context = plainContext(world.missionaryA, 'portal.read');
    expect(context.seasons).toEqual([world.seasonA]);
    const seen = await asActor(context, (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual([world.missionaryARow]);
  });

  test('under their own context, a person reads only their own assignments', async () => {
    const seen = await asActor(ownContext(world.sysAdmin), (client) =>
      readIds(client, ALL_ASSIGNMENTS),
    );
    expect(seen).toEqual([world.sysAdminRow]);
  });

  test('without a context, no assignment is read', async () => {
    const seen = await withClient(database.urls.app, (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual([]);
  });

  test('without a context, no person is read', async () => {
    const seen = await withClient(database.urls.app, (client) => readIds(client, ALL_PEOPLE));
    expect(seen).toEqual([]);
  });

  // Changed after the review: a holder of an assignment is read whether or not they have an account, so
  // that no assignment is listed without a name.
  test('a granter for the organisation reads the people who have an account, the people who hold an assignment, and themselves', async () => {
    const granter = await newPerson(false);
    const nobody = await newPerson(false);
    const context = made(granter, { purpose: 'roles.assign', permissions: ['roles.assign'] });
    const expected = await adminIds(
      `${ALL_PEOPLE} where account_sub is not null or id = $1
         or id in (select person_id from role_assignment)`,
      [granter],
    );
    const seen = await asActor(context, (client) => readIds(client, ALL_PEOPLE));
    expect(seen).toEqual(expected);
    expect(seen).toContain(world.bystander);
    expect(seen).toContain(world.missionaryA.person);
    expect(seen).toContain(world.missionaryB.person);
    // Without an account and holding nothing: nobody a role can be given to, and nobody on the list.
    expect(seen).not.toContain(nobody);
  });

  test('a granter of season A reads the people who hold an assignment in season A and themselves', async () => {
    const granter = await newPerson(true);
    const context = made(granter, { purpose: 'roles.assign', seasons: [world.seasonA] });
    const expected = await adminIds(
      `${ALL_PEOPLE} where id = $1 or id in (select person_id from role_assignment where season_id = $2)`,
      [granter, world.seasonA],
    );
    const seen = await asActor(context, (client) => readIds(client, ALL_PEOPLE));
    expect(seen).toEqual(expected);
    expect(seen).toContain(world.missionaryA.person);
    expect(seen).toContain(world.coordinator.person);
    expect(seen).not.toContain(world.missionaryB.person);
    expect(seen).not.toContain(world.editor.person);
    expect(seen).not.toContain(world.bystander);
  });

  test('a context made for another permission reads no person but its own person', async () => {
    const granter = await newPerson(true);
    // Not applications.read: held for the organisation, it opens the people directory, staff among them
    // (docs/slices/P2-01.md, choice 1).
    const context = made(granter, {
      purpose: 'content.manage',
      permissions: ['content.manage'],
      seasons: [world.seasonA],
    });
    const seen = await asActor(context, (client) => readIds(client, ALL_PEOPLE));
    expect(seen).toEqual([granter]);
  });

  test('a person reads only their own row under their own context', async () => {
    const seen = await asActor(ownContext(world.coordinator), (client) =>
      readIds(client, ALL_PEOPLE),
    );
    expect(seen).toEqual([world.coordinator.person]);
  });
});

describe('what a granter writes by hand (test 19)', () => {
  const GRANT = `insert into role_assignment (person_id, role, scope_type, season_id, ends_at, granted_by, reason, active)
                 values ($1, $2, $3, $4, $5, $6, $7, $8)`;

  interface Grant {
    person: string;
    role: string;
    scope: 'org' | 'season';
    season: string | null;
    endsAt: string | null;
    grantedBy: string;
    reason: string | null;
    active: boolean;
  }

  function insertGrant(client: Client, grant: Grant): Promise<unknown> {
    return client.query(GRANT, [
      grant.person,
      grant.role,
      grant.scope,
      grant.season,
      grant.endsAt,
      grant.grantedBy,
      grant.reason,
      grant.active,
    ]);
  }

  // A grant of a Treasurer of season A to a person, made by the Coordinator of season A.
  function byCoordinator(person: string, over: Partial<Grant> = {}): Grant {
    return {
      person,
      role: 'treasurer',
      scope: 'season',
      season: world.seasonA,
      endsAt: null,
      grantedBy: world.coordinator.person,
      reason: null,
      active: true,
      ...over,
    };
  }

  // A grant of an Editor for the organisation, made by the System Admin.
  function bySysAdmin(person: string, over: Partial<Grant> = {}): Grant {
    return {
      person,
      role: 'editor',
      scope: 'org',
      season: null,
      endsAt: null,
      grantedBy: world.sysAdmin.person,
      reason: null,
      active: true,
      ...over,
    };
  }

  // How many assignments a person holds, as the superuser counts them.
  async function holds(person: string): Promise<number> {
    const result = await withClient(database.urls.admin, (client) =>
      client.query('select 1 from role_assignment where person_id = $1', [person]),
    );
    return result.rowCount ?? -1;
  }

  test('a Coordinator of season A writes a grant for season A', async () => {
    const person = await newPerson();
    await asActor(coordinatorContext(), (client) => insertGrant(client, byCoordinator(person)));
    expect(await holds(person)).toBe(1);
  });

  test('a System Admin writes a grant for the organisation', async () => {
    const person = await newPerson();
    await asActor(sysAdminContext(), (client) => insertGrant(client, bySysAdmin(person)));
    expect(await holds(person)).toBe(1);
  });

  test('a System Admin writes a grant for a season', async () => {
    const person = await newPerson();
    await asActor(sysAdminContext(), (client) =>
      insertGrant(client, byCoordinator(person, { grantedBy: world.sysAdmin.person })),
    );
    expect(await holds(person)).toBe(1);
  });

  test('a grant that names someone else as the granter is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          insertGrant(client, bySysAdmin(person, { grantedBy: world.coordinator.person })),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a grant that names no granter is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'editor', 'org', null)`,
            [person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a grant to the actor is refused', async () => {
    const before = await holds(world.sysAdmin.person);
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          insertGrant(client, bySysAdmin(world.sysAdmin.person)),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(world.sysAdmin.person)).toBe(before);
  });

  test('a grant of an automatic role is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          insertGrant(client, byCoordinator(person, { role: 'missionary' })),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a grant with delegated_from set is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, delegated_from)
             values ($1, 'treasurer', 'season', $2, $3, $4)`,
            [person, world.seasonA, world.coordinator.person, world.coordinatorRow],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a grant with revoked_at set is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, revoked_at)
             values ($1, 'treasurer', 'season', $2, $3, now())`,
            [person, world.seasonA, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a grant with revoked_by set is refused', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, revoked_by)
             values ($1, 'treasurer', 'season', $2, $3, $3)`,
            [person, world.seasonA, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a granter cannot write the start of a grant', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, starts_at)
             values ($1, 'treasurer', 'season', $2, $3, now() + interval '1 day')`,
            [person, world.seasonA, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a granter cannot write the id of a grant', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (id, person_id, role, scope_type, season_id, granted_by)
             values ($1, $2, 'treasurer', 'season', $3, $4)`,
            [randomUUID(), person, world.seasonA, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a granter cannot write the creation of a grant', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, created_at)
             values ($1, 'treasurer', 'season', $2, $3, now())`,
            [person, world.seasonA, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a Coordinator of season A cannot write a grant for season B', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          insertGrant(client, byCoordinator(person, { season: world.seasonB })),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a Coordinator of season A cannot write a grant for the organisation', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(coordinatorContext(), (client) =>
          insertGrant(
            client,
            byCoordinator(person, { role: 'editor', scope: 'org', season: null }),
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a context made for another permission writes no grant in a season it holds', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        asActor(plainContext(world.coordinator, 'applications.read'), (client) =>
          insertGrant(client, byCoordinator(person)),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a session with no context writes no grant', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        withClient(database.urls.app, (client) => insertGrant(client, bySysAdmin(person))),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('a system context writes no grant', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        as({ system: 'idp-webhook' }, (client) => insertGrant(client, bySysAdmin(person))),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await holds(person)).toBe(0);
  });

  test('app_rw deletes no assignment', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query('delete from role_assignment where id = $1', [id]),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect(await adminIds(`${ALL_ASSIGNMENTS} where id = $1`, [id])).toEqual([id]);
  });

  test('app_rw does not empty the table', async () => {
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) => client.query('truncate role_assignment')),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  test('the superuser deletes no assignment', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        withClient(database.urls.admin, (client) =>
          client.query('delete from role_assignment where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect(await adminIds(`${ALL_ASSIGNMENTS} where id = $1`, [id])).toEqual([id]);
  });

  test('the superuser does not empty the table', async () => {
    const before = await adminIds(ALL_ASSIGNMENTS);
    expect(
      await refusal(
        withClient(database.urls.admin, (client) => client.query('truncate role_assignment')),
      ),
    ).toEqual(GUARD);
    expect(await adminIds(ALL_ASSIGNMENTS)).toEqual(before);
  });

  test('the owner does not empty the table', async () => {
    const before = await adminIds(ALL_ASSIGNMENTS);
    expect(
      await refusal(
        withClient(database.urls.migrator, (client) => client.query('truncate role_assignment')),
      ),
    ).toEqual(GUARD);
    expect(await adminIds(ALL_ASSIGNMENTS)).toEqual(before);
  });

  test('the owner deletes no assignment', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    // Row security applies to the owner, so the statement may see no row to delete; either way the row stays.
    await withClient(database.urls.migrator, async (client) => {
      await client.query('delete from role_assignment where id = $1', [id]).catch(() => undefined);
    });
    expect(await adminIds(`${ALL_ASSIGNMENTS} where id = $1`, [id])).toEqual([id]);
  });

  // What an assignment is, for the superuser: each of these changes is refused by the trigger. $2 is an
  // existing person, or for the source the assignment itself.
  const IMMUTABLE: [string, string][] = [
    ['id', 'id = gen_random_uuid()'],
    ['person', 'person_id = $2'],
    ['role', `role = 'director'`],
    ['scope', `scope_type = 'org', season_id = null`],
    ['start', `starts_at = starts_at - interval '1 day'`],
    ['granter', 'granted_by = $2'],
    ['source', 'delegated_from = $2'],
    ['reason', `reason = 'another reason'`],
    ['creation', `created_at = created_at - interval '1 day'`],
  ];

  test.each(IMMUTABLE)(
    'the superuser does not change the %s of an assignment',
    async (name, set) => {
      const id = await newAssignment({
        person: await newPerson(),
        role: 'coordinator',
        season: world.seasonA,
      });
      const values = !set.includes('$2') ? [id] : [id, name === 'source' ? id : world.bystander];
      expect(
        await refusal(
          withClient(database.urls.admin, (client) =>
            client.query(`update role_assignment set ${set} where id = $1`, values),
          ),
        ),
      ).toEqual(GUARD);
    },
  );

  test('the superuser does not change a revoked assignment', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor', revoked: true });
    expect(
      await refusal(
        withClient(database.urls.admin, (client) =>
          client.query(`update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
        ),
      ),
    ).toEqual(GUARD);
  });

  test('the superuser does not make an active assignment inactive', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        withClient(database.urls.admin, (client) =>
          client.query('update role_assignment set active = false where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).active).toBe(true);
  });

  test('a granter does not make an active assignment inactive', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query('update role_assignment set active = false where id = $1', [id]),
        ),
      ),
    ).toEqual(GUARD);
    expect((await stateOf(id)).active).toBe(true);
  });

  test('a granter does not change a revoked assignment', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor', revoked: true });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query(`update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
        ),
      ),
    ).toEqual(GUARD);
  });

  test.each([
    `role = 'director'`,
    'person_id = gen_random_uuid()',
    `scope_type = 'org'`,
    'starts_at = now()',
    `reason = 'x'`,
    'granted_by = null',
    'delegated_from = null',
  ])('app_rw is not allowed to write the column of %s', async (set) => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query(`update role_assignment set ${set} where id = $1`, [id]),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  test('a Coordinator of season A changes the end of an assignment of season A', async () => {
    const id = await newAssignment({
      person: await newPerson(),
      role: 'treasurer',
      season: world.seasonA,
    });
    const count = await asActor(coordinatorContext(), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(1);
    expect((await stateOf(id)).ends_at).not.toBeNull();
  });

  test('a System Admin changes the end of an assignment for the organisation', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    const count = await asActor(sysAdminContext(), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(1);
    expect((await stateOf(id)).ends_at).not.toBeNull();
  });

  test('a Coordinator of season A changes no assignment of season B', async () => {
    const id = await newAssignment({
      person: await newPerson(),
      role: 'treasurer',
      season: world.seasonB,
    });
    const count = await asActor(coordinatorContext(), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('a Coordinator of season A changes no assignment for the organisation', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    const count = await asActor(coordinatorContext(), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [id]),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).ends_at).toBeNull();
  });

  test('a granter changes no assignment of their own', async () => {
    const count = await asActor(sysAdminContext(), (client) =>
      changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [
        world.sysAdminRow,
      ]),
    );
    expect(count).toBe(0);
    expect((await stateOf(world.sysAdminRow)).ends_at).toBeNull();
  });

  test('a granter revokes no assignment of their own', async () => {
    const count = await asActor(sysAdminContext(), (client) =>
      changed(
        client,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [world.sysAdminRow, world.sysAdmin.person],
      ),
    );
    expect(count).toBe(0);
    expect((await stateOf(world.sysAdminRow)).revoked_at).toBeNull();
  });

  test('a granter revokes an assignment and writes their own id as the revoker', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    const count = await asActor(sysAdminContext(), (client) =>
      changed(
        client,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [id, world.sysAdmin.person],
      ),
    );
    expect(count).toBe(1);
    expect(await stateOf(id)).toMatchObject({ revoked_by: world.sysAdmin.person });
    expect((await stateOf(id)).revoked_at).not.toBeNull();
  });

  test('a granter cannot write someone else as the revoker', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        asActor(sysAdminContext(), (client) =>
          client.query(
            'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
            [id, world.coordinator.person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    expect((await stateOf(id)).revoked_at).toBeNull();
  });

  test('a Coordinator of season A revokes no assignment of season B', async () => {
    const id = await newAssignment({
      person: await newPerson(),
      role: 'treasurer',
      season: world.seasonB,
    });
    const count = await asActor(coordinatorContext(), (client) =>
      changed(
        client,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [id, world.coordinator.person],
      ),
    );
    expect(count).toBe(0);
    expect((await stateOf(id)).revoked_at).toBeNull();
  });

  test('a revoker without a revocation is refused by the table', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    expect(
      await refusal(
        withClient(database.urls.admin, (client) =>
          client.query('update role_assignment set revoked_by = $2 where id = $1', [
            id,
            world.sysAdmin.person,
          ]),
        ),
      ),
    ).toEqual({ code: '23514', constraint: 'role_assignment_revoked_by' });
  });

  test('a revocation without a revoker is stored, as an automatic role revoked by a system context has none', async () => {
    const id = await newAssignment({ person: await newPerson(), role: 'editor' });
    await withClient(database.urls.admin, (client) =>
      client.query('update role_assignment set revoked_at = now() where id = $1', [id]),
    );
    expect(await stateOf(id)).toMatchObject({ revoked_by: null });
    expect((await stateOf(id)).revoked_at).not.toBeNull();
  });
});

describe('what the service roles may write (test 20, rights)', () => {
  test.each(['app', 'worker'] as const)('%s cannot write role_permission', async (name) => {
    const url = database.urls[name];
    for (const statement of [
      `insert into role_permission (role, permission, conditions, reach) values ('editor', 'roles.assign', '{}', 'scope')`,
      `update role_permission set conditions = '{}' where role = 'system_admin'`,
      `delete from role_permission where role = 'system_admin'`,
    ]) {
      expect(await refusal(withClient(url, (client) => client.query(statement)))).toMatchObject({
        code: INSUFFICIENT_PRIVILEGE,
      });
    }
  });

  test('worker_rw inserts no assignment', async () => {
    const person = await newPerson();
    expect(
      await refusal(
        withClient(database.urls.worker, (client) =>
          client.query(
            `insert into role_assignment (person_id, role, scope_type) values ($1, 'editor', 'org')`,
            [person],
          ),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });

  test('worker_rw updates no assignment', async () => {
    expect(
      await refusal(
        withClient(database.urls.worker, (client) =>
          client.query('update role_assignment set active = true'),
        ),
      ),
    ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
  });
});

describe('the rows of role_permission (test 20)', () => {
  test('the System Admin holds every permission of the catalogue', async () => {
    const result = await withClient(database.urls.admin, (client) =>
      client.query<{ missing: string }>(
        `select p.key as missing from permission p
          where not exists (select 1 from role_permission r where r.role = 'system_admin' and r.permission = p.key)`,
      ),
    );
    expect(result.rows).toEqual([]);
  });

  test('the System Admin rows carry the reason condition on exactly six permissions, and nothing else', async () => {
    const result = await withClient(database.urls.admin, (client) =>
      client.query<{ permission: string; conditions: string[] }>(
        `select permission, conditions from role_permission where role = 'system_admin' order by permission`,
      ),
    );
    const withReason = result.rows.filter((row) => row.conditions.includes('reason'));
    expect(withReason).toHaveLength(6);
    for (const row of withReason) expect(row.conditions).toEqual(['reason']);
    for (const row of result.rows.filter((each) => !each.conditions.includes('reason'))) {
      expect(row.conditions).toEqual([]);
    }
  });

  test('roles.assign is held by the System Admin, the Director and the Coordinator, plainly, for their scope', async () => {
    const result = await withClient(database.urls.admin, (client) =>
      client.query<{ role: string; conditions: string[]; reach: string }>(
        `select role, conditions, reach from role_permission where permission = 'roles.assign' order by role`,
      ),
    );
    expect(result.rows).toEqual([
      { role: 'coordinator', conditions: [], reach: 'scope' },
      { role: 'director', conditions: [], reach: 'scope' },
      { role: 'system_admin', conditions: [], reach: 'scope' },
    ]);
  });
});

describe('the permission a context was made for (test 22)', () => {
  const ASK = `select ctx_for('roles.assign') as asked, ctx_purpose() as purpose`;

  // What ctx_for answers inside a context, for the permission and the conditions held that it is given.
  async function asked(
    context: Context,
    permission = 'roles.assign',
    held?: string[],
  ): Promise<boolean | null> {
    return as(context, async (client) => {
      const result = await client.query<{ answer: boolean | null }>(
        held === undefined
          ? 'select ctx_for($1) as answer'
          : 'select ctx_for($1, $2::text[]) as answer',
        held === undefined ? [permission] : [permission, held],
      );
      return result.rows[0]?.answer ?? null;
    });
  }

  async function purposeIn(context: Context): Promise<string | null | undefined> {
    return as(context, async (client) => {
      const result = await client.query<{ purpose: string | null }>(
        'select ctx_purpose() as purpose',
      );
      return result.rows[0]?.purpose;
    });
  }

  test('ctx_for is false outside a context', async () => {
    const result = await withClient(database.urls.app, (client) => client.query(ASK));
    expect(result.rows[0]).toEqual({ asked: false, purpose: null });
  });

  test('ctx_for is false for a purpose set on the session with no context of a transaction', async () => {
    const result = await withClient(database.urls.app, async (client) => {
      await client.query(`select set_config('platform.purpose', 'roles.assign', false)`);
      return client.query(ASK);
    });
    expect(result.rows[0]).toEqual({ asked: false, purpose: null });
  });

  test('ctx_for is false in a transaction that carries a purpose and no moment of a context', async () => {
    const result = await withClient(database.urls.app, async (client) => {
      await client.query('begin');
      try {
        await client.query(`select set_config('platform.purpose', 'roles.assign', true)`);
        return await client.query(ASK);
      } finally {
        await client.query('rollback');
      }
    });
    expect(result.rows[0]).toEqual({ asked: false, purpose: null });
  });

  test('ctx_for is false on the connection after a context has ended', async () => {
    const result = await withClient(database.urls.app, async (client) => {
      await withContext(client, { actor: sysAdminContext() }, () => Promise.resolve(undefined));
      return client.query(ASK);
    });
    expect(result.rows[0]).toEqual({ asked: false, purpose: null });
  });

  test('ctx_for is true inside a context made for the permission asked', async () => {
    expect(await asked({ actor: sysAdminContext() })).toBe(true);
    expect(await asked({ actor: coordinatorContext() })).toBe(true);
  });

  test('ctx_purpose gives the permission the context was made for', async () => {
    expect(await purposeIn({ actor: coordinatorContext() })).toBe('roles.assign');
  });

  test('ctx_for is false inside a context made for another permission', async () => {
    expect(await asked({ actor: plainContext(world.coordinator, 'applications.read') })).toBe(
      false,
    );
    expect(await asked({ actor: plainContext(world.missionaryA, 'portal.read') })).toBe(false);
  });

  test('ctx_for answers for the permission it is given', async () => {
    expect(await asked({ actor: sysAdminContext() }, 'applications.read')).toBe(false);
    expect(
      await asked(
        { actor: plainContext(world.coordinator, 'applications.read') },
        'applications.read',
      ),
    ).toBe(true);
  });

  test('ctx_for is false inside a context made for no permission', async () => {
    expect(await asked({ actor: ownContext(world.coordinator) })).toBe(false);
  });

  test('ctx_purpose is empty inside a context made for no permission', async () => {
    expect(await purposeIn({ actor: ownContext(world.coordinator) })).toBeNull();
  });

  test('ctx_for is false under a system context', async () => {
    expect(await asked({ system: 'idp-webhook' })).toBe(false);
  });

  test('ctx_purpose is empty under a system context', async () => {
    expect(await purposeIn({ system: 'idp-webhook' })).toBeNull();
  });

  test('ctx_for is false when the context carries a condition the call does not name as held', async () => {
    const limited = made(world.coordinator.person, {
      purpose: 'roles.assign',
      seasons: [world.seasonA],
      conditions: ['entered_by_treasurer'],
    });
    expect(await asked({ actor: limited })).toBe(false);
    expect(await asked({ actor: limited }, 'roles.assign', [])).toBe(false);
    expect(await asked({ actor: limited }, 'roles.assign', ['minors_only'])).toBe(false);
  });

  test('ctx_for is true when the call names every condition of the context as held', async () => {
    const limited = made(world.coordinator.person, {
      purpose: 'roles.assign',
      seasons: [world.seasonA],
      conditions: ['entered_by_treasurer', 'minors_only'],
    });
    expect(
      await asked({ actor: limited }, 'roles.assign', ['entered_by_treasurer', 'minors_only']),
    ).toBe(true);
    expect(
      await asked({ actor: limited }, 'roles.assign', [
        'minors_only',
        'entered_by_treasurer',
        'reason',
      ]),
    ).toBe(true);
  });

  test('ctx_for is false when the call names only some of the conditions of the context as held', async () => {
    const limited = made(world.coordinator.person, {
      purpose: 'roles.assign',
      seasons: [world.seasonA],
      conditions: ['entered_by_treasurer', 'minors_only'],
    });
    expect(await asked({ actor: limited }, 'roles.assign', ['entered_by_treasurer'])).toBe(false);
  });

  test('a context with a condition reads of season A only the assignments of its own person', async () => {
    const limited = made(world.coordinator.person, {
      purpose: 'roles.assign',
      seasons: [world.seasonA],
      conditions: ['entered_by_treasurer'],
    });
    const seen = await asActor(limited, (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toEqual([world.coordinatorRow, world.coordinatorTreasurerRow].sort());
  });

  test.each(['Roles.Assign', 'roles assign', 'roles,assign', 'x'.repeat(101)])(
    'withContext refuses the purpose %j, which is not a permission key',
    async (purpose) => {
      await expect(
        asActor(made(world.coordinator.person, { purpose }), () => Promise.resolve(undefined)),
      ).rejects.toThrow();
    },
  );

  describe.each([
    [
      'a Coordinator of season A under a context made for applications.read',
      () => plainContext(world.coordinator, 'applications.read'),
      () => [world.coordinatorRow, world.coordinatorTreasurerRow],
    ],
    [
      'a Missionary of season A under a context made for portal.read',
      () => plainContext(world.missionaryA, 'portal.read'),
      () => [world.missionaryARow],
    ],
    [
      'the Coordinator of season A under a context with the season and no purpose',
      () => made(world.coordinator.person, { seasons: [world.seasonA] }),
      () => [world.coordinatorRow, world.coordinatorTreasurerRow],
    ],
    [
      'a Missionary of season A under a context with the season and no purpose',
      () => made(world.missionaryA.person, { seasons: [world.seasonA] }),
      () => [world.missionaryARow],
    ],
  ])('%s', (_name, contextOf, ownRows) => {
    test('reads no assignment of season A but the ones of their own person', async () => {
      const seen = await asActor(contextOf(), (client) => readIds(client, ALL_ASSIGNMENTS));
      expect(seen).toEqual([...ownRows()].sort());
    });

    test('inserts no assignment in season A', async () => {
      const person = await newPerson();
      expect(
        await refusal(
          asActor(contextOf(), (client) =>
            client.query(
              `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
               values ($1, 'treasurer', 'season', $2, $3)`,
              [person, world.seasonA, contextOf().person],
            ),
          ),
        ),
      ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      expect(
        await adminIds('select person_id::text as id from role_assignment where person_id = $1', [
          person,
        ]),
      ).toEqual([]);
    });

    test('updates no assignment of another person in season A', async () => {
      const id = await newAssignment({
        person: await newPerson(),
        role: 'treasurer',
        season: world.seasonA,
      });
      const count = await asActor(contextOf(), async (client) => {
        const ends = await changed(
          client,
          `update role_assignment set ends_at = ${LATER} where id = $1`,
          [id],
        );
        const revoked = await changed(
          client,
          'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
          [id, contextOf().person],
        );
        return ends + revoked;
      });
      expect(count).toBe(0);
      expect(await stateOf(id)).toMatchObject({ ends_at: null, revoked_at: null });
    });

    // Changed after the review: asked without a filter on the person, so that each of these contexts can
    // fail it. To the Coordinator it is another person's assignment; to the Missionary their own, active.
    test('gives the assignment of the Missionary of season A no end', async () => {
      const count = await asActor(contextOf(), (client) =>
        changed(client, `update role_assignment set ends_at = ${LATER} where id = $1`, [
          world.missionaryARow,
        ]),
      );
      expect(count).toBe(0);
      expect((await stateOf(world.missionaryARow)).ends_at).toBeNull();
    });

    test('deletes no assignment in season A', async () => {
      const id = await newAssignment({
        person: await newPerson(),
        role: 'treasurer',
        season: world.seasonA,
      });
      expect(
        await refusal(
          asActor(contextOf(), (client) =>
            client.query('delete from role_assignment where id = $1', [id]),
          ),
        ),
      ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      expect(await adminIds(`${ALL_ASSIGNMENTS} where id = $1`, [id])).toEqual([id]);
    });
  });

  test('the same Coordinator under a context made for roles.assign reads the Missionary of season A', async () => {
    const seen = await asActor(coordinatorContext(), (client) => readIds(client, ALL_ASSIGNMENTS));
    expect(seen).toContain(world.missionaryARow);
  });

  test('contextsFor gives contexts whose purpose is the permission, and ownContext one without', () => {
    const contexts = contextsFor(world.coordinator, 'roles.assign');
    expect(contexts.length).toBeGreaterThan(0);
    for (const context of contexts) expect(context.purpose).toBe('roles.assign');
    expect(ownContext(world.coordinator).purpose).toBe('');
  });
});
