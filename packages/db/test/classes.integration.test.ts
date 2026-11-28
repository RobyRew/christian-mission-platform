import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../src/classes.ts';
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
