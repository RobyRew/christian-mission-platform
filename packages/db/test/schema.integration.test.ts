import { getTableConfig } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLES } from '../src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, 60_000);

afterAll(async () => {
  await database.drop();
}, 60_000);

interface Column {
  name: string;
  type: string;
  nullable: boolean;
}

/** The names PostgreSQL gives a type, for the names Drizzle writes. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  time: 'time without time zone',
};

/** The columns of a table as the migrated database has them. */
async function columnsInDatabase(table: string): Promise<Column[]> {
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  try {
    const found = await client.query<Column>(
      `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable
         from pg_attribute a
        where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attname`,
      [table],
    );
    return found.rows;
  } finally {
    await client.end();
  }
}

describe('the Drizzle schema and the migrated database', () => {
  for (const [name, table] of Object.entries(TABLES)) {
    test(`agree on the columns of ${name}, their types and which may be empty`, async () => {
      const described: Column[] = getTableConfig(table)
        .columns.map((column) => {
          const type = column.getSQLType();
          return { name: column.name, type: TYPE_NAMES[type] ?? type, nullable: !column.notNull };
        })
        .sort((one, other) => (one.name < other.name ? -1 : 1));

      expect(getTableConfig(table).name).toBe(name);
      expect(described).toEqual(await columnsInDatabase(name));
    });
  }
});
