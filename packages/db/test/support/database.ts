/**
 * Databases for integration tests (docs/slices/P0-03a.md): each test file works in databases of its own on
 * the local server, so that files run side by side and none touches the database a developer works in.
 */
import { randomBytes } from 'node:crypto';

import { withDatabase } from '../../src/address.ts';
import { withClient } from '../../src/client.ts';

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
  return {
    name,
    url: withDatabase(migratorUrl(), name),
    drop: () =>
      withClient(adminUrl(), async (client) => {
        await client.query(`drop database if exists ${client.escapeIdentifier(name)} with (force)`);
      }),
  };
}
