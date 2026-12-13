import { randomUUID } from 'node:crypto';

import { type Actor, plainContext } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import {
  activateWaiting,
  changeAssignmentEnd,
  grantRole,
  listAssignments,
  revokeAssignment,
  RoleError,
} from '../src/roles.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-02.md, "After the review": what the review of part 1 found, each as a test that failed
// before the change made for it. Written by the lead.

const LONG_TIMEOUT = 60_000;
const GUARD = { code: '23514', constraint: 'role_assignment_guard' };
const ROW_SECURITY = '42501';

let database: MigratedDatabase;
let pool: pg.Pool;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function seededRow(person: string): string {
  const found = SEED_ASSIGNMENTS.find((each) => each.personId === person);
  if (found === undefined) throw new Error('The seed has no assignment for the person');
  return found.id;
}

async function asAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function addPerson(givenName: string, accountSub: string | null = null): Promise<string> {
  return asAdmin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source, account_sub)
       values ($1, 'Example', 'staff', $2) returning id::text as id`,
      [givenName, accountSub],
    );
    return result.rows[0]?.id ?? '';
  });
}

/** An assignment written as the superuser, as the seed writes its own. */
async function give(
  person: string,
  role: string,
  options: { active?: boolean; startsAt?: string; endsAt?: string } = {},
): Promise<string> {
  return asAdmin(async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into role_assignment (person_id, role, scope_type, active, starts_at, ends_at)
       values ($1, $2, 'org', $3, coalesce($4::timestamptz, now()), $5::timestamptz)
       returning id::text as id`,
      [person, role, options.active ?? true, options.startsAt ?? null, options.endsAt ?? null],
    );
    return result.rows[0]?.id ?? '';
  });
}

interface Row {
  person_id: string;
  ends_at: Date | null;
  revoked_at: Date | null;
  revoked_by: string | null;
  active: boolean;
  reason: string | null;
}

