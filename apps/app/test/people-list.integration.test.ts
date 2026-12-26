/**
 * What the list of people reads for each reader (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, section 4;
 * src/components/applications/screen.ts), over a migrated database: whose names, teams and contributions come to whom,
 * where a search goes on, whom the main button reminds first, and what the sheet of the export holds for ticked people
 * of a group. The applications are written with the helpers of packages/apply/test. Every name is invented.
 */
import { createPool } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  insertMany,
  insertRow,
  type Row,
  type RowsSeason,
  seedRowsSeason,
} from '../../../packages/apply/test/staff-rows.ts';
import {
  actorNow,
  COUNTRY,
  type Places,
  seedRegions,
  seedStaff,
} from '../../../packages/apply/test/staff-support.ts';
import {
  adminRow,
  adminRows,
  LONG_TIMEOUT,
  makeWorld,
  type World,
} from '../../../packages/apply/test/support.ts';
import { readExport, readScreen, type Screen } from '../src/components/applications/screen.ts';
import { fullName } from '../src/components/applications/words.ts';

let world: World;
let pool: pg.Pool;
let regions: Places;
let season: RowsSeason;
let other: RowsSeason;
let mara: Row;
let ines: Row;
const staff = new Map<string, string>();

const locals = (): App.Locals =>
  ({ requestId: 'req-example', services: () => ({ pool }) }) as unknown as App.Locals;

/** The screen of `query` as this reader opens it. */
async function open(reader: string, query: string, search?: string): Promise<Screen> {
  return readScreen({
    locals: locals(),
    actor: await actorNow(world, staff.get(reader) ?? ''),
    url: new URL(`/people${query}`, 'https://app.example.org'),
    locale: 'en',
    where: { requestId: 'req-example', page: 'applications.list' },
    search,
  });
}

const namesOf = (screen: Screen): string[] => (screen.page?.rows ?? []).map(fullName).sort();

