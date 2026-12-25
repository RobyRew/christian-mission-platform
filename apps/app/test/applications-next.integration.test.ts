// Which application opens after an answer, and what the line there says was done (docs/slices/P1-22.md, 3.1;
// src/components/applications/answered.ts), read by `app_rw` for staff with a role: the next that waits in the order
// of the reader's own view, round to its beginning, within the reach of `applications.decide`; and the reader's own
// latest change of the application an address names, nobody else's. Every name is invented.
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { changeStatus } from '@platform/apply/staff/decide';

import {
  insertRow,
  type Row,
  type RowsSeason,
  seedRowsSeason,
  viewAt,
} from '../../../packages/apply/test/staff-rows.ts';
import {
  actorNow,
  asStaff,
  COUNTRY,
  seedRegions,
  seedStaff,
  type Status,
} from '../../../packages/apply/test/staff-support.ts';
import {
  adminRows,
  LONG_TIMEOUT,
  makeWorld,
  sendSettings,
  withAppPool,
  type World,
} from '../../../packages/apply/test/support.ts';
import { nextWaiting, readChanged } from '../src/components/applications/answered.ts';

const WHERE = { requestId: 'example-request', page: 'applications.status' };

let world: World;
let summer: RowsSeason;
let coordinator: string;
let colleague: string;
/** The rows by the first name of their person, in the order of the names. */
const rows = new Map<string, Row>();

function rowOf(name: string): Row {
  const row = rows.get(name);
  if (row === undefined) throw new Error(`No row named ${name}`);
  return row;
}