async function rowOf(id: string): Promise<Row> {
  return asAdmin(async (client) => {
    const result = await client.query<Row>(
      `select person_id::text as person_id, ends_at, revoked_at, revoked_by::text as revoked_by,
              active, reason
         from role_assignment where id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error('The row the test relies on is missing');
    return row;
  });
}

async function actorOf(person: string): Promise<Actor> {
  const actor = await loadActor(pool, person, { secondFactor: true });
  if (actor === undefined) throw new Error('The test relies on a person who exists');
  return actor;
}

async function refusalOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call was not refused');
}

async function reasonOf(promise: Promise<unknown>): Promise<string> {
  const error = await refusalOf(promise);
  expect(error).toBeInstanceOf(RoleError);
  return error instanceof RoleError ? error.reason : '';
}

/** What the database answered to a hand-written statement run as `app_rw` under the granter's context. */
async function byHand(
  granter: Actor,
  text: string,
  values: unknown[],
): Promise<{ changed: number } | { code: string | undefined; constraint: string | undefined }> {
  try {
    const result = await withContext(
      pool,
      { actor: plainContext(granter, 'roles.assign') },
      (client) => client.query(text, values),
    );
    return { changed: (result as { rowCount: number | null }).rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  pool.on('error', () => undefined);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

// A granter's actor is loaded before the transaction of a change. Under the lock the functions read the
// granter again: someone revoked a moment ago no longer grants, changes or revokes.
describe('a granter who was revoked after their actor was loaded', () => {
  let stale: Actor;
  let third: string;
  let thirdRow: string;
  let grantee: string;

  beforeAll(async () => {
    const ana = await actorOf(seeded('Ana'));
    third = await addPerson('Third', 'user-third');
    thirdRow = await give(third, 'system_admin');
    grantee = await addPerson('Grantee', 'user-grantee');
    // Mara's actor as a request of hers loaded it; then Ana revokes Mara.
    stale = await actorOf(seeded('Mara'));
    await revokeAssignment(pool, ana, { id: seededRow(seeded('Mara')) });
    expect((await actorOf(seeded('Mara'))).assignments).toEqual([]);
  }, LONG_TIMEOUT);

  test('revokes nothing', async () => {
    expect(await reasonOf(revokeAssignment(pool, stale, { id: thirdRow }))).toBe('not-in-table');
    expect((await rowOf(thirdRow)).revoked_at).toBeNull();
  });

  test('changes no end', async () => {
    const end = new Date(Date.now() + 86_400_000);
    expect(await reasonOf(changeAssignmentEnd(pool, stale, { id: thirdRow, endsAt: end }))).toBe(
      'not-in-table',
    );
    expect((await rowOf(thirdRow)).ends_at).toBeNull();
  });

  test('grants nothing', async () => {
    expect(
      await reasonOf(
        grantRole(pool, stale, {
          role: 'editor',
          scope: { type: 'org' },
          to: grantee,
          secondFactor: true,
        }),
      ),
    ).toBe('not-in-table');
    const held = await asAdmin((client) =>
      client.query('select 1 from role_assignment where person_id = $1', [grantee]),
    );
    expect(held.rowCount).toBe(0);
  });
});

describe('a revocation written by hand under a granter context', () => {
  let ana: Actor;
  let row: string;

  beforeAll(async () => {
    ana = await actorOf(seeded('Ana'));
    row = await give(await addPerson('Revoked'), 'editor');
  }, LONG_TIMEOUT);

  test('is refused when it names no revoker', async () => {
    expect(
      await byHand(ana, `update role_assignment set revoked_at = now() where id = $1`, [row]),
    ).toMatchObject({ code: ROW_SECURITY });
    expect((await rowOf(row)).revoked_at).toBeNull();
  });

  test('is refused when it is dated at another moment than its own', async () => {
    for (const moment of [
      `'2001-01-01T00:00:00Z'`,
      `now() - interval '1 minute'`,
      `now() + interval '1 day'`,
    ]) {
      expect(
        await byHand(
          ana,
          `update role_assignment set revoked_at = ${moment}, revoked_by = $2 where id = $1`,
          [row, ana.person],
        ),
        moment,
      ).toMatchObject({ code: ROW_SECURITY });
    }
    expect((await rowOf(row)).revoked_at).toBeNull();
  });

  test('is taken when it names the granter and its own moment', async () => {
    expect(
      await byHand(
        ana,
        `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
        [row, ana.person],
      ),
    ).toEqual({ changed: 1 });
    expect((await rowOf(row)).revoked_by).toBe(ana.person);
  });
});

describe('an assignment that has ended', () => {
  let ana: Actor;
  let ended: string;
  let person: string;

  beforeAll(async () => {
    ana = await actorOf(seeded('Ana'));
    person = await addPerson('Ended', 'user-ended');
    ended = await give(person, 'editor', {
      startsAt: new Date(Date.now() - 7_200_000).toISOString(),
      endsAt: new Date(Date.now() - 3_600_000).toISOString(),
    });
  }, LONG_TIMEOUT);

  test('is not given a later end by hand, by a granter or by the superuser', async () => {
    expect(
      await byHand(
        ana,
        `update role_assignment set ends_at = now() + interval '30 days' where id = $1`,
        [ended],
      ),
    ).toMatchObject(GUARD);
    const bySuperuser = await asAdmin(async (client) => {
      try {
        await client.query(`update role_assignment set ends_at = null where id = $1`, [ended]);
        return 'changed';
      } catch (error) {
        const { code, constraint } = error as { code?: string; constraint?: string };
        return { code, constraint };
      }
    });
    expect(bySuperuser).toEqual(GUARD);
    expect((await rowOf(ended)).ends_at?.getTime()).toBeLessThan(Date.now());
    expect((await actorOf(person)).assignments).toEqual([]);
  });

  test('is not revoked by hand', async () => {
    expect(
      await byHand(
        ana,
        `update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1`,
        [ended, ana.person],
      ),
    ).toMatchObject(GUARD);
    expect((await rowOf(ended)).revoked_at).toBeNull();
  });

  test('leaves the person free to be granted the role again, as a new assignment', async () => {
    const granted = await grantRole(pool, ana, {
      role: 'editor',
      scope: { type: 'org' },
      to: person,
      secondFactor: true,
    });
    expect(granted.id).not.toBe(ended);
    expect((await actorOf(person)).assignments.map((each) => each.role)).toEqual(['editor']);
  });
});

