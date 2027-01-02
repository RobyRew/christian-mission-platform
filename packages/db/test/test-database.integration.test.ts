// The databases of the tests (support/database.ts) count their days as the platform's server does, in UTC. A cluster on
// a developer's machine takes the zone of the machine: there, between midnight and the offset of that zone,
// `current_date` was a day ahead of the UTC day the tests write, and rules-p3-05 of packages/season read a task of today
// as late.
import { afterAll, beforeAll, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import {
  freshDatabase,
  type FreshDatabase,
  migratedDatabase,
  type MigratedDatabase,
} from './support/database.ts';

const LONG_TIMEOUT = 120_000;

let fresh: FreshDatabase;
let migrated: MigratedDatabase;

beforeAll(async () => {
  fresh = await freshDatabase();
  migrated = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await fresh.drop();
  await migrated.drop();
}, LONG_TIMEOUT);

/** The zone a session gets and what gave it, which is the cluster's own file unless the database names one. */
const zoneOf = (url: string) =>
  withClient(url, async (client) => {
    const { rows } = await client.query<{ zone: string; source: string }>(
      `select setting as zone, source from pg_settings where name = 'TimeZone'`,
    );
    return rows[0];
  });

test('an empty database and a migrated one give every session UTC, whatever the cluster has', async () => {
  const { urls } = migrated;
  for (const url of [fresh.url, urls.admin, urls.migrator, urls.app, urls.web, urls.worker]) {
    expect(await zoneOf(url)).toEqual({ zone: 'UTC', source: 'database' });
  }
});
