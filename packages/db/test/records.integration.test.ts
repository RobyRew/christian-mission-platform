import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withContext } from '../src/context.ts';
import type { Context } from '../src/context.ts';
import { recordAccess, recordChange } from '../src/records.ts';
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

const PERSON_CONTEXT: Context = {
  actor: { person: ACTOR, permissions: [], regions: [], seasons: [], teams: [] },
};
const SYSTEM_CONTEXT: Context = { system: 'retention' };
// A system context both services run (0075: `ctx_system()` gives a value only to a session of a role that
// runs it, and `retention` is the worker's alone).
const SHARED_SYSTEM_CONTEXT: Context = { system: 'chat-service' };
const TEAM = '8c1d5e42-6f0b-4f43-9a3e-1b7d2c9e4a55';

interface AuditRow {
  actor_person: string | null;
  actor_system: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
}

interface AccessRow {
  actor_person: string | null;
  actor_system: string | null;
  kind: string;
  subject: string;
  filter: unknown;
  row_count: number;
}

async function auditRows(entity: string): Promise<AuditRow[]> {
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  try {
    const result = await client.query<AuditRow>(
      'SELECT actor_person, actor_system, action, entity, entity_id, fields FROM audit_event WHERE entity = $1 ORDER BY id',
      [entity],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

async function accessRows(subject: string): Promise<AccessRow[]> {
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  try {
    const result = await client.query<AccessRow>(
      'SELECT actor_person, actor_system, kind, subject, filter, row_count FROM data_access_event WHERE subject = $1 ORDER BY id',
      [subject],
    );
    return result.rows;
  } finally {
    await client.end();
  }
}

// The one row of a list, or a failed test.
function only<T>(list: T[]): T {
  const [first, ...rest] = list;
  if (first === undefined || rest.length > 0) {
    throw new Error(`expected one row, found ${String(list.length)}`);
  }
  return first;
}

describe('recordChange and recordAccess against the record tables', () => {
  test.each(['app', 'worker'] as const)(
    'recordChange as %s_rw under a person writes a row whose actor is the context person',
    async (which) => {
      const entity = `example_change_person_${which}`;
      await withClient(database.urls[which], (client) =>
        withContext(client, PERSON_CONTEXT, (inside) =>
          recordChange(inside, {
            action: 'example_change.update',
            entity,
            entityId: TEAM,
            fields: ['given_name', 'family_name'],
          }),
        ),
      );
      expect(only(await auditRows(entity))).toEqual({
        actor_person: ACTOR,
        actor_system: null,
        action: 'example_change.update',
        entity,
        entity_id: TEAM,
        fields: ['given_name', 'family_name'],
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['app', 'worker'] as const)(
    'recordChange as %s_rw under a system context writes a row whose actor is the context name',
    async (which) => {
      const entity = `example_change_system_${which}`;
      await withClient(database.urls[which], (client) =>
        withContext(client, SHARED_SYSTEM_CONTEXT, (inside) =>
          recordChange(inside, { action: 'example_change.purge', entity }),
        ),
      );
      expect(only(await auditRows(entity))).toEqual({
        actor_person: null,
        actor_system: 'chat-service',
        action: 'example_change.purge',
        entity,
        entity_id: null,
        fields: [],
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['app', 'worker'] as const)(
    'recordChange as %s_rw with no context is refused and leaves no row',
    async (which) => {
      const entity = `example_change_bare_${which}`;
      await withClient(database.urls[which], async (client) => {
        await expect(
          recordChange(client, { action: 'example_change.update', entity }),
        ).rejects.toThrow();
      });
      expect(await auditRows(entity)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a change whose transaction is rolled back leaves no record, and one that commits leaves one',
    async () => {
      const entity = 'example_change_rollback';
      await withClient(database.urls.app, async (client) => {
        await expect(
          withContext(client, PERSON_CONTEXT, async (inside) => {
            await recordChange(inside, { action: 'example_change.update', entity });
            throw new Error('the work after the record fails');
          }),
        ).rejects.toThrow('the work after the record fails');
        expect(await auditRows(entity)).toEqual([]);

        await withContext(client, PERSON_CONTEXT, (inside) =>
          recordChange(inside, { action: 'example_change.update', entity }),
        );
      });
      expect(await auditRows(entity)).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test.each(['app', 'worker'] as const)(
    'recordAccess as %s_rw writes kind, subject, filter and row_count as given',
    async (which) => {
      const subject = `example_access_${which}`;
      await withClient(database.urls[which], (client) =>
        withContext(client, PERSON_CONTEXT, async (inside) => {
          await recordAccess(inside, {
            kind: 'read',
            subject,
            filter: { team: TEAM, search: true, active: false, ids: [1, 2] },
            rowCount: 3,
          });
          await recordAccess(inside, { kind: 'export', subject, rowCount: 0 });
        }),
      );
      const written = await accessRows(subject);
      expect(written).toHaveLength(2);
      expect(written[0]).toEqual({
        actor_person: ACTOR,
        actor_system: null,
        kind: 'read',
        subject,
        filter: { team: TEAM, search: true, active: false, ids: [1, 2] },
        row_count: 3,
      });
      expect(written[1]).toEqual({
        actor_person: ACTOR,
        actor_system: null,
        kind: 'export',
        subject,
        filter: {},
        row_count: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'recordAccess under a system context writes the context name, and with no context it is refused',
    async () => {
      const subject = 'example_access_system';
      await withClient(database.urls.worker, async (client) => {
        await withContext(client, SYSTEM_CONTEXT, (inside) =>
          recordAccess(inside, { kind: 'read', subject, rowCount: 5 }),
        );
        await expect(
          recordAccess(client, { kind: 'read', subject: `${subject}_bare`, rowCount: 1 }),
        ).rejects.toThrow();
      });
      expect(only(await accessRows(subject))).toMatchObject({
        actor_person: null,
        actor_system: 'retention',
        row_count: 5,
      });
      expect(await accessRows(`${subject}_bare`)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'an access rolled back with its transaction leaves no record',
    async () => {
      const subject = 'example_access_rollback';
      await withClient(database.urls.app, async (client) => {
        await expect(
          withContext(client, PERSON_CONTEXT, async (inside) => {
            await recordAccess(inside, { kind: 'read', subject, rowCount: 1 });
            throw new Error('the read after the record fails');
          }),
        ).rejects.toThrow('the read after the record fails');
      });
      expect(await accessRows(subject)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