describe('the names on the list of a granter for the organisation', () => {
  test('are there for a holder who has no account, and for nobody who holds nothing and has none', async () => {
    const ana = await actorOf(seeded('Ana'));
    const holder = await addPerson('Holder');
    const row = await give(holder, 'editor');
    const nobody = await addPerson('Nobody');

    const listed = await listAssignments(pool, ana, { include: 'all' });
    const found = listed.find((each) => each.id === row);
    expect(found?.givenName).toBe('Holder');
    expect(found?.familyName).toBe('Example');

    const readable = await withContext(
      pool,
      { actor: plainContext(ana, 'roles.assign') },
      async (client) => {
        const result = (await client.query(
          'select id::text as id from person where id = any($1::uuid[])',
          [[holder, nobody]],
        )) as { rows: { id: string }[] };
        return result.rows.map((each) => each.id);
      },
    );
    expect(readable).toEqual([holder]);
  });
});

// Which roles need a second factor is what the table of roles says, so that a role a System Admin adds
// later waits and is activated like the others.
describe('activation and the roles the table calls staff', () => {
  test('activates a waiting assignment of a staff role the code does not name, and none of a role that is not staff', async () => {
    const person = await addPerson('Waiting', 'user-waiting');
    const staffRole = `probe_staff_${randomUUID().slice(0, 8)}`;
    const plainRole = `probe_plain_${randomUUID().slice(0, 8)}`;
    await asAdmin(async (client) => {
      await client.query(
        `insert into role (key, name, system, automatic, staff) values ($1, 'Probe staff', false, false, true), ($2, 'Probe plain', false, false, false)`,
        [staffRole, plainRole],
      );
      await client.query(
        `insert into role_scope (role, scope_type) values ($1, 'org'), ($2, 'org')`,
        [staffRole, plainRole],
      );
    });
    const staffRow = await give(person, staffRole, { active: false });
    const plainRow = await give(person, plainRole, { active: false });

    const activated = await activateWaiting(pool, { person });

    expect(activated).toEqual([staffRow]);
    expect((await rowOf(staffRow)).active).toBe(true);
    expect((await rowOf(plainRow)).active).toBe(false);
  });
});

describe('what a grant is given', () => {
  let ana: Actor;

  beforeAll(async () => {
    ana = await actorOf(seeded('Ana'));
  }, LONG_TIMEOUT);

  test('a reason of blanks is no reason: none is stored and the audit entry names none', async () => {
    const person = await addPerson('Blank', 'user-blank');
    const granted = await grantRole(pool, ana, {
      role: 'editor',
      scope: { type: 'org' },
      to: person,
      reason: '  \n ',
      secondFactor: true,
    });
    expect((await rowOf(granted.id)).reason).toBeNull();
    const audit = await asAdmin((client) =>
      client.query<{ fields: string[] }>(
        `select fields from audit_event where entity = 'role_assignment' and entity_id = $1`,
        [granted.id],
      ),
    );
    expect(audit.rows[0]?.fields).not.toContain('reason');
  });

  test('an id written in capitals names the same person', async () => {
    const person = await addPerson('Capitals', 'user-capitals');
    const granted = await grantRole(pool, ana, {
      role: 'editor',
      scope: { type: 'org' },
      to: person.toUpperCase(),
      secondFactor: true,
    });
    expect((await rowOf(granted.id)).person_id).toBe(person);
  });
});

