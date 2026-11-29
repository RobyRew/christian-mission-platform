import { CONDITIONS, PERMISSION_KEYS, ROLE_KEYS, ROLES } from '@platform/core/access/catalogue';
import { REACHES } from '@platform/core/access/scopes';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { CONDITION_NAME, PERMISSION_KEY } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-02b.md, acceptance tests 24 to 28: the tables of roles and permissions against the
// catalogue in code, and what the database holds true of a role assignment.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK = '23514';

let database: MigratedDatabase;
let person: string;
let season: string;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    const people = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Ada', 'Example', 'staff') returning id`,
    );
    const seasons = await client.query<{ id: string }>(
      `insert into season (slug, name, time_zone) values ('access-season', '{"en":"Access"}', 'UTC') returning id`,
    );
    person = people.rows[0]?.id ?? '';
    season = seasons.rows[0]?.id ?? '';
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function rows<T extends Record<string, unknown>>(url: string, text: string): Promise<T[]> {
  return withClient(url, async (client) => (await client.query<T>(text)).rows);
}

/** The error a statement ends with; fails the test when the statement goes through. */
async function refusal(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<{ code: string | undefined; constraint: string | undefined }> {
  return withClient(url, async (client) => {
    try {
      await client.query(text, values);
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      return { code, constraint };
    }
    throw new Error(`the statement was not refused: ${text}`);
  });
}

describe('the tables of roles and permissions', () => {
  test(
    'hold the roles of the catalogue, each built in, with its name, its scopes and whether it is automatic and staff',
    async () => {
      const found = await rows(
        database.urls.admin,
        `select key, name, system, automatic, staff,
                (select array_agg(scope_type order by scope_type) from role_scope where role = key) as scopes
           from role order by key`,
      );

      expect(found).toEqual(
        [...ROLE_KEYS].sort().map((key) => ({
          key,
          name: ROLES[key].name,
          system: true,
          automatic: ROLES[key].automatic,
          staff: ROLES[key].staff,
          scopes: [...ROLES[key].scopes].sort(),
        })),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'hold the permissions of the catalogue and no other',
    async () => {
      const found = await rows<{ key: string }>(
        database.urls.admin,
        `select key from permission order by key`,
      );

      expect(found.map((row) => row.key)).toEqual([...PERMISSION_KEYS].sort());
    },
    LONG_TIMEOUT,
  );

  test(
    'hold for each role what the matrix gives it, with the same conditions and the same reach',
    async () => {
      const found = await rows<{
        role: string;
        permission: string;
        conditions: string[];
        reach: string;
      }>(
        database.urls.admin,
        `select role, permission, conditions, reach from role_permission order by role, permission`,
      );
      const expected = ROLE_KEYS.flatMap((role) =>
        ROLE_GRANTS[role].map((grant) => ({
          role: role,
          permission: grant.permission,
          conditions: [...grant.conditions] as string[],
          reach: grant.reach,
        })),
      ).sort((one, other) =>
        one.role === other.role
          ? one.permission < other.permission
            ? -1
            : 1
          : one.role < other.role
            ? -1
            : 1,
      );

      expect(found).toEqual(expected);
      expect(found.length).toBeGreaterThan(150);
    },
    LONG_TIMEOUT,
  );

  test(
    'take every key, condition and reach of the code, each in a form a context carries',
    async () => {
      for (const key of PERMISSION_KEYS) expect(key).toMatch(PERMISSION_KEY);
      for (const condition of CONDITIONS) expect(condition).toMatch(CONDITION_NAME);
      await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        for (const reach of REACHES) {
          await client.query(`update role_permission set reach = $1 where role = 'applicant'`, [
            reach,
          ]);
        }
        await client.query('rollback');
      });
      expect(
        await refusal(
          database.urls.admin,
          `update role_permission set reach = 'galaxy' where role = 'applicant'`,
        ),
      ).toMatchObject({ code: CHECK });
    },
    LONG_TIMEOUT,
  );

  test(
    'make a role a staff role unless it is said not to be',
    async () => {
      await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        const made = await client.query<{ staff: boolean; system: boolean; automatic: boolean }>(
          `insert into role (key, name) values ('helper', 'Helper')
           returning staff, system, automatic`,
        );
        await client.query('rollback');
        expect(made.rows).toEqual([{ staff: true, system: false, automatic: false }]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'refuse a condition that is not of the list, a scope of an unknown kind and a key out of form',
    async () => {
      expect(CONDITIONS).toHaveLength(8);
      expect(
        await refusal(
          database.urls.admin,
          `insert into role_permission (role, permission, conditions) values ('applicant', 'chat.use', '{on_tuesdays}')`,
        ),
      ).toMatchObject({ code: CHECK });
      // Each condition of the code is one the table takes.
      await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        await client.query(
          `insert into role_permission (role, permission, conditions) values ('applicant', 'chat.use', $1)`,
          [[...CONDITIONS]],
        );
        await client.query('rollback');
      });
      expect(
        await refusal(
          database.urls.admin,
          `insert into role_scope (role, scope_type) values ('applicant', 'galaxy')`,
        ),
      ).toMatchObject({ code: CHECK });
      expect(
        await refusal(database.urls.admin, `insert into permission (key) values ('Everything')`),
      ).toMatchObject({ code: CHECK });
    },
    LONG_TIMEOUT,
  );

  test(
    'are read by app_rw and worker_rw, written by neither, and not read by web_ro',
    async () => {
      for (const table of ['role', 'role_scope', 'permission', 'role_permission']) {
        for (const url of [database.urls.app, database.urls.worker, database.urls.backup]) {
          const found = await rows<{ n: number }>(url, `select count(*)::int as n from ${table}`);
          expect(found[0]?.n, table).toBeGreaterThan(0);
        }
        expect(await refusal(database.urls.web, `select count(*) from ${table}`)).toMatchObject({
          code: INSUFFICIENT_PRIVILEGE,
        });
        for (const url of [database.urls.app, database.urls.worker]) {
          expect(await refusal(url, `delete from ${table}`), table).toMatchObject({
            code: INSUFFICIENT_PRIVILEGE,
          });
          expect(await refusal(url, `insert into ${table} default values`), table).toMatchObject({
            code: INSUFFICIENT_PRIVILEGE,
          });
        }
      }
      expect(
        await refusal(database.urls.app, `update role set staff = false where key = 'editor'`),
      ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
      expect(
        await refusal(
          database.urls.app,
          `update role_permission set conditions = '{}' where role = 'system_admin'`,
        ),
      ).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
    },
    LONG_TIMEOUT,
  );
});

describe('a role assignment', () => {
  const assign = `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, $2, $3, $4)`;
  const FOREIGN_KEY = '23503';
  const FITS = { code: FOREIGN_KEY, constraint: 'role_assignment_role_scope_fkey' };
  // Since docs/slices/P1-02.md what an assignment is never changes: its guard refuses a change of role or
  // scope before the foreign key is asked.
  const NEVER_CHANGES = { code: '23514', constraint: 'role_assignment_guard' };

  test(
    'is of a role that exists',
    async () => {
      expect(
        await refusal(database.urls.admin, assign, [person, 'volunteer', 'org', null]),
      ).toEqual(FITS);
      const left = await rows<{ n: number }>(
        database.urls.admin,
        `select count(*)::int as n from role_assignment`,
      );
      expect(left[0]?.n).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'is in a kind of scope its role is held in when it is made, and is not changed into another',
    async () => {
      expect(
        await refusal(database.urls.admin, assign, [person, 'editor', 'season', season]),
      ).toEqual(FITS);
      expect(
        await refusal(database.urls.admin, assign, [person, 'missionary', 'org', null]),
      ).toEqual(FITS);

      await withClient(database.urls.admin, async (client) => {
        await client.query(assign, [person, 'coordinator', 'season', season]);
        await client.query(assign, [person, 'coordinator', 'org', null]);
        await client.query(assign, [person, 'missionary', 'season', season]);
      });
      // Neither its role nor the kind of its scope changes afterwards, into one that fits or not.
      expect(
        await refusal(
          database.urls.admin,
          `update role_assignment set role = 'editor' where person_id = $1 and scope_type = 'season'`,
          [person],
        ),
      ).toEqual(NEVER_CHANGES);
      expect(
        await refusal(
          database.urls.admin,
          `update role_assignment set scope_type = 'org', season_id = null
            where person_id = $1 and role = 'missionary'`,
          [person],
        ),
      ).toEqual(NEVER_CHANGES);
      const kept = await rows<{ role: string; scope_type: string }>(
        database.urls.admin,
        `select role, scope_type from role_assignment order by role, scope_type`,
      );
      expect(kept).toEqual([
        { role: 'coordinator', scope_type: 'org' },
        { role: 'coordinator', scope_type: 'season' },
        { role: 'missionary', scope_type: 'season' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps its role in the kinds of scope it is assigned in, whoever asks',
    async () => {
      // A coordinator is assigned in a season above: the role cannot stop being held in one. The owner of
      // the tables sees no assignment under row security, and is refused all the same.
      for (const url of [database.urls.migrator, database.urls.admin]) {
        expect(
          await refusal(
            url,
            `delete from role_scope where role = 'coordinator' and scope_type = 'season'`,
          ),
        ).toMatchObject({ code: FOREIGN_KEY });
      }
      // A kind of scope nobody is assigned in can go, and come back.
      await withClient(database.urls.migrator, async (client) => {
        await client.query(
          `delete from role_scope where role = 'treasurer' and scope_type = 'season'`,
        );
        await client.query(
          `insert into role_scope (role, scope_type) values ('treasurer', 'season')`,
        );
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'begins and ends at a moment: infinity is none',
    async () => {
      const dated = `insert into role_assignment (person_id, role, scope_type, starts_at, ends_at, revoked_at)
                     values ($1, 'editor', 'org', $2, $3, $4)`;

      for (const values of [
        ['infinity', null, null],
        ['-infinity', null, null],
        ['2027-01-01', 'infinity', null],
        ['2027-01-01', null, 'infinity'],
      ]) {
        expect(await refusal(database.urls.admin, dated, [person, ...values])).toMatchObject({
          code: CHECK,
          constraint: 'role_assignment_moments',
        });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps its role from being removed',
    async () => {
      expect(
        await refusal(database.urls.admin, `delete from role where key = 'coordinator'`),
      ).toMatchObject({ code: FOREIGN_KEY });
    },
    LONG_TIMEOUT,
  );
});
