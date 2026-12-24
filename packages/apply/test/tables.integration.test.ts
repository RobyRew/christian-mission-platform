/**
 * Acceptance test 24 of docs/slices/P1-12.md (decision 7; the migration 0021_application.sql):
 * `TABLE_CLASSES` names the ten tables of the slice with their classes; row security is enabled and forced
 * on each; the four of class C3 carry `key_id` and `sealed`, neither nullable, and the six of class C2
 * carry no sealed column; `web_ro` and `worker_rw` hold no right on any of the ten, on the table or on a
 * column, but the three columns of `application` the daily digest counts by (0029_notices.sql).
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { sealColumnsMissing, TABLE_CLASSES } from '../../db/src/classes.ts';
import { withClient } from '../../db/src/client.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 120_000;

const C2_TABLES = [
  'application',
  'application_event',
  'consent',
  'guardian_consent_request',
  'dependent',
  'document',
] as const;
const C3_TABLES = [
  'application_medical',
  'application_pastor',
  'application_guardian',
  'application_sensitive_answer',
] as const;
const TEN = [...C2_TABLES, ...C3_TABLES];

// A migrated database of the file's own; support.ts is left aside, since nothing here calls a service.
let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The rows of a statement run by the superuser. */
function adminRows<R extends Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<R[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<R>(text, values)).rows,
  );
}

interface Column extends Record<string, unknown> {
  name: string;
  nullable: boolean;
}

function columnsOf(table: string): Promise<Column[]> {
  return adminRows<Column>(
    `select column_name as name, is_nullable = 'YES' as nullable
       from information_schema.columns
      where table_schema = 'public' and table_name = $1
      order by ordinal_position`,
    [table],
  );
}

describe('test 24: the tables of the slice and their classes', () => {
  test('TABLE_CLASSES names the six tables of class C2 and the four of class C3', () => {
    for (const table of C2_TABLES) expect([table, TABLE_CLASSES[table]]).toEqual([table, 'C2']);
    for (const table of C3_TABLES) expect([table, TABLE_CLASSES[table]]).toEqual([table, 'C3']);
  });

  test('the database holds the ten, with row security enabled and forced on each', async () => {
    const rows = await adminRows<{ name: string; enabled: boolean; forced: boolean }>(
      `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and c.relname = any ($1::text[])
        order by c.relname`,
      [TEN],
    );

    expect(rows.map((row) => row.name)).toEqual([...TEN].sort());
    for (const row of rows) expect(row).toEqual({ name: row.name, enabled: true, forced: true });
  });

  test('each table of class C3 carries key_id and sealed, neither nullable', async () => {
    for (const table of C3_TABLES) {
      const columns = await columnsOf(table);
      expect(columns.length).toBeGreaterThan(0);
      expect([table, sealColumnsMissing(columns)]).toEqual([table, []]);
      const sealed = columns.find((column) => column.name === 'sealed');
      const key = columns.find((column) => column.name === 'key_id');
      expect([table, sealed?.nullable, key?.nullable]).toEqual([table, false, false]);
    }
  });

  test('the sealed value of a C3 table is bytes, and its key names a key of c3_key', async () => {
    const rows = await adminRows<{ table_name: string; data_type: string }>(
      `select table_name, data_type from information_schema.columns
        where table_schema = 'public' and column_name = 'sealed' and table_name = any ($1::text[])
        order by table_name`,
      [[...C3_TABLES]],
    );
    expect(rows).toEqual(
      [...C3_TABLES].sort().map((table) => ({ table_name: table, data_type: 'bytea' })),
    );
    const references = await adminRows<{ table_name: string }>(
      `select c.conrelid::regclass::text as table_name
         from pg_constraint c
        where c.contype = 'f' and c.confrelid = 'public.c3_key'::regclass
          and c.conrelid::regclass::text = any ($1::text[])
        order by 1`,
      [[...C3_TABLES]],
    );
    expect(references.map((row) => row.table_name)).toEqual([...C3_TABLES].sort());
  });

  test('no table of class C2 of the slice has a sealed column', async () => {
    for (const table of C2_TABLES) {
      const columns = await columnsOf(table);
      expect(columns.length).toBeGreaterThan(0);
      expect([table, columns.some((column) => column.name === 'sealed')]).toEqual([table, false]);
    }
  });
});

