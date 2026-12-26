/**
 * The groups of a season's people (docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, "People"): who waits, who has no
 * team, who misses something and what, who is ready, who stands on the waiting list, against applications written for
 * each; what is counted for a reader who may not know of the contributions; and the line beside an application.
 */
import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { countExport } from '../src/staff/export.ts';
import {
  countGroups,
  type GroupCounts,
  idsOfView,
  type Known,
  personLines,
} from '../src/staff/groups.ts';
import { listApplications } from '../src/staff/list.ts';
import {
  type Row,
  type RowsSeason,
  type RowSpec,
  insertRow,
  seedRowsSeason,
  viewAt,
} from './staff-rows.ts';
import { asStaff, forceStatus, seedRegions, seedStaff } from './staff-support.ts';
import { adminRows, LONG_TIMEOUT, makeWorld, publishPage, type World } from './support.ts';

let world: World;
let director: string;
let rules: string;
let season: RowsSeason;
const people = new Map<string, Row>();

async function add(name: string, spec: Omit<RowSpec, 'season'>): Promise<Row> {
  const row = await insertRow(world, { givenName: name, ...spec, season });
  people.set(name, row);
  return row;
}

async function travels(row: Row): Promise<void> {
  await adminRows(
    world,
    `insert into travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport, meeting)
     values ($1, $2, $3, '2030-03-15', '2030-03-24', 'car', 'own_way')`,
    [row.id, season.id, row.person],
  );
}

async function reads(row: Row): Promise<void> {
  await adminRows(world, `insert into rules_ack (person_id, revision_id) values ($1, $2)`, [
    row.person,
    rules,
  ]);
}

const id = (name: string): string => people.get(name)?.id ?? 'nobody';
const names = (ids: readonly string[]): string[] =>
  ids.map((each) => [...people].find(([, row]) => row.id === each)?.[0] ?? each).sort();

/** The names a view of the season holds for the director. */
async function held(query: string, known: Known = {}): Promise<string[]> {
  return asStaff(world, director, 'applications.read', async (client) => {
    const view = viewAt(`season=${season.id}&${query}`);
    const listed = await listApplications(client, view, 'en', known);
    const ids = await idsOfView(client, view, known);
    expect(listed.total).toBe(ids.length);
    expect(names(listed.rows.map((row) => row.id))).toEqual(names(ids));
    return names(ids);
  });
}

const counts = (query: string, known: Known): Promise<GroupCounts> =>
  asStaff(world, director, 'applications.read', (client) =>
    countGroups(client, viewAt(`season=${season.id}&${query}`), known),
  );

