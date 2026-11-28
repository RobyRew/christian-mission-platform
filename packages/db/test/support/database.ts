/**
 * Databases for integration tests (docs/slices/P0-03a.md): each test file works in databases of its own on
 * the local server, so that files run side by side and none touches the database a developer works in.
 */
import { randomBytes } from 'node:crypto';

import { fileURLToPath } from 'node:url';

import { withDatabase } from '../../src/address.ts';
import { withClient } from '../../src/client.ts';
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

export interface FreshDatabase {
  name: string;
  /** Connects to the database as `migrator`, its owner. */
  url: string;
  drop(): Promise<void>;
}

/** An empty database with a random name, owned by `migrator`. */
export async function freshDatabase(): Promise<FreshDatabase> {
  const name = `test_${randomBytes(8).toString('hex')}`;
  await withClient(adminUrl(), (client) =>
    client.query(
      `create database ${client.escapeIdentifier(name)} owner migrator template template0`,
    ),
  );
  // As the bootstrap does for the platform's own database.
  await withClient(withDatabase(adminUrl(), name), secureDatabase);
  return {
    name,
    url: withDatabase(migratorUrl(), name),
    drop: () =>
      withClient(adminUrl(), async (client) => {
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
export async function migratedDatabase(): Promise<MigratedDatabase> {
  const fresh = await freshDatabase();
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
