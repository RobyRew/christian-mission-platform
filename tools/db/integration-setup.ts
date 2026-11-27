/**
 * Runs once before the integration tests (vitest.integration.config.ts): the tests need the local PostgreSQL,
 * and a run without it should say so in one line instead of failing in every file.
 */
import { withClient } from '../../packages/db/src/client.ts';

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
}