beforeAll(async () => {
  world = await makeWorld();
  pool = createPool(world.database.urls.app, 4);
  regions = await seedRegions(world);
  season = await seedRowsSeason(world, { name: 'Example Camps', startsOn: '2030-03-15' });
  other = await seedRowsSeason(world, { name: 'Example Winter', startsOn: '2031-01-10' });
  const past = await seedRowsSeason(world, {
    name: 'Example Before',
    startsOn: '2028-03-15',
    state: 'archived',
  });
  staff.set('director', await seedStaff(world, [{ role: 'director' }]));
  staff.set('elsewhere', await seedStaff(world, [{ role: 'coordinator', season: other.id }]));
  staff.set(
    'regional',
    await seedStaff(world, [{ role: 'regional_coordinator', region: regions.regionA }]),
  );
  staff.set('treasurer', await seedStaff(world, [{ role: 'treasurer' }]));
  staff.set('editor', await seedStaff(world, [{ role: 'editor' }]));

  const add = (givenName: string, spec: Partial<Parameters<typeof insertRow>[1]> = {}) =>
    insertRow(world, {
      season,
      givenName,
      familyName: 'Exemplu',
      country: COUNTRY.regionA,
      status: 'accepted',
      ...spec,
    });
  mara = await add('Mara', { core: { serveWith: 'Ines' } });
  ines = await add('Ines', { country: COUNTRY.regionB });
  await add('Oana', { status: 'submitted' });
  await add('Zenovia', { season: past, country: COUNTRY.regionA });
  await add('Quirina', { season: past, country: COUNTRY.regionB });
  await adminRows(
    world,
    `with place as (insert into location (name) values ('Example Hill') returning id),
          made as (insert into team (season_id, location_id, name) select $1, id, 'Example Hill' from place returning id)
     insert into team_member (team_id, season_id, person_id) select id, $1, $2 from made`,
    [season.id, ines.person],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await world.database.drop();
}, LONG_TIMEOUT);

describe('who is told what', () => {
  test('whoever is in the office of the season reads its people, their teams and what they owe', async () => {
    const screen = await open('director', `?season=${season.slug}`);
    expect(namesOf(screen)).toEqual(['Ines Exemplu', 'Mara Exemplu', 'Oana Exemplu']);
    // Nobody chose when the teams are told, so they are a secret: the list knows that she is placed and nothing more.
    expect(screen.page?.teams?.get(ines.person)).toEqual({ person: ines.person, in: undefined });
    expect(screen.page?.contributions).not.toBeNull();
    expect(screen.page?.groups).toMatchObject({ everyone: 3, decide: 1, teamless: 1 });
    expect(screen.rights.move).toBe(true);
  });

  test('the team of a person stands in the list once the teams are out', async () => {
    const opening = (participants: string): Promise<unknown> =>
      adminRows(
        world,
        `insert into team_opening (season_id, participants) values ($1, $2)
         on conflict (season_id) do update set participants = excluded.participants`,
        [season.id, participants],
      );
    await opening('placed');
    try {
      const screen = await open('director', `?season=${season.slug}`);
      expect(screen.page?.teams?.get(ines.person)?.in?.name).toBe('Example Hill');
    } finally {
      await opening('secret');
    }
  });

  test('a Regional Coordinator reads those of the region, and neither a team nor a contribution', async () => {
    const screen = await open(
      'regional',
      `?season=${season.id}&show=teamless&missing=contribution`,
    );
    expect(namesOf(screen)).toEqual(['Mara Exemplu', 'Oana Exemplu']);
    expect(screen.page?.teams).toBeNull();
    expect(screen.page?.contributions).toBeNull();
    expect(screen.page?.groups?.everyone).toBe(2);
    // What an address or a shared list names and they may not know is not drawn as chosen either.
    expect(screen.page?.view).not.toHaveProperty('show');
    expect(screen.page?.view).not.toHaveProperty('missing');
    expect(screen.rights).toMatchObject({ move: false, decide: false });
    expect(screen.page?.lines.has(ines.id)).toBe(false);
  });

  test('a Coordinator of another season reads nobody of this one, by its id or its slug', async () => {
    const byId = await open('elsewhere', `?season=${season.id}`);
    expect(byId.season).toBeUndefined();
    expect(byId.page?.rows).toEqual([]);
    expect(byId.page?.total).toBe(0);
    expect(byId.page?.groups).toMatchObject({ everyone: 0, teamless: 0 });
    expect(byId.page?.teams).toBeNull();
    expect(byId.page?.contributions).toBeNull();
    expect(byId.rights.move).toBe(false);
    expect((await open('elsewhere', `?season=${season.slug}`)).season?.id).toBe(other.id);
    expect(namesOf(await open('elsewhere', '?season=all'))).toEqual([]);
    const search = await open('elsewhere', '', 'Mara');
    expect([search.page?.search?.total, search.before]).toEqual([0, []]);
  });

  test.each(['treasurer', 'editor'])(
    'a role without the people, %s, is refused',
    async (reader) => {
      const screen = await open(reader, `?season=${season.id}`);
      expect(screen.page?.rows).toEqual([]);
      expect(screen.page?.lines.size).toBe(0);
    },
  );
});

describe('a search', () => {
  test('that finds nobody under a filter goes on over the season, and says so', async () => {
    const screen = await open('director', `?season=${season.id}&show=decide`, 'Mara');
    expect(namesOf(screen)).toEqual(['Mara Exemplu']);
    expect(screen.widened).toBe(true);
    expect(screen.page?.view.show).toBeUndefined();
    // The control: whoever the filter holds is found in it.
    const held = await open('director', `?season=${season.id}&show=decide`, 'Oana');
    expect([namesOf(held), held.widened, held.page?.view.show]).toEqual([
      ['Oana Exemplu'],
      false,
      'decide',
    ]);
  });

  test('that finds nobody in the season goes on over the years, within the reader’s reach', async () => {
    const all = await open('director', `?season=${season.id}&show=decide`, 'Quirina');
    expect(all.before.map((found) => found.givenName)).toEqual(['Quirina']);
    expect(all.whole).toBe(true);
    const own = await open('regional', `?season=${season.id}`, 'Zenovia');
    expect(own.before.map((found) => found.givenName)).toEqual(['Zenovia']);
    const out = await open('regional', `?season=${season.id}`, 'Quirina');
    expect([out.page?.search?.total, out.before]).toEqual([0, []]);
  });

  test('for somebody of another region is no word on whether they are in the season', async () => {
    const screen = await open('regional', `?season=${season.id}`, 'Ines');
    expect(screen.page?.search?.total).toBe(0);
    expect(screen.whole).toBe(false);
  });
});

test('the ticked people of a group are counted for the export', async () => {
  const actor = await actorNow(world, staff.get('director') ?? '');
  const screen = await open('director', `?season=${season.id}&show=missing`);
  const view = screen.page?.view;
  if (view === undefined) throw new Error('The list was not read');
  const where = { requestId: 'req-example', page: 'applications.export' };
  const sheet = await readExport({ locals: locals(), actor, locale: 'en', where }, view, [mara.id]);
  expect([sheet.count, sheet.ids]).toEqual([1, [mara.id]]);
});

test('the main button reminds first whoever was never reminded, then whoever was longest ago', async () => {
  const many = await seedRowsSeason(world, { name: 'Example Many', startsOn: '2030-08-01' });
  const ids = await insertMany(world, many, 60, { status: 'accepted' });
  // Fifty of them were reminded, the first of them two days ago and the others yesterday.
  await adminRows(
    world,
    `insert into reminder (application_id, season_id, person_id, recipient, things, day, created_at)
     select a.id, a.season_id, a.person_id, 'person', array['travel'],
            current_date - case when a.id = $2 then 2 else 1 end,
            now() - make_interval(days => case when a.id = $2 then 2 else 1 end)
       from application a where a.id = any ($1::uuid[])`,
    [ids.slice(0, 50), ids[0]],
  );
  const screen = await open('director', `?season=${many.id}`);
  const remind = screen.page?.remind ?? [];
  expect(remind).toHaveLength(50);
  expect(new Set(remind.slice(0, 10))).toEqual(new Set(ids.slice(50)));
  expect(remind[10]).toBe(ids[0]);
  const { left } = await adminRow<{ left: number }>(
    world,
    'select count(*)::integer as left from reminder where application_id = any ($1::uuid[])',
    [ids],
  );
  expect(left).toBe(50);
});
