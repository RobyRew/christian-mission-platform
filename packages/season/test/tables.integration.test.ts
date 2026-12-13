/**
 * Acceptance test 21 of docs/slices/P1-01.md, part 1 ("The migration", `classes.ts`, `schema.ts`): the
 * tables of the season engine have their classes, the personal one its forced row security, and the Drizzle
 * description agrees with the migrated database on their columns, keys and references.
 */
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { QueryResultRow } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../../db/src/classes.ts';
import { withClient } from '../../db/src/client.ts';
import { TABLES } from '../../db/src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;

/** The tables this slice adds, with the class decision 4, 5, 6, 9 and 11 give each. */
const NEW_TABLES = {
  region: 'C1',
  country_region: 'C1',
  season_cost: 'C1',
  season_state_text: 'C1',
  season_transition: 'C1',
  season_region_contact: 'C2',
} as const;

type NewTable = keyof typeof NEW_TABLES;

const NEW_TABLE_NAMES = Object.keys(NEW_TABLES) as NewTable[];

/** The columns decision 3 adds to `season`. */
const NEW_SEASON_COLUMNS = ['start_hour', 'auto_advance', 'version', 'hero_asset_id', 'hero_alt'];

/** The names PostgreSQL gives a type, for the names Drizzle writes. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  time: 'time without time zone',
};

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function rows<T extends QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

function described(name: NewTable | 'season'): PgTable {
  return TABLES[name];
}

interface Column {
  name: string;
  type: string;
  nullable: boolean;
  /** `a` for an identity always generated, `s` for a stored generated column, empty otherwise. */
  generated: string;
}

