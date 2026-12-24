// The databases of the integration tests (support/database.ts): one is dropped after its last session, not
// over it. A session that is still closing when its database goes gets the server's word that it was ended
// (57P01), and a connection that nobody listens to any more turns that into an uncaught error.
import pg from 'pg';
import { expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { adminUrl, freshDatabase } from './support/database.ts';

async function exists(name: string): Promise<boolean> {
  return withClient(
    adminUrl(),
    async (client) =>
      (await client.query('select 1 from pg_database where datname = $1', [name])).rowCount === 1,
  );
}

test('a drop lets a session that is about to end finish what it does', async () => {
  const database = await freshDatabase();
  const client = new pg.Client({ connectionString: database.url });
  const heard: Error[] = [];
  client.on('error', (error) => heard.push(error));
  await client.connect();
  const working = client.query('select pg_sleep(0.3)').finally(() => client.end());

  const [work] = await Promise.allSettled([working, database.drop()]);

  expect(work.status).toBe('fulfilled');
  expect(heard).toEqual([]);
  expect(await exists(database.name)).toBe(false);
});

test('a session that stays does not keep the database', async () => {
  const database = await freshDatabase();
  const client = new pg.Client({ connectionString: database.url });
  const ended = new Promise<Error>((resolve) => client.once('error', resolve));
  // The closed socket is told after the server's message.
  client.on('error', () => undefined);
  await client.connect();

  await database.drop();

  expect(await ended).toMatchObject({ code: '57P01' });
  expect(await exists(database.name)).toBe(false);
});
