import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { describe, expect, test } from 'vitest';
import { MigrationError, migrate, readMigrations } from '../src/migrate.ts';
import { freshDatabase } from './support/database.ts';

type Fresh = Awaited<ReturnType<typeof freshDatabase>>;

const ONE = '0001_one';
const TWO = '0002_two';
const THREE = '0003_three';

const FILES: Record<string, string> = {
  [`${ONE}.sql`]: 'CREATE TABLE alpha (id integer);\nINSERT INTO alpha VALUES (1);\n',
  [`${TWO}.sql`]: 'CREATE TABLE beta (id integer);\n',
};

const LONG_TIMEOUT = 60_000;

// A value the test relies on, or a failed test.
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('A value the test relies on is missing.');
  return value;
}

// Gives a test a database and a migrations directory of its own and removes both afterwards.
async function inDatabase(
  work: (database: Fresh, directory: string) => Promise<void>,
): Promise<void> {
  const database = await freshDatabase();
  const directory = mkdtempSync(join(tmpdir(), 'migrations-'));
  try {
    await work(database, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    await database.drop();
  }
}

function writeFiles(directory: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(directory, name), content);
  }
}

async function rows<T extends pg.QueryResultRow>(url: string, text: string): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text)).rows;
  } finally {
    await client.end();
  }
}

async function ledger(url: string): Promise<{ name: string; checksum: string }[]> {
  return rows(url, 'SELECT name, checksum FROM schema_migration ORDER BY name');
}

