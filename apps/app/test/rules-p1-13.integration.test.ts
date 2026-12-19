// Rule of P1-13 part 2 (docs/hardening.md, "the screens of staff applications") that reads the database:
// the names of the applications a refused selection left as they were (`namesOf`) are read within the
// reach of `applications.read` and for sent applications only. The applications are written with the
// helpers of packages/apply/test; the reader is a Coordinator of one season. Every name is invented.
import type { Client, PoolClient } from '../../../packages/db/src/client.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { namesOf } from '../src/components/applications/load.ts';
import {
  insertRow,
  seedRowsSeason,
  type Row,
  type RowsSeason,
} from '../../../packages/apply/test/staff-rows.ts';
import { asStaff, seedStaff } from '../../../packages/apply/test/staff-support.ts';
import { LONG_TIMEOUT, makeWorld, type World } from '../../../packages/apply/test/support.ts';

let world: World;
let coordinator: string;
let seasonA: RowsSeason;
let seasonB: RowsSeason;
let sentInReach: Row;
let draftInReach: Row;
let sentOutOfReach: Row;

beforeAll(async () => {
  world = await makeWorld();
  seasonA = await seedRowsSeason(world, { name: 'Example Season A' });
  seasonB = await seedRowsSeason(world, { name: 'Example Season B' });
  coordinator = await seedStaff(world, [{ role: 'coordinator', season: seasonA.id }]);
  sentInReach = await insertRow(world, {
    season: seasonA,
    givenName: 'Example',
    familyName: 'Alpha',
  });
  draftInReach = await insertRow(world, {
    season: seasonA,
    status: 'draft',
    givenName: 'Example',
    familyName: 'Draft',
  });
  sentOutOfReach = await insertRow(world, {
    season: seasonB,
    givenName: 'Example',
    familyName: 'Beta',
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

/** The connection a staff read is given, as the pool-borrowed one `namesOf` is typed to take. */
const borrowed = (client: Client): PoolClient =>
  Object.assign(client, { release: () => undefined });

describe('the names of skipped applications', () => {
  test('are read for sent applications within the reach of applications.read, and for no others', async () => {
    const ids = [sentInReach.id, draftInReach.id, sentOutOfReach.id];
    const names = await asStaff(world, coordinator, 'applications.read', (client) =>
      namesOf(borrowed(client), ids),
    );
    expect([...names.entries()]).toEqual([[sentInReach.id, 'Example Alpha']]);
  });

  test('are none for no ids', async () => {
    const names = await asStaff(world, coordinator, 'applications.read', (client) =>
      namesOf(borrowed(client), []),
    );
    expect(names.size).toBe(0);
  });
});