beforeAll(async () => {
  world = await makeWorld();
  summer = await seedRowsSeason(world, { name: 'Example Summer' });
  const autumn = await seedRowsSeason(world, { name: 'Example Autumn' });
  const past = await seedRowsSeason(world, { name: 'Example Past', state: 'archived' });
  coordinator = await seedStaff(world, [
    { role: 'coordinator', season: summer.id },
    { role: 'coordinator', season: past.id },
  ]);
  colleague = await seedStaff(world, [{ role: 'coordinator', season: summer.id }]);
  const sent: [string, Status, { season?: RowsSeason; person?: string }?][] = [
    ['Ana', 'submitted'],
    ['Bogdan', 'accepted'],
    ['Clara', 'in_review'],
    // The coordinator's own, which a colleague answers.
    ['Dan', 'submitted', { person: coordinator }],
    ['Elena', 'waitlisted'],
    ['Florin', 'submitted'],
    ['Gina', 'waitlisted'],
    ['Horia', 'declined'],
    ['Ioana', 'submitted', { season: autumn }],
    ['Jana', 'submitted', { season: past }],
    ['Karin', 'draft'],
  ];
  for (const [name, status, more] of sent) {
    rows.set(
      name,
      await insertRow(world, {
        season: more?.season ?? summer,
        ...(more?.person === undefined ? {} : { person: more.person }),
        status,
        givenName: name,
        familyName: `Example ${name}`,
      }),
    );
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

const nameOf = (id: string | null | undefined): string | null | undefined =>
  typeof id === 'string' ? [...rows].find(([, row]) => row.id === id)?.[0] : id;

/** The name of the one that opens after an answer to `name`, for the reader of a view. */
async function after(name: string, view = 'sort=name', by = coordinator) {
  const actor = await actorNow(world, by);
  return nameOf(
    await withAppPool(world, (pool) =>
      nextWaiting(pool, actor, {
        id: rowOf(name).id,
        view: viewAt(view),
        locale: 'en',
        where: WHERE,
      }),
    ),
  );
}

describe('the application that opens after an answer', () => {
  test('is the next one sent or being read, in the order of the view, and round to its beginning', async () => {
    // Not Bogdan (accepted), Dan (the reader's own) nor Elena (the waiting list).
    expect(await after('Ana')).toBe('Clara');
    expect(await after('Clara')).toBe('Florin');
    expect(await after('Florin')).toBe('Ana');
    expect(await after('Ana', 'sort=-name')).toBe('Florin');
  });

  test('one’s own is for a colleague', async () => {
    expect(await after('Clara', 'sort=name', colleague)).toBe('Dan');
  });

  test('after one of the waiting list it is of the waiting list', async () => {
    expect(await after('Elena')).toBe('Gina');
    expect(await after('Gina')).toBe('Elena');
  });

  test('read after the answer, it goes by the status the application had', async () => {
    const actor = await actorNow(world, coordinator);
    // Bogdan is accepted by now, and was on the waiting list when the answer was given.
    const from = (status?: Exclude<Status, 'draft'>) =>
      withAppPool(world, (pool) =>
        nextWaiting(pool, actor, {
          id: rowOf('Bogdan').id,
          view: viewAt('sort=name'),
          locale: 'en',
          where: WHERE,
          ...(status === undefined ? {} : { from: status }),
        }),
      );
    expect(nameOf(await from('waitlisted'))).toBe('Elena');
    expect(nameOf(await from('submitted'))).toBe('Clara');
    expect(nameOf(await from())).toBe('Clara');
  });

  test('stays within the view: its filters, and null when nothing else waits there', async () => {
    expect(await after('Ana', 'sort=name&status=submitted')).toBe('Florin');
    expect(await after('Clara', 'sort=name&status=in_review')).toBeNull();
    // One that is not in the view itself: the first that waits there.
    expect(await after('Clara', 'sort=name&status=submitted')).toBe('Ana');
  });

  test('is none of another season than the reader’s, nor of an archived one', async () => {
    for (const name of ['Ana', 'Clara', 'Florin']) {
      expect(['Ioana', 'Jana'], name).not.toContain(await after(name));
    }
    expect(await after('Jana', 'sort=-name')).toBe('Florin');
  });

  test('is one the reader may also open: the answers given alone by a delegation reach further', async () => {
    const places = await seedRegions(world);
    // Reads the applications of one region, and was given the answers of the whole season for a week.
    const helper = await seedStaff(world, [
      { role: 'regional_coordinator', region: places.regionA },
    ]);
    await adminRows(
      world,
      `insert into role_assignment (person_id, role, scope_type, season_id, granted_by, delegated_from,
                                    permission, reason, active, ends_at)
       select $1, 'coordinator', 'season', s.season_id, s.person_id, s.id, 'applications.decide',
              'Away for a week', true, now() + interval '7 days'
         from role_assignment s
        where s.person_id = $2 and s.season_id = $3 and s.delegated_from is null`,
      [helper, coordinator, summer.id],
    );
    const here = async (name: string, country: string): Promise<void> => {
      rows.set(
        name,
        await insertRow(world, {
          season: summer,
          status: 'in_review',
          country,
          givenName: name,
          familyName: `Zed ${name}`,
        }),
      );
    };
    await here('Mara', COUNTRY.regionA);
    await here('Nelu', COUNTRY.regionB);
    await here('Oana', COUNTRY.regionA);
    expect(await after('Mara', 'sort=name', helper)).toBe('Oana');
    expect(await after('Oana', 'sort=name', helper)).toBe('Mara');
    // The coordinator, who reads them all, goes on to the one of the other region.
    expect(await after('Mara')).toBe('Nelu');
    // Reading alone answers nothing, so nothing opens.
    const reads = await seedStaff(world, [
      { role: 'regional_coordinator', region: places.regionA },
    ]);
    expect(await after('Mara', 'sort=name', reads)).toBeNull();
    for (const name of ['Mara', 'Nelu', 'Oana']) rows.delete(name);
  });

  test('is not known when the list cannot be read', async () => {
    const actor = await actorNow(world, coordinator);
    const broken = {
      connect: () => Promise.reject(new Error('Example of a pool with no connection')),
    } as unknown as pg.Pool;
    const found = await nextWaiting(broken, actor, {
      id: rowOf('Ana').id,
      view: viewAt(''),
      locale: 'en',
      where: WHERE,
    });
    expect(found).toBeUndefined();
  });
});

describe('the change an address names', () => {
  const at = (id: string): URL =>
    new URL(`https://app.example.org/admin/applications/x?changed=${id}`);

  test('is the reader’s own latest one, and nobody else’s', async () => {
    const row = await insertRow(world, {
      season: summer,
      givenName: 'Lara',
      familyName: 'Example Lara',
    });
    const mine = await actorNow(world, coordinator);
    const theirs = await actorNow(world, colleague);
    await withAppPool(world, async (pool) => {
      expect(await readChanged(pool, mine, at(row.id), WHERE)).toBeUndefined();
      await asStaff(world, coordinator, 'applications.decide', (client) =>
        changeStatus(client, {
          application: row.id,
          to: 'accepted',
          expected: row.version,
          email: true,
          settings: sendSettings(),
        }),
      );
      expect(await readChanged(pool, mine, at(row.id), WHERE)).toMatchObject({
        application: row.id,
        givenName: 'Lara',
        from: 'submitted',
        to: 'accepted',
        mailed: true,
        version: row.version + 1,
      });
      expect(await readChanged(pool, theirs, at(row.id), WHERE)).toBeUndefined();
      expect(await readChanged(pool, mine, at(rowOf('Ana').id), WHERE)).toBeUndefined();
      expect(await readChanged(pool, mine, at('x'), WHERE)).toBeUndefined();
    });
  });
});