describe('test 24: what web_ro and worker_rw hold on the ten', () => {
  test.each(['web_ro', 'worker_rw'] as const)(
    '%s holds no right on a table of the ten, nor on a column but those the digest counts by',
    async (role) => {
      const rights = await adminRows<{ name: string; table_right: boolean; column_right: boolean }>(
        `select t as name,
              has_table_privilege($1, 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                as table_right,
              has_any_column_privilege($1, 'public.' || t, 'SELECT, INSERT, UPDATE, REFERENCES') as column_right
         from unnest($2::text[]) as t
        order by t`,
        [role, TEN],
      );

      expect(rights).toHaveLength(TEN.length);
      const held = rights.filter((row) => row.table_right || row.column_right);
      expect(held).toEqual(
        role === 'worker_rw'
          ? [{ name: 'application', table_right: false, column_right: true }]
          : [],
      );
    },
  );

  test('worker_rw may read of an application its season, its status and when it was sent, and write nothing', async () => {
    const rights = await adminRows<{ column: string; reads: boolean; writes: boolean }>(
      `select a.attname::text as "column",
              has_column_privilege('worker_rw', a.attrelid, a.attnum, 'SELECT') as reads,
              has_column_privilege('worker_rw', a.attrelid, a.attnum, 'INSERT, UPDATE, REFERENCES') as writes
         from pg_attribute a
        where a.attrelid = 'public.application'::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attname`,
    );
    expect(rights.filter((row) => row.reads).map((row) => row.column)).toEqual([
      'season_id',
      'status',
      'submitted_at',
    ]);
    expect(rights.some((row) => row.writes)).toBe(false);
  });

  test('the question is able to answer yes: app_rw reads the application, worker_rw reads the outbox', async () => {
    const rights = await adminRows<{
      app: boolean;
      worker: boolean;
    }>(`select has_table_privilege('app_rw', 'public.application', 'SELECT') as app,
              has_any_column_privilege('worker_rw', 'public.email_outbox', 'SELECT') as worker`);
    expect(rights).toEqual([{ app: true, worker: true }]);
  });
});

/** The SQLSTATE and the constraint of the error a statement run by the superuser ends with. */
async function adminRefusal(
  text: string,
  values: unknown[],
): Promise<{ code: string; constraint: string }> {
  try {
    await adminRows(text, values);
  } catch (error) {
    const fields = (typeof error === 'object' && error !== null ? error : {}) as Record<
      string,
      unknown
    >;
    const asText = (value: unknown): string => (typeof value === 'string' ? value : '');
    return { code: asText(fields['code']), constraint: asText(fields['constraint']) };
  }
  return { code: '', constraint: '' };
}

describe("test 24: a dependent's T-shirt size is one of the sizes of a child or of an adult", () => {
  // The row names an application that does not exist: the column's check is evaluated as the row is
  // written, the foreign key at the end of the statement, so a size outside the list is refused by its
  // check and a size of the list reaches the foreign key. Nothing is written either way.
  const INSERT = `insert into dependent (application_id, position, name, age, tshirt_size)
                  values (gen_random_uuid(), 0, 'Child Example', 7, $1)`;
  const CHECK_VIOLATION = '23514';
  const FOREIGN_KEY_VIOLATION = '23503';

  test.each(['2-4', '5-6', '7-8', '9-11', '12-14', 'xs', 'm', 'xl', 'xxxl'])(
    '%s passes the check of the size',
    async (size) => {
      expect(await adminRefusal(INSERT, [size])).toEqual({
        code: FOREIGN_KEY_VIOLATION,
        constraint: 'dependent_application_id_fkey',
      });
    },
  );

  test.each(['xxxxl', '2-3', '12-15', 'XL', '7-8 ', ''])(
    '%j is refused by the check of the size',
    async (size) => {
      expect(await adminRefusal(INSERT, [size])).toEqual({
        code: CHECK_VIOLATION,
        constraint: 'dependent_tshirt_size_check',
      });
    },
  );

  test('a child of two or more has a size, and a baby may have none', async () => {
    const without = `insert into dependent (application_id, position, name, age)
                     values (gen_random_uuid(), 0, 'Child Example', $1)`;
    expect(await adminRefusal(without, [2])).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'dependent_size_of_age',
    });
    expect(await adminRefusal(without, [1])).toEqual({
      code: FOREIGN_KEY_VIOLATION,
      constraint: 'dependent_application_id_fkey',
    });
  });
});
