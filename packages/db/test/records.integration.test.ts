import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withContext } from '../src/context.ts';
import { migratedDatabase } from './support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const RECORD_TABLES = ['audit_event', 'data_access_event'] as const;

// An actor id of the kind a record keeps without a foreign key.
const ACTOR = '3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11';

let database: Migrated;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function rows<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  return withClient(url, async (client) => (await client.query<T>(text)).rows);
}

// The PostgreSQL error code a statement ends with; fails the test when the statement succeeds.
async function refusal(url: string, text: string, values: unknown[] = []): Promise<string> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(text, values);
  } catch (error) {
    return (error as { code?: string }).code ?? 'no-code';
  } finally {
    await client.end();
  }
  throw new Error(`the statement was not refused: ${text}`);
}

// The insert of one valid row into a record table, with the actor columns given by the caller.
function insertInto(
  table: (typeof RECORD_TABLES)[number],
  person: string | null,
  system: string | null,
): string {
  const person_ = person === null ? 'NULL' : `'${person}'`;
  const system_ = system === null ? 'NULL' : `'${system}'`;
  return table === 'audit_event'
    ? `INSERT INTO audit_event (actor_person, actor_system, action, entity, entity_id, fields)
       VALUES (${person_}, ${system_}, 'update', 'person', 'p-1', '{given_name}')`
    : `INSERT INTO data_access_event (actor_person, actor_system, kind, subject, filter, row_count)
       VALUES (${person_}, ${system_}, 'read', 'person', '{}', 2)`;
}

// A snapshot of every row of a record table, to compare a table before and after a refused statement.
async function snapshot(table: string): Promise<unknown[]> {
  return rows(database.urls.admin, `SELECT * FROM ${table} ORDER BY id`);
}

describe('record tables', () => {
  test.each(['app', 'worker'] as const)(
    '%s_rw inserts into both record tables and can neither read, update, delete nor truncate them',
    async (which) => {
      const url = database.urls[which];
      for (const table of RECORD_TABLES) {
        const before = (await snapshot(table)).length;
        // What a service may give a row: what it says. The actor is its context's.
        const says =
          table === 'audit_event'
            ? `INSERT INTO audit_event (action, entity, entity_id, fields)
               VALUES ('update', 'person', 'p-1', '{given_name}')`
            : `INSERT INTO data_access_event (kind, subject, filter, row_count)
               VALUES ('read', 'person', '{}', 2)`;
        await withClient(url, (client) =>
          withContext(
            client,
            { actor: { person: ACTOR, permissions: [], regions: [], seasons: [], teams: [] } },
            (inside) => inside.query(says),
          ),
        );
        const after = await rows<{ actor_person: string | null; actor_system: string | null }>(
          database.urls.admin,
          `SELECT actor_person, actor_system FROM ${table} ORDER BY id DESC LIMIT 1`,
        );
        expect((await snapshot(table)).length, table).toBe(before + 1);
        expect(after[0], table).toEqual({ actor_person: ACTOR, actor_system: null });

        // Naming an actor, a time or a number is not a service's to do; and with no context a row has no
        // actor, which the table refuses.
        expect(await refusal(url, insertInto(table, ACTOR, null)), table).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
        expect(
          await refusal(
            url,
            says.replace('(', '(occurred_at, ').replace('VALUES (', 'VALUES (now(), '),
          ),
          table,
        ).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await refusal(url, says), table).toBe('23514');

        expect(await refusal(url, `SELECT * FROM ${table}`), table).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await refusal(url, `SELECT count(*) FROM ${table}`), table).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
        expect(await refusal(url, `UPDATE ${table} SET occurred_at = occurred_at`), table).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
        expect(await refusal(url, `DELETE FROM ${table}`), table).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await refusal(url, `TRUNCATE ${table}`), table).toBe(INSUFFICIENT_PRIVILEGE);
        expect((await snapshot(table)).length, table).toBe(before + 1);
      }
    },
    LONG_TIMEOUT,
  );

  test.each(['migrator', 'admin'] as const)(
    'an update, a delete and a truncate are refused for %s too, and the rows are as they were',
    async (who) => {
      const url = database.urls[who];
      for (const table of RECORD_TABLES) {
        // Two rows go in through the superuser, so a statement that reached them would show.
        await withClient(database.urls.admin, async (client) => {
          await client.query(insertInto(table, ACTOR, null));
          await client.query(insertInto(table, null, 'seed'));
        });
        const before = await snapshot(table);
        expect(before.length, table).toBeGreaterThanOrEqual(2);

        // Refused whatever the code: for the owner the trigger refuses, for a role without the right the grant does.
        // A column a statement may set: the identity column would be refused before any trigger ran.
        await refusal(url, `UPDATE ${table} SET occurred_at = now()`);
        await refusal(url, `DELETE FROM ${table}`);
        await refusal(url, `DELETE FROM ${table} WHERE id = (SELECT min(id) FROM ${table})`);
        await refusal(url, `TRUNCATE ${table}`);
        await refusal(url, `TRUNCATE ${table} RESTART IDENTITY CASCADE`);

        expect(await snapshot(table), table).toEqual(before);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a row with both actors, or with neither, is refused; so is a negative row_count and a kind other than read or export',
    async () => {
      const admin = database.urls.admin;
      for (const table of RECORD_TABLES) {
        const before = (await snapshot(table)).length;
        // Both actors set, then neither.
        expect(await refusal(admin, insertInto(table, ACTOR, 'seed')), table).toBe(CHECK_VIOLATION);
        expect(await refusal(admin, insertInto(table, null, null)), table).toBe(CHECK_VIOLATION);
        expect((await snapshot(table)).length, table).toBe(before);
      }

      const access = (kind: string, count: number): string =>
        `INSERT INTO data_access_event (actor_person, kind, subject, filter, row_count)
         VALUES ('${ACTOR}', '${kind}', 'person', '{}', ${count})`;
      const beforeAccess = (await snapshot('data_access_event')).length;
      expect(await refusal(admin, access('read', -1))).toBe(CHECK_VIOLATION);
      expect(await refusal(admin, access('write', 1))).toBe(CHECK_VIOLATION);
      expect((await snapshot('data_access_event')).length).toBe(beforeAccess);

      // The accepted values are the control: the refusals above are about the checks.
      await withClient(admin, async (client) => {
        await client.query(access('read', 0));
        await client.query(access('export', 3));
        await client.query(insertInto('audit_event', null, 'seed'));
      });
      expect((await snapshot('data_access_event')).length).toBe(beforeAccess + 2);
    },
    LONG_TIMEOUT,
  );
});