async function columnsInDatabase(table: string): Promise<Column[]> {
  return rows<Column>(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable,
            case when a.attidentity = 'a' then 'a' when a.attgenerated = 's' then 's' else '' end as generated
       from pg_attribute a
      where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attnum > 0 and not a.attisdropped
      order by a.attname`,
    [table],
  );
}

function columnsDescribed(table: PgTable): Column[] {
  return getTableConfig(table)
    .columns.map((column) => {
      const type = column.getSQLType();
      let generated = '';
      if (column.generatedIdentity?.type === 'always') generated = 'a';
      else if (column.generated !== undefined) generated = 's';
      return {
        name: column.name,
        type: TYPE_NAMES[type] ?? type,
        nullable: !column.notNull,
        generated,
      };
    })
    .sort((one, other) => (one.name < other.name ? -1 : 1));
}

/** The columns of the primary key of a table in the database, in the key's order. */
async function primaryKeyInDatabase(table: string): Promise<string[]> {
  const found = await rows<{ name: string }>(
    `select a.attname as name
       from pg_constraint c
       cross join lateral unnest(c.conkey) with ordinality as k (attnum, position)
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      where c.conrelid = ('public.' || quote_ident($1))::regclass and c.contype = 'p'
      order by k.position`,
    [table],
  );
  return found.map((row) => row.name);
}

function primaryKeyDescribed(table: PgTable): string[] {
  const config = getTableConfig(table);
  const composite = config.primaryKeys.flatMap((key) => key.columns.map((column) => column.name));
  const single = config.columns.filter((column) => column.primary).map((column) => column.name);
  return [...composite, ...single];
}

/** Each reference of a table as `columns -> table(columns)`, sorted. */
async function referencesInDatabase(table: string): Promise<string[]> {
  const found = await rows<{ reference: string }>(
    `select (select string_agg(a.attname, ',' order by k.position)
               from unnest(c.conkey) with ordinality as k (attnum, position)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
            || ' -> ' || f.relname || '('
            || (select string_agg(a.attname, ',' order by k.position)
                  from unnest(c.confkey) with ordinality as k (attnum, position)
                  join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
            || ')' as reference
       from pg_constraint c
       join pg_class f on f.oid = c.confrelid
      where c.conrelid = ('public.' || quote_ident($1))::regclass and c.contype = 'f'`,
    [table],
  );
  return found.map((row) => row.reference).sort();
}

function referencesDescribed(table: PgTable): string[] {
  return getTableConfig(table)
    .foreignKeys.map((key) => {
      const reference = key.reference();
      const columns = reference.columns.map((column) => column.name).join(',');
      const foreign = reference.foreignColumns.map((column) => column.name).join(',');
      return `${columns} -> ${getTableConfig(reference.foreignTable).name}(${foreign})`;
    })
    .sort();
}

describe('test 21: the classes of the new tables', () => {
  test('TABLE_CLASSES names each new table with its class, and season as C1', () => {
    for (const name of NEW_TABLE_NAMES) {
      expect([name, TABLE_CLASSES[name]]).toEqual([name, NEW_TABLES[name]]);
    }
    expect(TABLE_CLASSES['season']).toBe('C1');
  });

  test(
    'each new table is a table of the migrated database',
    async () => {
      const found = await rows<{ name: string }>(
        `select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname = any ($1)`,
        [NEW_TABLE_NAMES],
      );
      expect(found.map((row) => row.name).sort()).toEqual([...NEW_TABLE_NAMES].sort());
    },
    LONG_TIMEOUT,
  );

  test(
    'the C2 table has row security enabled and forced, and the C1 tables have none',
    async () => {
      const found = await rows<{ name: string; enabled: boolean; forced: boolean }>(
        `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname = any ($1)`,
        [NEW_TABLE_NAMES],
      );
      const security = Object.fromEntries(
        found.map((row) => [row.name, { enabled: row.enabled, forced: row.forced }]),
      );

      expect(security['season_region_contact']).toEqual({ enabled: true, forced: true });
      for (const name of NEW_TABLE_NAMES.filter((table) => NEW_TABLES[table] === 'C1')) {
        expect([name, security[name]]).toEqual([name, { enabled: false, forced: false }]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the C2 table has policies for app_rw',
    async () => {
      const found = await rows<{ name: string; command: string; roles: string[] }>(
        `select policyname as name, cmd as command, roles::text[] as roles from pg_policies
          where schemaname = 'public' and tablename = 'season_region_contact'`,
      );
      // The owner's policies: 0039's for its definer function campaign_contacts, and the two 0055 gives the
      // functions of the data lifecycle. Every other policy is for app_rw.
      const owners = found.filter((policy) => policy.roles.includes('migrator'));
      expect(owners.map((policy) => policy.name)).toContain('season_region_contact_owner');
      for (const policy of owners) {
        expect(policy.roles, policy.name).toEqual(['migrator']);
        // The one removal is the retention job's, through the lifecycle's functions (0055).
        expect(policy.command, policy.name).toBe(
          policy.name === 'season_region_contact_lifecycle_remove' ? 'DELETE' : 'SELECT',
        );
      }
      const others = found.filter((policy) => !policy.roles.includes('migrator'));
      expect(others.length).toBeGreaterThan(0);
      for (const policy of others) expect(policy.roles).toEqual(['app_rw']);
    },
    LONG_TIMEOUT,
  );
});

describe('test 21: the Drizzle description and the migrated database', () => {
  for (const name of NEW_TABLE_NAMES) {
    test(
      `agree on the columns of ${name}, their types, which may be empty and which are generated`,
      async () => {
        const table = described(name);
        expect(getTableConfig(table).name).toBe(name);
        expect(columnsDescribed(table)).toEqual(await columnsInDatabase(name));
      },
      LONG_TIMEOUT,
    );

    test(
      `agree on the primary key and the references of ${name}`,
      async () => {
        const table = described(name);
        expect(primaryKeyDescribed(table)).toEqual(await primaryKeyInDatabase(name));
        expect(referencesDescribed(table)).toEqual(await referencesInDatabase(name));
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'agree on the columns decision 3 adds to season',
    async () => {
      const inDatabase = (await columnsInDatabase('season')).filter((column) =>
        NEW_SEASON_COLUMNS.includes(column.name),
      );
      const inDrizzle = columnsDescribed(described('season')).filter((column) =>
        NEW_SEASON_COLUMNS.includes(column.name),
      );

      expect(inDatabase.map((column) => column.name).sort()).toEqual(
        [...NEW_SEASON_COLUMNS].sort(),
      );
      expect(inDrizzle).toEqual(inDatabase);
      expect(await referencesInDatabase('season')).toContain('hero_asset_id -> media_asset(id)');
      expect(referencesDescribed(described('season'))).toContain(
        'hero_asset_id -> media_asset(id)',
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'agree on the region of an assignment',
    async () => {
      const inDatabase = (await columnsInDatabase('role_assignment')).find(
        (column) => column.name === 'region_id',
      );
      const inDrizzle = columnsDescribed(TABLES.role_assignment).find(
        (column) => column.name === 'region_id',
      );

      expect(inDatabase).toEqual({
        name: 'region_id',
        type: 'uuid',
        nullable: true,
        generated: '',
      });
      expect(inDrizzle).toEqual(inDatabase);
      expect(await referencesInDatabase('role_assignment')).toContain('region_id -> region(id)');
      expect(referencesDescribed(TABLES.role_assignment)).toContain('region_id -> region(id)');
    },
    LONG_TIMEOUT,
  );
});
