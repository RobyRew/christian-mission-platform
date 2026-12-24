/**
 * What the home page reads of the staff roles that wait for the second sign-in step
 * (apps/app/src/components/portal/waiting.ts; docs/slices/P1-02.md, decision 20), over the seeded database: Nadia
 * leads the north team of the featured season and has no second factor. The archive of a season ends no staff role
 * (packages/db/migrations/0050_thanks_alumni.sql), so the row is held to the state of the season here.
 */
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { waitingRoles } from '../src/activation.ts';
import { loadWaiting } from '../src/components/portal/waiting.ts';

const LONG_TIMEOUT = 180_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;

/** One statement as the owner, with the triggers of `table` off: the state a test starts from. */
async function set(table: 'season' | 'role_assignment', text: string, values: unknown[]) {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query(`alter table ${table} disable trigger user`);
    const { rowCount } = await client.query(text, values);
    await client.query(`alter table ${table} enable trigger user`);
    await client.query('commit');
    expect(rowCount).toBeGreaterThan(0);
  });
}

const asked = async (): Promise<string[]> =>
  (
    await loadWaiting(app, NADIA, undefined, { now: new Date(), requestId: 'req-example' })
  ).roles.map((role) => role.role);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the staff roles the home page asks the second step for', () => {
  test('are asked for while their season lasts, and not once it is archived', async () => {
    expect(await asked()).toEqual(['team_leader']);
    const at = 'update season set state = $2, featured = false where id = $1';
    // In thanks the money of the teams is still closed: the role opens its work.
    await set('season', at, [SUMMER_CAMPS, 'thanks']);
    expect(await asked()).toEqual(['team_leader']);
    await set('season', at, [SUMMER_CAMPS, 'archived']);
    expect(await asked()).toEqual([]);
    // The role itself still waits, and the page of the step lists it.
    expect((await waitingRoles(app, NADIA)).map((role) => role.role)).toEqual(['team_leader']);
  });

  test('a role of the organisation is asked for with no season at all', async () => {
    await set(
      'role_assignment',
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'editor', 'org', false)`,
      [NADIA],
    );
    expect(await asked()).toContain('editor');
  });
});
