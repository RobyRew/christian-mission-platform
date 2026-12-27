/**
 * The contributions against the seeded database (src/components/finance/contributions/; docs/slices/P1-22.md, 3.6): what
 * the view reads, and each press as the page posts it: several marked paid with the version each was read with, whoever
 * changed meanwhile left as they are, Undo from the version the press left with the sum staff set kept, two presses at the
 * same moment, and nobody's own contribution set by themselves. Then who reaches what: a role of the role editor held in
 * a region, a role held for another season, a session without the second factor, and a role of the office that is given
 * no contribution. The Treasurer is the seed's.
 */
import { type ContributionRow, setContribution } from '@platform/apply/trip/contributions';
import { isTripError } from '@platform/apply/trip/errors';
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { groupsOf } from '../src/components/finance/contributions/groups.ts';
import { itemOf } from '../src/components/finance/contributions/items.ts';
import {
  changesOf,
  readContributions,
  readMarked,
} from '../src/components/finance/contributions/load.ts';
import { performPost } from '../src/components/finance/contributions/posts.ts';
import { asStaff } from '../src/staff.ts';
import { SHELL_SETTINGS } from './support/shell-world.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
/** The season before it. */
const BEFORE = '5eed0002-0000-4000-8000-000000000002';
/** The id of nothing. */
const NOBODY = '5eed0002-0000-4000-8000-0000000fffff';

const saying = ({ application }: ContributionRow): URL =>
  new URL(`https://app.example.org/?paid=${application}`);

let database: MigratedDatabase;
let app: pg.Pool;
let teo: Actor;
let before: unknown[];

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  const person = SEED_PEOPLE.find(({ givenName }) => givenName === 'Teo')?.id ?? '';
  const actor = await loadActor(app, person, { secondFactor: true });
  if (actor === undefined) throw new Error('The seed holds no Teo');
  teo = actor;
  before = await withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query('select to_jsonb(c) as row from contribution c');
    return (rows as { row: unknown }[]).map(({ row }) => row);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  // As the seed left them.
  await withClient(database.urls.admin, async (client) => {
    await client.query('alter table contribution disable trigger user');
    await client.query('delete from contribution');
    await client.query(
      'insert into contribution select * from jsonb_populate_recordset(null::contribution, $1::jsonb)',
      [JSON.stringify(before)],
    );
    await client.query('alter table contribution enable trigger user');
  });
});

const pending = async (): Promise<ContributionRow[]> =>
  groupsOf((await readContributions(app, teo, SEASON)).rows).pending;
const rowsNow = async (of: readonly ContributionRow[]): Promise<ContributionRow[]> => {
  const { rows } = await readContributions(app, teo, SEASON);
  return of.map(({ application }) => {
    const row = rows.find((each) => each.application === application);
    if (row === undefined) throw new Error('The contribution is not among those of the season');
    return row;
  });
};
const press = (
  action: string,
  items: readonly string[],
  actor: Actor = teo,
): ReturnType<typeof performPost> =>
  performPost(new URLSearchParams([['action', action], ...items.map((id) => ['item', id])]), {
    pool: app,
    actor,
    settings: SHELL_SETTINGS,
    season: SEASON,
    view: (more = {}) => `/view?${new URLSearchParams(more).toString()}`,
  });

async function twoWhoPay(): Promise<[ContributionRow, ContributionRow]> {
  const [one, other] = await pending();
  if (one === undefined || other === undefined) throw new Error('The seed has fewer than two');
  return [one, other];
}

test('the view reads the rows with their regions by name', async () => {
  const { rows, regions } = await readContributions(app, teo, SEASON);
  expect(rows.length).toBeGreaterThan(0);
  for (const { region } of rows) {
    if (region !== null) expect(regions.map(({ id }) => id)).toContain(region);
  }
});

