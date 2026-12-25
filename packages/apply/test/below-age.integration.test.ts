/**
 * "Below the stated age" on an application, in the list and in its filter (docs/slices/P1-22.md, P-297): counted
 * against the age the season says, which everyone may read, on its first day. The lowest age is not in it, nor in
 * anything staff read of an application. The ages are made up for the test.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';

import { readApplication } from '../src/staff/detail.ts';
import { listApplications } from '../src/staff/list.ts';
import { insertRow, type RowsSeason, seedRowsSeason, viewAt } from './staff-rows.ts';
import { asStaff, seedStaff } from './staff-support.ts';
import { asApp, LONG_TIMEOUT, madeFor, makeWorld, type World } from './support.ts';

/** Made up, and far from any real one. */
const STATED = 40;
const LOWEST = 38;

let world: World;
let director: string;

beforeAll(async () => {
  world = await makeWorld();
  director = await seedStaff(world, [{ role: 'director' }]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.database.drop();
}, LONG_TIMEOUT);

async function setAges(season: RowsSeason, stated: number | null, lowest: number | null) {
  await asApp(world, madeFor(world.staff, 'seasons.manage', [season.id]), async (client) => {
    await client.query('update season set stated_age = $2, version = version + 1 where id = $1', [
      season.id,
      stated,
    ]);
    if (lowest !== null) {
      await client.query('insert into season_lowest_age (season_id, age) values ($1, $2)', [
        season.id,
        lowest,
      ]);
    }
  });
}

const list = (query: string) =>
  asStaff(world, director, 'applications.read', (client) =>
    listApplications(client, viewAt(query)),
  );

const detail = (id: string) =>
  asStaff(world, director, 'applications.read', (client) => readApplication(client, id));

test(
  'an application carries it from the stated age down, in its page, its row and the filter',
  async () => {
    const season = await seedRowsSeason(world, { startsOn: '2030-03-15' });
    // Before the season says an age, nobody is below it.
    const below = await insertRow(world, { season, birthDate: '1990-03-16' });
    const stated = await insertRow(world, { season, birthDate: '1990-03-15' });
    const undated = await insertRow(world, { season, birthDate: null });
    expect((await list(`season=${season.id}`)).rows.map((row) => row.belowAge)).toEqual([
      false,
      false,
      false,
    ]);

    await setAges(season, STATED, LOWEST);
    const { rows } = await list(`season=${season.id}`);
    const flagged = (id: string) => rows.find((row) => row.id === id)?.belowAge;
    expect(flagged(below.id)).toBe(true);
    expect(flagged(stated.id)).toBe(false);
    expect(flagged(undated.id)).toBe(false);
    const filtered = await list(`season=${season.id}&flag=below_age`);
    expect(filtered.rows.map((row) => row.id)).toEqual([below.id]);
    expect(filtered.total).toBe(1);

    const read = await detail(below.id);
    expect(read?.belowAge).toBe(true);
    expect((await detail(stated.id))?.belowAge).toBe(false);
    // Their own age is one short of the stated one; the lowest is in neither reading.
    expect(read?.age).toBe(STATED - 1);
    expect(JSON.stringify([read, rows])).not.toMatch(/lowest/i);
    // As a number of its own: the id and the name in the address are drawn by chance and may hold its digits.
    expect(JSON.stringify(read?.season)).not.toMatch(
      new RegExp(`(?<![0-9a-f])${String(LOWEST)}(?![0-9a-f])`),
    );
  },
  LONG_TIMEOUT,
);

test(
  'a season without a first day flags nobody',
  async () => {
    const season = await seedRowsSeason(world, { startsOn: null });
    await setAges(season, STATED, null);
    await insertRow(world, { season, birthDate: '2015-01-01' });
    expect((await list(`season=${season.id}`)).rows).toMatchObject([{ belowAge: false }]);
  },
  LONG_TIMEOUT,
);