beforeAll(async () => {
  world = await makeWorld();
  await seedRegions(world);
  director = await seedStaff(world, [{ role: 'director' }]);
  rules = await publishPage(world, 'rules');
  season = await seedRowsSeason(world, { startsOn: '2030-03-15' });

  await add('Sent', { status: 'submitted', core: { serveWith: 'Vera' } });
  await add('Read', { status: 'in_review' });
  await add('Waits', { status: 'waitlisted' });
  await add('Declined', { status: 'declined' });
  await add('Withdrawn', { status: 'withdrawn' });
  for (const name of ['Ready', 'Owing']) {
    const row = await add(name, { status: 'accepted' });
    await travels(row);
    await reads(row);
  }
  await reads(await add('Travel', { status: 'accepted' }));
  await travels(await add('Rules', { status: 'accepted' }));
  // A minor is accepted with the parent's agreement alone: one of the two parents took it back afterwards.
  for (const [name, birthDate] of [
    ['Minor', '2013-05-05'],
    ['Agreed', '2013-05-06'],
  ] as const) {
    const row = await add(name, { birthDate, consents: [{ processing: true, rules: true }] });
    await forceStatus(world, row.id, 'accepted');
    await travels(row);
    await reads(row);
  }
  await adminRows(
    world,
    `insert into consent (person_id, application_id, kind, text_ref, locale, given, given_by, created_at)
     values ($1, $2, 'guardian_rules', 'text:consent.guardian_rules@0123456789abcdef', 'en', false, 'guardian',
             now() + interval '1 hour')`,
    [people.get('Minor')?.person, id('Minor')],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

describe('the groups', () => {
  test('hold each person where they stand', { timeout: LONG_TIMEOUT }, async () => {
    const known = { owing: [id('Owing')], placed: [people.get('Ready')?.person ?? ''] };
    expect(await held('show=decide', known)).toEqual(['Read', 'Sent']);
    expect(await held('show=waiting', known)).toEqual(['Waits']);
    expect(await held('show=missing', known)).toEqual(['Minor', 'Owing', 'Rules', 'Travel']);
    expect(await held('show=ready', known)).toEqual(['Agreed', 'Ready']);
    expect(await held('show=teamless', known)).toEqual([
      'Agreed',
      'Minor',
      'Owing',
      'Rules',
      'Travel',
    ]);
    expect(await counts('show=waiting', known)).toEqual({
      everyone: 11,
      decide: 2,
      teamless: 5,
      missing: 4,
      ready: 2,
      waiting: 1,
    });
  });

  test(
    'without the contributions somebody who owes one alone is counted ready',
    { timeout: LONG_TIMEOUT },
    async () => {
      expect(await held('show=missing')).toEqual(['Minor', 'Rules', 'Travel']);
      expect(await held('show=ready')).toEqual(['Agreed', 'Owing', 'Ready']);
      expect(await held('missing=contribution')).toEqual([]);
      expect(await counts('', {})).toMatchObject({ missing: 3, ready: 3 });
    },
  );

  test(
    'one thing missing narrows to it, with the other filters',
    { timeout: LONG_TIMEOUT },
    async () => {
      expect(await held('missing=rules')).toEqual(['Rules']);
      expect(await held('missing=travel&missing=guardian')).toEqual(['Minor', 'Travel']);
      expect(await held('show=missing&flag=minor')).toEqual(['Minor']);
      expect(await counts('flag=minor', {})).toMatchObject({ everyone: 2, missing: 1, ready: 1 });
    },
  );

  test(
    'a season that is over asks for no travel and no rules',
    { timeout: LONG_TIMEOUT },
    async () => {
      const over = await seedRowsSeason(world, { startsOn: '2029-03-15', state: 'archived' });
      const row = await insertRow(world, { season: over, status: 'accepted' });
      const lines = await asStaff(world, director, 'applications.read', (client) =>
        personLines(client, [row.id], {}),
      );
      expect(lines.get(row.id)?.missing).toEqual([]);
    },
  );

  test(
    'an export is given what a group holds, and asks for it',
    { timeout: LONG_TIMEOUT },
    async () => {
      const view = viewAt(`season=${season.id}&show=missing`);
      const among = await asStaff(world, director, 'applications.read', (client) =>
        idsOfView(client, view, {}),
      );
      const counted = await asStaff(world, director, 'exports.people', (client) =>
        countExport(client, { view, held: among }),
      );
      expect(counted).toBe(3);
      await expect(
        asStaff(world, director, 'exports.people', (client) => countExport(client, { view })),
      ).rejects.toThrow('given the applications');
    },
  );
});

describe('the line beside an application', () => {
  test(
    'says what is missing, whom they wish to be with and how often they came',
    { timeout: LONG_TIMEOUT },
    async () => {
      const lines = (known: Known) =>
        asStaff(world, director, 'applications.read', (client) =>
          personLines(
            client,
            [...people.values()].map((row) => row.id),
            known,
          ),
        );
      const before = await seedRowsSeason(world, { startsOn: '2028-03-15', state: 'archived' });
      const later = await seedRowsSeason(world, { startsOn: '2031-03-15' });
      const person = people.get('Travel')?.person ?? randomBytes(4).toString('hex');
      await insertRow(world, { season: before, person, status: 'accepted' });
      await insertRow(world, { season: later, person, status: 'accepted' });

      const all = await lines({ owing: [id('Owing'), id('Travel'), id('Sent')] });
      expect(all.get(id('Sent'))).toMatchObject({ wish: 'Vera', missing: [], agreed: false });
      expect(all.get(id('Travel'))).toMatchObject({
        person,
        came: { times: 1, last: 2028 },
        missing: ['contribution', 'travel'],
      });
      expect(all.get(id('Ready'))).toMatchObject({ came: { times: 0, last: null }, missing: [] });
      expect(all.get(id('Agreed'))).toMatchObject({ agreed: true, missing: [] });
      expect(all.get(id('Minor'))).toMatchObject({ agreed: false, missing: ['guardian'] });

      const unknown = await lines({});
      expect(unknown.get(id('Travel'))?.missing).toEqual(['travel']);
    },
  );
});
