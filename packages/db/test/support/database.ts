/**
 * Databases for integration tests (docs/slices/P0-03a.md): each test file works in databases of its own on
 * the local server, so that files run side by side and none touches the database a developer works in.
 */
import { randomBytes } from 'node:crypto';

import { fileURLToPath } from 'node:url';

import { withDatabase } from '../../src/address.ts';
import { type Client, withClient } from '../../src/client.ts';
import { createDatabase } from '../../src/database.ts';
import { migrate, readMigrations } from '../../src/migrate.ts';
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

/** An empty database with a random name, owned by `migrator`. */
export async function freshDatabase(options: DatabaseOptions = {}): Promise<FreshDatabase> {
  const name = `test_${randomBytes(8).toString('hex')}`;
  const { environment } = options;
  await withClient(adminUrl(), async (client) => {
    await createDatabase(client, name, 'migrator');
    if (environment !== undefined) {
      await client.query(
        `alter database ${client.escapeIdentifier(name)} set platform.environment = ${client.escapeLiteral(environment)}`,
      );
    }
  });
  // As the bootstrap does for the platform's own database.
  await withClient(withDatabase(adminUrl(), name), secureDatabase);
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

/** A database of its own with every migration applied. */
export async function migratedDatabase(options: DatabaseOptions = {}): Promise<MigratedDatabase> {
  const fresh = await freshDatabase(options);
  await migrate({ connectionString: fresh.url, migrations: readMigrations(MIGRATIONS_DIRECTORY) });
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
