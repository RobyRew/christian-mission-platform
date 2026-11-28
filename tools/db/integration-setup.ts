/**
 * Runs once before the integration tests (vitest.integration.config.ts): the tests need the local PostgreSQL,
 * and a run without it should say so in one line instead of failing in every file.
 */
import { withClient } from '../../packages/db/src/client.ts';
import { bootstrap, databaseEnvironment, serviceUrls } from './local.ts';

export default async function setup(): Promise<void> {
  const address = process.env['DATABASE_ADMIN_URL'];
  if (address === undefined || address === '') {
    throw new Error('DATABASE_ADMIN_URL is not set: run npm run db:setup');
  }
  try {
    await withClient(address, (client) => client.query('select 1'));
  } catch {
    throw new Error('The local PostgreSQL does not answer: run npm run db:setup');
  }
  // The roles belong to the cluster, not to a test's database: they are made sure of once, with the
  // passwords of this environment. The platform's database is marked as the environment says (P0-03b P-56).
  const migratorUrl = process.env['DATABASE_MIGRATOR_URL'];
  if (migratorUrl === undefined || migratorUrl === '') {
    throw new Error('DATABASE_MIGRATOR_URL is not set: run npm run db:setup');
  }
  await bootstrap({
    adminUrl: address,
    migratorUrl,
    serviceUrls: serviceUrls(),
    environment: databaseEnvironment(),
  });
}