test('several are marked paid by one press and taken back by one, with the sum staff set kept', async () => {
  const both = await twoWhoPay();
  const led = await press('contribution.paid', both.map(itemOf));
  const ids = both.map(({ application }) => application);
  expect(led).toEqual({
    leads: `/view?${new URLSearchParams({ paid: ids.join(',') }).toString()}`,
  });

  const marked = await rowsNow(both);
  expect(marked.map(({ state }) => state)).toEqual(['paid', 'paid']);
  // What was paid is what was asked of them on the day.
  expect(marked.map(({ expected }) => expected)).toEqual(both.map(({ expected }) => expected));
  const url = new URL(`https://app.example.org/?paid=${ids.join(',')}`);
  expect(
    (await readMarked(app, teo, SEASON, url)).map(({ application }) => application).sort(),
  ).toEqual([...ids].sort());

  await press('contribution.unpaid', marked.map(itemOf));
  const back = await rowsNow(both);
  expect(back.map(({ state, set }) => [state, set])).toEqual(
    both.map(({ set }) => ['pending', set]),
  );
});

test('whoever changed since the page was read is left as they are, and the others are marked', async () => {
  const [one, other] = await twoWhoPay();
  const read = itemOf(other);
  await asStaff(app, teo, 'contributions.set', (client) =>
    setContribution(client, {
      application: other.application,
      state: 'waived',
      expected: other.version,
    }),
  );
  const led = await press('contribution.paid', [itemOf(one), read]);
  expect(led).toEqual({
    leads: `/view?${new URLSearchParams({ paid: one.application, changed: other.application }).toString()}`,
  });
  expect((await rowsNow([one, other])).map(({ state }) => state)).toEqual(['paid', 'waived']);
});

test('two quick presses are one change, and both lead to the line that says it', async () => {
  const [one] = await twoWhoPay();
  const first = await press('contribution.paid', [itemOf(one)]);
  const { version } = (await rowsNow([one]))[0] ?? {};
  expect(await press('contribution.paid', [itemOf(one)])).toEqual(first);
  expect((await rowsNow([one]))[0]?.version).toBe(version);
});

test('nobody marks their own contribution, whatever they post', async () => {
  const [one] = await twoWhoPay();
  await expect(
    press('contribution.paid', [itemOf(one)], { ...teo, person: one.person }),
  ).rejects.toSatisfy((error: unknown) => isTripError(error));
  expect((await rowsNow([one]))[0]?.state).toBe('pending');
});

test('two presses at the same moment are one change, whichever comes first, and so are two that take it back', async () => {
  const [one] = await twoWhoPay();
  const paid = await Promise.all([1, 2].map(() => press('contribution.paid', [itemOf(one)])));
  expect(paid[0]).toEqual(paid[1]);
  const [marked] = await rowsNow([one]);
  if (marked === undefined) throw new Error('It is not among those of the season');
  expect([marked.state, marked.version]).toEqual(['paid', (one.version ?? 0) + 1]);

  const undone = await Promise.all(
    [1, 2].map(() => press('contribution.unpaid', [itemOf(marked)])),
  );
  expect(undone).toEqual([1, 2].map(() => ({ leads: '/view?done=unpaid' })));
  const [back] = await rowsNow([one]);
  expect([back?.state, back?.version, back?.set]).toEqual([
    'pending',
    (marked.version ?? 0) + 1,
    one.set,
  ]);
});