// The review found no test that holds what the list gives. The entry of `listAssignments` in the
// specification: the assignments in reach, of one season when asked, ordered by scope, role and start;
// `standing` gives those that stand or wait, `all` adds the revoked and the ended ones.
describe('the list of assignments', () => {
  let ana: Actor;
  let seasonOne: string;
  let seasonTwo: string;
  let people: Record<
    'standing' | 'waiting' | 'ended' | 'revoked' | 'inSeasonOne' | 'inSeasonTwo',
    string
  >;
  let rows: Record<keyof typeof people, string>;

  async function giveInSeason(person: string, role: string, season: string): Promise<string> {
    return asAdmin(async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into role_assignment (person_id, role, scope_type, season_id)
         values ($1, $2, 'season', $3) returning id::text as id`,
        [person, role, season],
      );
      return result.rows[0]?.id ?? '';
    });
  }

  beforeAll(async () => {
    ana = await actorOf(seeded('Ana'));
    const newSeason = (): Promise<string> =>
      asAdmin(async (client) => {
        const result = await client.query<{ id: string }>(
          `insert into season (slug, name, time_zone) values ($1, '{"en":"A season"}', 'Europe/Madrid')
           returning id::text as id`,
          [`list-${randomUUID().slice(0, 12)}`],
        );
        return result.rows[0]?.id ?? '';
      });
    seasonOne = await newSeason();
    seasonTwo = await newSeason();
    people = {
      standing: await addPerson('ListStanding', `user-${randomUUID()}`),
      waiting: await addPerson('ListWaiting', `user-${randomUUID()}`),
      ended: await addPerson('ListEnded', `user-${randomUUID()}`),
      revoked: await addPerson('ListRevoked', `user-${randomUUID()}`),
      inSeasonOne: await addPerson('ListSeasonOne', `user-${randomUUID()}`),
      inSeasonTwo: await addPerson('ListSeasonTwo', `user-${randomUUID()}`),
    };
    const revoked = await give(people.revoked, 'treasurer');
    await revokeAssignment(pool, ana, { id: revoked });
    rows = {
      standing: await give(people.standing, 'treasurer'),
      waiting: await give(people.waiting, 'treasurer', { active: false }),
      ended: await give(people.ended, 'treasurer', {
        startsAt: new Date(Date.now() - 7_200_000).toISOString(),
        endsAt: new Date(Date.now() - 3_600_000).toISOString(),
      }),
      revoked,
      inSeasonOne: await giveInSeason(people.inSeasonOne, 'treasurer', seasonOne),
      inSeasonTwo: await giveInSeason(people.inSeasonTwo, 'coordinator', seasonTwo),
    };
  }, LONG_TIMEOUT);

  test('of those that stand or wait leaves out the ended and the revoked, and marks the waiting', async () => {
    const listed = await listAssignments(pool, ana, { include: 'standing' });
    const ids = listed.map((each) => each.id);
    expect(ids).toContain(rows.standing);
    expect(ids).toContain(rows.waiting);
    expect(ids).toContain(rows.inSeasonOne);
    expect(ids).not.toContain(rows.ended);
    expect(ids).not.toContain(rows.revoked);
    expect(listed.find((each) => each.id === rows.waiting)?.waiting).toBe(true);
    expect(listed.find((each) => each.id === rows.standing)?.waiting).toBe(false);
  });

  test('of all adds the ended and the revoked, with who revoked', async () => {
    const listed = await listAssignments(pool, ana, { include: 'all' });
    const ids = listed.map((each) => each.id);
    for (const id of Object.values(rows)) expect(ids).toContain(id);
    const revoked = listed.find((each) => each.id === rows.revoked);
    expect(revoked?.revokedBy).toBe(ana.person);
    expect(revoked?.revokedAt).not.toBeNull();
    expect(revoked?.givenName).toBe('ListRevoked');
  });

  test('of one season gives the assignments of that season and no other', async () => {
    const listed = await listAssignments(pool, ana, { season: seasonOne, include: 'all' });
    expect(listed.map((each) => each.id)).toEqual([rows.inSeasonOne]);
    expect(listed[0]?.scope).toEqual({ type: 'season', id: seasonOne });
  });

  test('is ordered by scope, the organisation first, then by role, then by start', async () => {
    const listed = await listAssignments(pool, ana, { include: 'all' });
    const lastOfOrganisation = listed.map((each) => each.scope.type).lastIndexOf('org');
    const firstOfSeason = listed.findIndex((each) => each.scope.type === 'season');
    expect(firstOfSeason).toBeGreaterThan(lastOfOrganisation);
    const ofOrganisation = listed.filter((each) => each.scope.type === 'org');
    const roles = ofOrganisation.map((each) => each.role);
    expect(roles).toEqual([...roles].sort());
    const treasurers = ofOrganisation.filter((each) => each.role === 'treasurer');
    const starts = treasurers.map((each) => each.startsAt.getTime());
    expect(starts).toEqual([...starts].sort((one, other) => one - other));
    expect(treasurers.length).toBeGreaterThan(2);
  });

  test('of a granter of one season gives that season and nothing of another', async () => {
    const coordinator = await addPerson('ListCoordinator', `user-${randomUUID()}`);
    await giveInSeason(coordinator, 'coordinator', seasonOne);
    const actor = await actorOf(coordinator);
    const listed = await listAssignments(pool, actor, { include: 'all' });
    const ids = listed.map((each) => each.id);
    expect(ids).toContain(rows.inSeasonOne);
    expect(ids).not.toContain(rows.inSeasonTwo);
    expect(ids).not.toContain(rows.standing);
    expect(listed.find((each) => each.id === rows.inSeasonOne)?.givenName).toBe('ListSeasonOne');
  });

  test('a season named by a text that is no id is refused', async () => {
    expect(
      await reasonOf(listAssignments(pool, ana, { season: 'not-an-id', include: 'all' })),
    ).toBe('scope');
  });
});

// A mutation check found no test for this: with the right to insert, the worker would still be refused by
// row security, which has no policy for it, so only the rights themselves show the difference.
describe('the rights on assignments', () => {
  async function may(role: string, privilege: string): Promise<boolean> {
    return asAdmin(async (client) => {
      const result = await client.query<{ table_wide: boolean; some_column: boolean }>(
        `select has_table_privilege($1, 'role_assignment', $2) as table_wide,
                has_any_column_privilege($1, 'role_assignment', $2) as some_column`,
        [role, privilege],
      );
      return result.rows[0]?.table_wide === true || result.rows[0]?.some_column === true;
    });
  }

  test('the worker reads assignments and writes none, on the table or on any column', async () => {
    expect(await may('worker_rw', 'select')).toBe(true);
    for (const privilege of ['insert', 'update', 'delete', 'truncate']) {
      if (privilege === 'delete' || privilege === 'truncate') {
        const result = await asAdmin((client) =>
          client.query<{ held: boolean }>(
            `select has_table_privilege('worker_rw', 'role_assignment', $1) as held`,
            [privilege],
          ),
        );
        expect(result.rows[0]?.held, privilege).toBe(false);
      } else {
        expect(await may('worker_rw', privilege), privilege).toBe(false);
      }
    }
  });

  test('the public site reads and writes none', async () => {
    for (const privilege of ['select', 'insert', 'update']) {
      expect(await may('web_ro', privilege), privilege).toBe(false);
    }
  });

  test('the staff application writes the columns of a grant and of a change, and deletes nothing', async () => {
    const columns = await asAdmin(async (client) => {
      const result = await client.query<{ column_name: string; privilege_type: string }>(
        `select column_name, privilege_type from information_schema.column_privileges
          where grantee = 'app_rw' and table_name = 'role_assignment'
            and privilege_type in ('INSERT', 'UPDATE')
          order by privilege_type, column_name`,
      );
      return result.rows.map((row) => `${row.privilege_type} ${row.column_name}`);
    });
    expect(columns).toEqual([
      'INSERT active',
      // docs/slices/P2-11.md: a delegation names its source, its one permission and a later start.
      'INSERT delegated_from',
      'INSERT ends_at',
      'INSERT granted_by',
      'INSERT permission',
      'INSERT person_id',
      'INSERT reason',
      // docs/slices/P1-01.md: the region scope.
      'INSERT region_id',
      'INSERT role',
      'INSERT scope_type',
      'INSERT season_id',
      'INSERT starts_at',
      'UPDATE active',
      'UPDATE ends_at',
      'UPDATE revoked_at',
      'UPDATE revoked_by',
    ]);
    const result = await asAdmin((client) =>
      client.query<{ held: boolean }>(
        `select has_table_privilege('app_rw', 'role_assignment', 'delete') as held`,
      ),
    );
    expect(result.rows[0]?.held).toBe(false);
  });
});