// Names of the tables in the database other than the ledger.
async function userTables(url: string): Promise<string[]> {
  const found = await rows<{ table_name: string }>(
    url,
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema NOT IN ('pg_catalog', 'information_schema') AND table_name <> 'schema_migration'
     ORDER BY table_name`,
  );
  return found.map((row) => row.table_name);
}

// Awaits a promise that is expected to reject and hands back what it rejected with.
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function expectMigrationError(
  error: unknown,
  code: MigrationError['code'],
  migration?: string,
): void {
  expect(error).toBeInstanceOf(MigrationError);
  expect((error as MigrationError).code).toBe(code);
  if (migration !== undefined) {
    expect((error as MigrationError).migration).toBe(migration);
    expect((error as MigrationError).message).toContain(migration);
  }
}

describe('migrate', () => {
  test(
    'applies the files in order on an empty database and records each with its checksum; a second run applies nothing',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, FILES);
        const migrations = readMigrations(directory);

        const first = await migrate({ connectionString: database.url, migrations });

        expect(first).toEqual({ applied: [ONE, TWO], already: [] });
        expect(await ledger(database.url)).toEqual(
          migrations.map(({ name, checksum }) => ({ name, checksum })),
        );
        const stamps = await rows<{ applied_at: Date | null }>(
          database.url,
          'SELECT applied_at FROM schema_migration',
        );
        expect(stamps.every((row) => row.applied_at !== null)).toBe(true);
        expect(await userTables(database.url)).toEqual(['alpha', 'beta']);

        const second = await migrate({ connectionString: database.url, migrations });

        expect(second).toEqual({ applied: [], already: [ONE, TWO] });
        expect(await ledger(database.url)).toHaveLength(2);
        expect(await rows(database.url, 'SELECT id FROM alpha')).toHaveLength(1);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'applies a file added afterwards alone',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, FILES);
        await migrate({ connectionString: database.url, migrations: readMigrations(directory) });
        writeFiles(directory, { [`${THREE}.sql`]: 'CREATE TABLE gamma (id integer);\n' });

        const result = await migrate({
          connectionString: database.url,
          migrations: readMigrations(directory),
        });

        expect(result).toEqual({ applied: [THREE], already: [ONE, TWO] });
        expect((await ledger(database.url)).map((row) => row.name)).toEqual([ONE, TWO, THREE]);
        expect(await userTables(database.url)).toEqual(['alpha', 'beta', 'gamma']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a changed file of an applied migration with changed and applies nothing',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, FILES);
        await migrate({ connectionString: database.url, migrations: readMigrations(directory) });
        const before = await ledger(database.url);
        // The first file gains a line and a new file follows, so a run that applied the new file would show.
        writeFiles(directory, {
          [`${ONE}.sql`]: `${FILES[`${ONE}.sql`]}-- edited after it was applied\n`,
          [`${THREE}.sql`]: 'CREATE TABLE gamma (id integer);\n',
        });

        const error = await rejection(
          migrate({ connectionString: database.url, migrations: readMigrations(directory) }),
        );

        expectMigrationError(error, 'changed', ONE);
        expect(await ledger(database.url)).toEqual(before);
        expect(await userTables(database.url)).toEqual(['alpha', 'beta']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses an applied migration without its file with missing and applies nothing',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, FILES);
        const all = readMigrations(directory);
        await migrate({ connectionString: database.url, migrations: all });
        const before = await ledger(database.url);
        // The second file is left out of the list and a new file takes the third place.
        const third = {
          name: THREE,
          sql: 'CREATE TABLE gamma (id integer);\n',
          checksum: 'c'.repeat(64),
        };

        const error = await rejection(
          migrate({ connectionString: database.url, migrations: [must(all[0]), third] }),
        );

        expectMigrationError(error, 'missing', TWO);
        expect(await ledger(database.url)).toEqual(before);
        expect(await userTables(database.url)).toEqual(['alpha', 'beta']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a new file numbered below an applied one with out-of-order and applies nothing',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, { ...FILES, [`${THREE}.sql`]: 'CREATE TABLE gamma (id integer);\n' });
        const all = readMigrations(directory);
        // Applies the first and the third migration only, as a branch that lacked the second would have.
        await migrate({ connectionString: database.url, migrations: [must(all[0]), must(all[2])] });
        const before = await ledger(database.url);
        writeFiles(directory, { '0004_four.sql': 'CREATE TABLE delta (id integer);\n' });

        const error = await rejection(
          migrate({ connectionString: database.url, migrations: readMigrations(directory) }),
        );

        expectMigrationError(error, 'out-of-order', TWO);
        expect(await ledger(database.url)).toEqual(before);
        expect(await userTables(database.url)).toEqual(['alpha', 'gamma']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves nothing of a failing migration, keeps the ones before it and stops with failed',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, {
          [`${ONE}.sql`]: must(FILES[`${ONE}.sql`]),
          // Creates a table and inserts into it before the statement that fails.
          '0002_broken.sql':
            'CREATE TABLE half (id integer);\nINSERT INTO half VALUES (1);\nINSERT INTO table_that_is_not_there VALUES (1);\n',
          [`${THREE}.sql`]: 'CREATE TABLE gamma (id integer);\n',
        });

        const error = await rejection(
          migrate({ connectionString: database.url, migrations: readMigrations(directory) }),
        );

        expectMigrationError(error, 'failed', '0002_broken');
        expect((error as MigrationError).message).toContain('table_that_is_not_there');
        expect((await ledger(database.url)).map((row) => row.name)).toEqual([ONE]);
        expect(await userTables(database.url)).toEqual(['alpha']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'ends two runs started at the same moment without error and applies each migration once',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, {
          [`${ONE}.sql`]: must(FILES[`${ONE}.sql`]),
          // Holds the lock long enough for the second run to arrive while the first is working.
          [`${TWO}.sql`]: 'SELECT pg_sleep(1);\nCREATE TABLE beta (id integer);\n',
          [`${THREE}.sql`]: 'CREATE TABLE gamma (id integer);\n',
        });
        const migrations = readMigrations(directory);

        const [left, right] = await Promise.all([
          migrate({ connectionString: database.url, migrations }),
          migrate({ connectionString: database.url, migrations }),
        ]);

        const names = migrations.map((migration) => migration.name);
        expect([...left.applied, ...right.applied].sort()).toEqual(names);
        for (const result of [left, right]) {
          expect([...result.applied, ...result.already].sort()).toEqual(names);
        }
        expect((await ledger(database.url)).map((row) => row.name)).toEqual(names);
        expect(await userTables(database.url)).toEqual(['alpha', 'beta', 'gamma']);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stops with failed on a migration that ends the transaction it was given, and records nothing for it',
    async () => {
      await inDatabase(async (database, directory) => {
        writeFiles(directory, {
          [`${ONE}.sql`]: must(FILES[`${ONE}.sql`]),
          '0002_committing.sql':
            'CREATE TABLE early (id integer);\nCOMMIT;\nCREATE TABLE late (id integer);\n',
        });

        const error = await rejection(
          migrate({ connectionString: database.url, migrations: readMigrations(directory) }),
        );

        expect(error).toBeInstanceOf(MigrationError);
        expect((error as MigrationError).code).toBe('failed');
        expect((error as MigrationError).migration).toBe('0002_committing');
        // The ledger does not say the migration was applied: the next run stops on it again.
        expect((await ledger(database.url)).map((row) => row.name)).toEqual([ONE]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'puts the password of the address it was given into no error',
    async () => {
      await inDatabase(async (database, directory) => {
        const secret = 'Zq7-not-a-real-password-91';
        const unreachable = new URL(database.url);
        unreachable.password = secret;
        unreachable.port = '1';
        unreachable.searchParams.delete('host');
        if (unreachable.hostname === '') unreachable.hostname = '127.0.0.1';

        const real = decodeURIComponent(new URL(database.url).password);
        const secrets = [secret, unreachable.toString(), database.url];
        if (real !== '') secrets.push(real);

        writeFiles(directory, {
          [`${ONE}.sql`]: must(FILES[`${ONE}.sql`]),
          '0002_broken.sql': 'INSERT INTO table_that_is_not_there VALUES (1);\n',
        });
        const migrations = readMigrations(directory);
        // The server's message is part of the runner's error. A migration that makes the server say the
        // password is the one case in which the password would travel in it.
        const telling = [
          {
            name: '0001_telling',
            sql: `DO $$ BEGIN RAISE EXCEPTION 'the password is ${real}'; END $$;`,
            checksum: 'e'.repeat(64),
          },
        ];
        expect(real).not.toBe('');

        const errors = [
          // A migration whose failure names the password of the address in use.
          await rejection(
            (async () => {
              const other = await freshDatabase();
              try {
                await migrate({ connectionString: other.url, migrations: telling });
              } finally {
                await other.drop();
              }
            })(),
          ),
          // A connection that cannot be made.
          await rejection(migrate({ connectionString: unreachable.toString(), migrations })),
          // A migration that fails, over the working address.
          await rejection(migrate({ connectionString: database.url, migrations })),
          // An applied migration whose file has changed.
          await rejection(
            migrate({
              connectionString: database.url,
              migrations: [{ ...must(migrations[0]), checksum: 'd'.repeat(64) }],
            }),
          ),
        ];

        for (const error of errors) {
          expect(error).toBeInstanceOf(Error);
          const text = JSON.stringify(error, Object.getOwnPropertyNames(error));
          for (const value of secrets) {
            expect(text).not.toContain(value);
            expect((error as Error).message).not.toContain(value);
            expect((error as Error).stack ?? '').not.toContain(value);
          }
        }
      });
    },
    LONG_TIMEOUT,
  );
});