describe('who reaches what', () => {
  /** Somebody of the office whose one role gives `permissions`, held in `scope`; the role is made for them. */
  async function holding(
    key: string,
    permissions: readonly string[],
    scope: { type: 'season' | 'region'; id: string },
    secondFactor = true,
  ): Promise<Actor> {
    const person = await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into role (key, name, system, automatic, staff) values ($1, $1, false, false, true)`,
        [key],
      );
      await client.query('insert into role_scope (role, scope_type) values ($1, $2)', [
        key,
        scope.type,
      ]);
      await client.query(
        'insert into role_permission (role, permission) select $1, unnest($2::text[])',
        [key, permissions],
      );
      const { rows } = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Ilie', 'Exemplu', 'staff')
         returning id::text as id`,
      );
      const id = rows[0]?.id ?? '';
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, ${scope.type}_id, granted_by)
         values ($1, $2, $3, $4, $5)`,
        [id, key, scope.type, scope.id, teo.person],
      );
      return id;
    });
    const actor = await loadActor(app, person, { secondFactor });
    if (actor === undefined) throw new Error('The person holds nothing');
    return actor;
  }

  const BOTH = ['applications.read_contribution', 'contributions.set'];

  test('a role of the role editor held in a region reads, marks and is offered that region alone', async () => {
    const all = (await readContributions(app, teo, SEASON)).rows;
    const regions = new Set((await pending()).map(({ region }) => region));
    const [here, there] = [...regions].filter((region) => region !== null);
    if (here === undefined || there === undefined) throw new Error('The seed has one region');
    const helper = await holding('region_helper', BOTH, { type: 'region', id: here });
    const { rows } = await readContributions(app, helper, SEASON);
    expect(rows.map(({ application }) => application)).toEqual(
      all.filter(({ region }) => region === here).map(({ application }) => application),
    );

    const changes = changesOf(helper, { id: SEASON, state: 'registration_open' });
    expect([...new Set(all.filter(changes).map(({ region }) => region))]).toEqual([here]);
    expect(all.some(changesOf(helper, { id: SEASON, state: 'archived' }))).toBe(false);

    const of = (region: string): ContributionRow => {
      const row = all.find((each) => each.region === region && each.state === 'pending');
      if (row === undefined) throw new Error('Nobody of the region still has to pay');
      return row;
    };
    await press('contribution.paid', [itemOf(of(here))], helper);
    // What is out of reach is answered as what is not there is.
    const refused = async (application: string): Promise<unknown> =>
      press('contribution.paid', [`${application}:`], helper).catch((error: unknown) =>
        isTripError(error) ? [error.code, error.fields] : error,
      );
    expect(await refused(of(there).application)).toEqual(await refused(NOBODY));
    expect((await rowsNow([of(here), of(there)])).map(({ state }) => state)).toEqual([
      'paid',
      'pending',
    ]);
  });

  test('a role held for another season reads and marks nothing of this one', async () => {
    const other = await holding('season_helper', BOTH, { type: 'season', id: BEFORE });
    expect((await readContributions(app, other, SEASON)).rows).toEqual([]);
    const [one] = await twoWhoPay();
    await expect(press('contribution.paid', [itemOf(one)], other)).rejects.toSatisfy(isTripError);
    expect(await readMarked(app, other, SEASON, saying(one))).toEqual([]);
    expect((await rowsNow([one]))[0]?.state).toBe('pending');
  });

  test('a role without the permission, and one without the second factor, read and mark nothing', async () => {
    const season = { type: 'season', id: SEASON } as const;
    const [one] = await twoWhoPay();
    for (const actor of [
      await holding('hall_helper', ['tasks.manage'], season),
      await holding('hasty_helper', BOTH, season, false),
    ]) {
      const read = await readContributions(app, actor, SEASON).then(
        ({ rows }) => rows,
        () => [],
      );
      expect(read).toEqual([]);
      await expect(press('contribution.paid', [itemOf(one)], actor)).rejects.toThrow();
      expect(changesOf(actor, { id: SEASON, state: 'registration_open' })(one)).toBe(false);
    }
    // Whoever may only read has the rows, and nothing to press.
    const reader = await holding('figures_reader', [BOTH[0] ?? ''], season);
    expect((await readContributions(app, reader, SEASON)).rows.length).toBeGreaterThan(0);
    expect(changesOf(reader, { id: SEASON, state: 'registration_open' })(one)).toBe(false);
    await expect(press('contribution.paid', [itemOf(one)], reader)).rejects.toThrow();
    expect((await rowsNow([one]))[0]?.state).toBe('pending');
  });
});
