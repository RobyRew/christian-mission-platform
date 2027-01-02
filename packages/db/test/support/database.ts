/**
 * Databases for integration tests (docs/slices/P0-03a.md): each test file works in databases of its own on
 * the local server, so that files run side by side and none touches the database a developer works in.
 */
import { createHash, randomBytes } from 'node:crypto';

import { fileURLToPath } from 'node:url';

import { withDatabase } from '../../src/address.ts';
import { type Client, withClient } from '../../src/client.ts';
import { createDatabase } from '../../src/database.ts';
import { type MigrationFile, migrate, readMigrations } from '../../src/migrate.ts';
import { secureDatabase } from '../../src/secure.ts';

/** The platform's migrations. */
export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../../migrations/', import.meta.url));

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: run npm run db:setup`);
  }
  return value;
}

/** The superuser's address on the local server. */
export function adminUrl(): string {
  return setting('DATABASE_ADMIN_URL');
}

/** The address of the migration step on the local server. */
export function migratorUrl(): string {
  return setting('DATABASE_MIGRATOR_URL');
}

/** How long a drop waits for the sessions of its database to end by themselves. */
const SESSIONS_END_MS = 2000;

/**
 * Waits until no session is left in the database `name`, for `SESSIONS_END_MS` at most. The driver's
 * `pool.end()` resolves before its connections are closed. A forced drop right after it ended such a session
 * itself; the server's word of it (57P01) then reached a connection nobody listened to any more, and the run
 * failed on an uncaught error with every test passed.
 */
async function sessionsEnded(client: Client, name: string): Promise<void> {
  const until = Date.now() + SESSIONS_END_MS;
  for (;;) {
    const { rows } = await client.query<{ left: number }>(
      'select count(*)::int as left from pg_stat_activity where datname = $1',
      [name],
    );
    if ((rows[0]?.left ?? 0) === 0 || Date.now() >= until) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

export interface FreshDatabase {
  name: string;
  /** Connects to the database as `migrator`, its owner. */
  url: string;
  /** Drops it once its sessions have ended, or after two seconds with the sessions that are left. */
  drop(): Promise<void>;
}

export interface DatabaseOptions {
  /**
   * The mark `platform.environment` written on the database right after it is created, as a bootstrap does
   * (docs/slices/P0-03b.md P-56). Any text, so that a test can mark one `production`; left out, the database
   * carries no mark.
   */
  environment?: string | undefined;
}

const randomName = (): string => `test_${randomBytes(8).toString('hex')}`;

/**
 * The settings of a database, which are kept of it and not in it, so that a copy has none of them: the time zone of the
 * platform's server, and the mark. A local cluster takes the zone of its machine, where `current_date` is another day than
 * on the server for the first hours after midnight.
 */
async function settle(
  client: Client,
  name: string,
  environment: string | undefined,
): Promise<void> {
  await client.query(`alter database ${client.escapeIdentifier(name)} set timezone to 'UTC'`);
  if (environment === undefined) return;
  await client.query(
    `alter database ${client.escapeIdentifier(name)} set platform.environment = ${client.escapeLiteral(environment)}`,
  );
}

/** An empty database with a random name, owned by `migrator`. */
export async function freshDatabase(options: DatabaseOptions = {}): Promise<FreshDatabase> {
  const name = randomName();
  await withClient(adminUrl(), async (client) => {
    await createDatabase(client, name, 'migrator');
    await settle(client, name, options.environment);
  });
  // As the bootstrap does for the platform's own database.
  await withClient(withDatabase(adminUrl(), name), secureDatabase);
  return handleOf(name);
}

function handleOf(name: string): FreshDatabase {
  return {
    name,
    url: withDatabase(migratorUrl(), name),
    drop: () =>
      withClient(adminUrl(), async (client) => {
        await sessionsEnded(client, name);
        await client.query(`drop database if exists ${client.escapeIdentifier(name)} with (force)`);
      }),
  };
}

export interface MigratedDatabase {
  name: string;
  /** An address of the database for each role: `admin` is the cluster's superuser. */
  urls: {
    admin: string;
    migrator: string;
    web: string;
    app: string;
    worker: string;
    backup: string;
  };
  drop(): Promise<void>;
}

/** The key of the lock whoever prepares a database to copy holds. The number has no meaning. */
const PREPARING = '7719204365';

/** How many prepared databases stay on the server: those of the checkouts somebody works in side by side. */
const KEPT = 6;

/**
 * The name of a database with every one of these migrations applied, prepared by whoever asks for it first. Every
 * test file copies it: the migrations are applied once for each state of their files, not once for each file of tests.
 * Nobody connects to it, which a copy asks for, and its name says which files it was made of.
 */
async function preparedDatabase(migrations: readonly MigrationFile[]): Promise<string> {
  const made = createHash('sha256');
  for (const { name, checksum } of migrations) made.update(`${name} ${checksum}\n`);
  const prepared = `prepared_${made.digest('hex').slice(0, 24)}`;
  return withClient(adminUrl(), async (client) => {
    await client.query('select pg_advisory_lock($1)', [PREPARING]);
    try {
      const { rows } = await client.query('select 1 from pg_database where datname = $1', [
        prepared,
      ]);
      if (rows.length > 0) return prepared;
      const fresh = await freshDatabase();
      try {
        await migrate({ connectionString: fresh.url, migrations });
        await sessionsEnded(client, fresh.name);
        const from = client.escapeIdentifier(fresh.name);
        await client.query(`alter database ${from} with allow_connections false`);
        await client.query(`alter database ${from} rename to ${client.escapeIdentifier(prepared)}`);
      } catch (error) {
        await fresh.drop();
        throw error;
      }
      const older = await client.query<{ name: string }>(
        `select datname as name from pg_database where datname like 'prepared\\_%' order by oid desc offset $1`,
        [KEPT],
      );
      for (const { name } of older.rows) {
        await client.query(`drop database if exists ${client.escapeIdentifier(name)}`);
      }
      return prepared;
    } finally {
      await client.query('select pg_advisory_unlock($1)', [PREPARING]);
    }
  });
}

/** A database of its own with every migration applied. */
export async function migratedDatabase(options: DatabaseOptions = {}): Promise<MigratedDatabase> {
  const prepared = await preparedDatabase(readMigrations(MIGRATIONS_DIRECTORY));
  const fresh = handleOf(randomName());
  await withClient(adminUrl(), async (client) => {
    await client.query(
      `create database ${client.escapeIdentifier(fresh.name)} owner migrator template ${client.escapeIdentifier(prepared)}`,
    );
    // Who may connect is kept of a database, not in it: a copy does not bring it along.
    await client.query(`revoke all on database ${client.escapeIdentifier(fresh.name)} from public`);
    const { rows } = await client.query<{ role: string; privilege: string }>(
      `select r.rolname as role, a.privilege_type as privilege
         from pg_database d
        cross join lateral aclexplode(d.datacl) a
         join pg_roles r on r.oid = a.grantee
        where d.datname = $1`,
      [prepared],
    );
    for (const { role, privilege } of rows) {
      await client.query(
        `grant ${privilege} on database ${client.escapeIdentifier(fresh.name)} to ${client.escapeIdentifier(role)}`,
      );
    }
    await settle(client, fresh.name, options.environment);
  });
  const here = (name: string): string => withDatabase(setting(name), fresh.name);
  return {
    name: fresh.name,
    urls: {
      admin: here('DATABASE_ADMIN_URL'),
      migrator: fresh.url,
      web: here('DATABASE_WEB_URL'),
      app: here('DATABASE_APP_URL'),
      worker: here('DATABASE_WORKER_URL'),
      backup: here('DATABASE_BACKUP_URL'),
    },
    drop: () => fresh.drop(),
  };
}
