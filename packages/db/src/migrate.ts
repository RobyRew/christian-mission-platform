/**
 * The platform's migration runner (docs/slices/P0-03a.md): applies the SQL files of a directory in the order
 * of their numbers, each once and each in a transaction of its own, and keeps a ledger of what it applied.
 * It runs as the role that owns the schema, before the services start (docs/plan/02-architecture.md §12).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import pg from 'pg';

import { passwordOf } from './address.ts';

export interface MigrationFile {
  /** The file's name without `.sql`: `0001_roles`. */
  name: string;
  sql: string;
  /** The SHA-256 of the file's bytes, in hexadecimal. */
  checksum: string;
}

export type MigrationErrorCode = 'name' | 'changed' | 'missing' | 'out-of-order' | 'failed';

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  /** The migration at fault, where one is. */
  readonly migration: string | undefined;

  constructor(code: MigrationErrorCode, message: string, migration?: string) {
    super(message);
    this.name = 'MigrationError';
    this.code = code;
    this.migration = migration;
  }
}

/** Four digits, an underscore, then lower-case letters, digits and underscores. */
const FILE_NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

/**
 * The migrations of a directory, in the order of their numbers. Numbers start at 0001 and leave no gap, so
 * that two branches cannot each add a file with the same number unnoticed. A directory that does not exist
 * holds none.
 */
export function readMigrations(directory: string): MigrationFile[] {
  if (!existsSync(directory)) return [];
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();

  return files.map((file, index) => {
    const number = FILE_NAME.exec(file)?.[1];
    if (number === undefined) {
      throw new MigrationError(
        'name',
        `${file}: a migration is named with four digits, an underscore, and lower-case letters, digits and underscores, as in 0001_roles.sql`,
      );
    }
    const expected = String(index + 1).padStart(4, '0');
    if (number !== expected) {
      throw new MigrationError(
        'name',
        `${file}: the number ${expected} was expected here; numbers start at 0001, leave no gap and are not repeated`,
      );
    }
    const bytes = readFileSync(join(directory, file));
    return {
      name: file.slice(0, -'.sql'.length),
      sql: bytes.toString('utf8'),
      checksum: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}

export interface MigrateOptions {
  connectionString: string;
  migrations: readonly MigrationFile[];
  /** Receives one line per migration applied. */
  log?: (line: string) => void;
}

export interface MigrateResult {
  /** The migrations this run applied, in order. */
  applied: string[];
  /** The migrations that were applied before this run, in order. */
  already: string[];
}

/**
 * The key of the advisory lock a run holds, so that two runners on one database take turns. The number has no
 * meaning; it only has to be the same in every runner.
 */
const LOCK_KEY = '4823190117';

const LEDGER = `
  create table if not exists schema_migration (
    name text primary key,
    checksum text not null,
    applied_at timestamptz not null default now()
  )`;

/** What a thrown value says, without the password of the address that was used. */
function messageOf(error: unknown, connectionString: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const password = passwordOf(connectionString);
  if (password === undefined) return message;
  return message.replaceAll(password, '***').replaceAll(encodeURIComponent(password), '***');
}

export async function migrate(options: MigrateOptions): Promise<MigrateResult> {
  const { connectionString, log } = options;
  const migrations = [...options.migrations].sort((one, other) =>
    one.name < other.name ? -1 : one.name > other.name ? 1 : 0,
  );

  let client: pg.Client;
  try {
    client = new pg.Client({ connectionString });
    await client.connect();
  } catch (error) {
    // A new error without the driver's as its cause: the error that says an address cannot be read carries
    // the address whole, password included.
    // eslint-disable-next-line preserve-caught-error -- see the comment above
    throw new Error(`could not connect to the database: ${messageOf(error, connectionString)}`);
  }

  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(LEDGER);
    const ledger = await client.query<{ name: string; checksum: string }>(
      'select name, checksum from schema_migration order by name',
    );

    // Everything is compared before anything is applied: a ledger and a directory that disagree are a
    // mistake to look at, not a state to repair by going on.
    const files = new Map(migrations.map((migration) => [migration.name, migration]));
    for (const row of ledger.rows) {
      const file = files.get(row.name);
      if (file === undefined) {
        throw new MigrationError(
          'missing',
          `${row.name} was applied to this database and its file is not among the migrations`,
          row.name,
        );
      }
      if (file.checksum !== row.checksum) {
        throw new MigrationError(
          'changed',
          `${row.name} was applied to this database with other contents; an applied migration is not changed, a new one is added`,
          row.name,
        );
      }
    }
    const already = ledger.rows.map((row) => row.name);
    const last = already.at(-1);
    const pending = migrations.filter((migration) => !already.includes(migration.name));
    const early = pending.find((migration) => last !== undefined && migration.name < last);
    if (early !== undefined && last !== undefined) {
      throw new MigrationError(
        'out-of-order',
        `${early.name} is numbered below ${last}, which is applied already; a new migration takes the next number`,
        early.name,
      );
    }

    const applied: string[] = [];
    for (const migration of pending) {
      try {
        await client.query('begin');
        const began = await client.query<{ id: string }>('select pg_current_xact_id()::text as id');
        await client.query(migration.sql);
        // A file with a COMMIT or a ROLLBACK of its own ends the transaction it was given: what follows in
        // it is then applied one statement at a time, and cannot be taken back.
        const still = await client.query<{ id: string | null }>(
          'select pg_current_xact_id_if_assigned()::text as id',
        );
        if (still.rows[0]?.id !== began.rows[0]?.id) {
          throw new Error(
            'the file ended the transaction it ran in; a migration holds no BEGIN, COMMIT or ROLLBACK, and what it applied before that stays applied',
          );
        }
        await client.query('insert into schema_migration (name, checksum) values ($1, $2)', [
          migration.name,
          migration.checksum,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw new MigrationError(
          'failed',
          `${migration.name}: ${messageOf(error, connectionString)}`,
          migration.name,
        );
      }
      applied.push(migration.name);
      log?.(`applied ${migration.name}`);
    }
    return { applied, already };
  } catch (error) {
    if (error instanceof MigrationError) throw error;
    // eslint-disable-next-line preserve-caught-error -- as above: the cause could carry the address
    throw new Error(`could not migrate: ${messageOf(error, connectionString)}`);
  } finally {
    // Closing the connection gives the lock back with it.
    await client.end().catch(() => undefined);
  }
}
