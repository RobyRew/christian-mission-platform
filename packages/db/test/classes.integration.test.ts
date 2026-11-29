import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { sealColumnsMissing, TABLE_CLASSES } from '../src/classes.ts';
import { TABLES } from '../src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, 60_000);

afterAll(async () => {
  await database.drop();
}, 60_000);

async function rows<T extends pg.QueryResultRow>(text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

describe('the class of every table', () => {
  test('names each table of the database once, the ledger included, and no table that is not there', async () => {
    const tables = await rows<{ name: string }>(
      `select c.relname as name
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
        order by 1`,
    );

    expect(tables.map((table) => table.name)).toEqual(Object.keys(TABLE_CLASSES).sort());
  });

  test('has row security enabled and forced on every table of class C2 or C3, and on no other', async () => {
    const tables = await rows<{ name: string; enabled: boolean; forced: boolean }>(
      `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')`,
    );

    for (const table of tables) {
      const personal = ['C2', 'C3'].includes(TABLE_CLASSES[table.name] ?? '');
      expect([table.name, table.enabled, table.forced]).toEqual([table.name, personal, personal]);
    }
    // The list would pass on an empty database: it has to hold a personal table for this to say anything.
    expect(tables.map((table) => TABLE_CLASSES[table.name])).toContain('C2');
  });
});

describe('the tables as Drizzle describes them', () => {
  test('are the tables of the database, the ledger aside', () => {
    const described = Object.keys(TABLES).sort();
    const classed = Object.keys(TABLE_CLASSES)
      .filter((name) => TABLE_CLASSES[name] !== 'ledger')
      .sort();

    expect(described).toEqual(classed);
  });
});

describe('the sealed columns of a table of class C3 (docs/slices/P0-10.md, decision 14)', () => {
  interface Column {
    name: string;
    nullable: boolean;
  }

  // The columns of the tables of a database as the rule reads them.
  async function columnsOf(table: string): Promise<Column[]> {
    const found = await rows<{ name: string; nullable: string }>(
      `select column_name as name, is_nullable as nullable
         from information_schema.columns
        where table_schema = 'public' and table_name = '${table}'`,
    );
    return found.map((column) => ({ name: column.name, nullable: column.nullable === 'YES' }));
  }

  // What each table of class C3 lacks, by the classes given and a reader of a table's columns. The rule
  // of the class test, apart from the one list of classes it is asked about.
  async function sealFaults(
    classes: Readonly<Record<string, string>>,
    read: (table: string) => Promise<Column[]>,
  ): Promise<Record<string, string[]>> {
    const faults: Record<string, string[]> = {};
    for (const table of Object.keys(classes).filter((name) => classes[name] === 'C3')) {
      const columns = await read(table);
      // A table the database does not hold has no column: it lacks both.
      const missing = sealColumnsMissing(columns);
      if (missing.length > 0) faults[table] = missing;
    }
    return faults;
  }

  test('lacks nothing on every table of class C3 the database holds', async () => {
    expect(await sealFaults(TABLE_CLASSES, columnsOf)).toEqual({});
  });

  // Added after the review of the slice: no table is of class C3 yet, so the test above asks about none.
  // The same rule over a list of classes that names some.
  test('finds, among tables of several classes, the ones of class C3 that lack a sealed column', async () => {
    const client = new pg.Client({ connectionString: database.urls.admin });
    await client.connect();
    try {
      await client.query(
        'create temp table rule_ok (id uuid, key_id uuid not null, sealed bytea not null)',
      );
      await client.query('create temp table rule_no_key (id uuid, sealed bytea not null)');
      await client.query('create temp table rule_null (id uuid, key_id uuid, sealed bytea)');
      await client.query('create temp table rule_plain (id uuid)');
      const read = async (table: string): Promise<Column[]> => {
        const found = await client.query<{ name: string; nullable: string }>(
          `select column_name as name, is_nullable as nullable
             from information_schema.columns
            where table_name = $1 and table_schema like 'pg_temp%'`,
          [table],
        );
        return found.rows.map((column) => ({
          name: column.name,
          nullable: column.nullable === 'YES',
        }));
      };

      expect(
        await sealFaults(
          {
            rule_ok: 'C3',
            rule_no_key: 'C3',
            rule_null: 'C3',
            // Of another class: not asked about, whatever it lacks.
            rule_plain: 'C1',
            // Classed and not in the database.
            rule_absent: 'C3',
          },
          read,
        ),
      ).toEqual({
        rule_no_key: ['key_id'],
        rule_null: ['key_id', 'sealed'],
        rule_absent: ['key_id', 'sealed'],
      });
    } finally {
      await client.end();
    }
  });

  test('passes c3_key and rate_counter as class C1, and both are tables of the database', async () => {
    expect(TABLE_CLASSES['c3_key']).toBe('C1');
    expect(TABLE_CLASSES['rate_counter']).toBe('C1');
    expect((await columnsOf('c3_key')).length).toBeGreaterThan(0);
    expect((await columnsOf('rate_counter')).length).toBeGreaterThan(0);
  });

  test('names what a table lacks: a missing column, and a column that may be null', () => {
    const column = (name: string, nullable = false): Column => ({ name, nullable });
    const person = column('person');

    expect(sealColumnsMissing([person, column('key_id'), column('sealed')])).toEqual([]);
    expect(sealColumnsMissing([person, column('sealed')])).toEqual(['key_id']);
    expect(sealColumnsMissing([person, column('key_id')])).toEqual(['sealed']);
    expect(sealColumnsMissing([person])).toEqual(['key_id', 'sealed']);
    expect(sealColumnsMissing([person, column('key_id', true), column('sealed')])).toEqual([
      'key_id',
    ]);
    expect(sealColumnsMissing([person, column('key_id'), column('sealed', true)])).toEqual([
      'sealed',
    ]);
  });

  test('fails on tables built as a C3 table could be, without key_id, without sealed, or with either nullable', async () => {
    const client = new pg.Client({ connectionString: database.urls.admin });
    await client.connect();
    try {
      await client.query(
        'create temp table seal_ok (id uuid, key_id uuid not null, sealed bytea not null)',
      );
      await client.query('create temp table seal_no_key (id uuid, sealed bytea not null)');
      await client.query('create temp table seal_no_sealed (id uuid, key_id uuid not null)');
      await client.query('create temp table seal_null (id uuid, key_id uuid, sealed bytea)');
      const missing = async (table: string): Promise<string[]> => {
        const found = await client.query<{ name: string; nullable: string }>(
          `select column_name as name, is_nullable as nullable
             from information_schema.columns
            where table_name = $1 and table_schema like 'pg_temp%'`,
          [table],
        );
        return sealColumnsMissing(
          found.rows.map((column) => ({ name: column.name, nullable: column.nullable === 'YES' })),
        );
      };

      expect(await missing('seal_ok')).toEqual([]);
      expect(await missing('seal_no_key')).toEqual(['key_id']);
      expect(await missing('seal_no_sealed')).toEqual(['sealed']);
      expect(await missing('seal_null')).toEqual(['key_id', 'sealed']);
    } finally {
      await client.end();
    }
  });
});
