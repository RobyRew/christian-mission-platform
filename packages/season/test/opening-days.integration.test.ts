// The days the sheet of an opening begins with and the hour that is typed in it (docs/slices/P1-24.md, section 4;
// src/teams/when.ts), against the seeded database: an hour is one of the season's own clock, which the database reads,
// and a plan with such an hour is kept and taken back. The season is the seed's, three hours ahead of UTC in summer.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type pg from 'pg';

import { type Client, createPool, withClient } from '../../db/src/client.ts';
import { withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { closeOpening, planOpening, readOpening } from '../src/teams/opening.ts';
import { momentIn, readOpeningDays } from '../src/teams/when.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let app: pg.Pool;
let season: string;
let person: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ season: string; person: string }>(
      `select (select id::text from season where slug = 'summer-camps-2027') as season,
              (select person_id::text from role_assignment where role = 'director' and revoked_at is null limit 1)
                as person`,
    );
    const [row] = rows;
    if (row === undefined) throw new Error('The seed was not read');
    ({ season, person } = row);
  });
  app = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

/** Runs `work` as somebody of the office who manages the teams of the season of this summer. */
const manage = <Result>(work: (client: Client) => Promise<Result>): Promise<Result> =>
  withContext(
    app,
    {
      actor: {
        person,
        purpose: 'teams.manage',
        permissions: [],
        regions: [],
        seasons: [season],
        teams: [],
      },
    },
    work as never,
  );

describe('the days of the season', () => {
  test('are read by its own clock, with the training and the first day', async () => {
    const days = await manage((client) => readOpeningDays(client, season));
    expect(days).toEqual({
      timeZone: 'Europe/Bucharest',
      today: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Bucharest' }).format(new Date()),
      trainingDay: '2027-07-10',
      trainingHour: '10:00',
      startsOn: '2027-08-02',
    });
  });

  test('of a season that is not there are refused', async () => {
    const nowhere = '5eed0002-0000-4000-8000-0000000000ff';
    await expect(manage((client) => readOpeningDays(client, nowhere))).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('a typed day and hour', () => {
  const at = (day: string, hour: string, of = season) =>
    manage((client) => momentIn(client, of, { day, hour }));

  test.each([
    ['in summer', '2027-07-10', '16:00', '2027-07-10T13:00:00.000Z'],
    ['in winter', '2027-01-10', '16:00', '2027-01-10T14:00:00.000Z'],
    // A browser sends the seconds when a field has them.
    ['with its seconds', '2027-07-10', '16:00:30', '2027-07-10T13:00:00.000Z'],
    // The night the clock jumps from three to four.
    ['that the clock jumps over', '2027-03-28', '03:30', '2027-03-28T01:30:00.000Z'],
  ])('%s is the moment of the season’s clock', async (_when, day, hour, moment) => {
    expect((await at(day, hour))?.toISOString()).toBe(moment);
  });

  test.each([
    ['2027-02-30', '16:00'],
    ['10/07/2027', '16:00'],
    ['', '16:00'],
    ['2027-07-10', ''],
    ['2027-07-10', '24:00'],
    ['2027-07-10', '4 pm'],
  ])('%s, %s is no moment', async (day, hour) => {
    expect(await at(day, hour)).toBeNull();
  });
});

test('an hour of the sheet is planned, moved and taken back while nobody has opened theirs', async () => {
  await withClient(database.urls.admin, (client) =>
    client.query(
      `insert into team_opening (season_id) values ($1)
       on conflict (season_id) do update set way = null, opens_at = null, leaders_at = null, countdown = false`,
      [season],
    ),
  );
  const day = '2027-07-10';
  const planned = await manage(async (client) => {
    const { version } = await readOpening(client, season);
    const opensAt = await momentIn(client, season, { day, hour: '16:00' });
    const leadersAt = await momentIn(client, season, { day: '2027-07-09', hour: '18:00' });
    await planOpening(client, {
      season,
      way: 'hour',
      opensAt,
      countdown: true,
      leadersAt,
      version,
    });
    return readOpening(client, season);
  });
  expect(planned).toMatchObject({
    way: 'hour',
    opensAt: new Date('2027-07-10T13:00:00Z'),
    leadersAt: new Date('2027-07-09T15:00:00Z'),
    countdown: true,
    closable: true,
  });
  const moved = await manage(async (client) => {
    const opensAt = await momentIn(client, season, { day, hour: '17:30' });
    await planOpening(client, { season, way: 'hour', opensAt, version: planned.version });
    return readOpening(client, season);
  });
  expect(moved).toMatchObject({ opensAt: new Date('2027-07-10T14:30:00Z'), leadersAt: null });
  // Two people with the same page: the second hour is refused.
  await expect(
    manage((client) =>
      planOpening(client, {
        season,
        way: 'hour',
        opensAt: new Date('2027-07-11T13:00:00Z'),
        version: planned.version,
      }),
    ),
  ).rejects.toMatchObject({ code: 'stale' });
  const back = await manage(async (client) => {
    await closeOpening(client, { season });
    return readOpening(client, season);
  });
  expect(back).toMatchObject({ way: null, opensAt: null });
});

test.each([
  ['nobody of them has looked', false],
  ['they have opened theirs', true],
])(
  'leaders who know stay as they are when the hour of the others moves, while %s',
  async (_when, pressed) => {
    const admin = (text: string) =>
      withClient(database.urls.admin, (client) => client.query(text, [season]));
    await admin(
      `insert into team_opening (season_id) values ($1)
     on conflict (season_id) do update set way = null, opens_at = null, leaders_at = null, countdown = false`,
    );
    // Chosen for the next minute with less than thirty seconds left, theirs is thirty seconds from now to the microsecond.
    await manage(async (client) => {
      const { version, now } = await readOpening(client, season);
      await planOpening(client, {
        season,
        way: 'hour',
        opensAt: new Date('2027-07-10T13:00:00Z'),
        leadersAt: new Date(now.getTime() + 5000),
        version,
      });
    });
    // An hour later they were told, and may have pressed.
    await admin(
      `update team_opening set leaders_at = date_trunc('second', leaders_at) - interval '1 hour' + interval '123456 microseconds'
      where season_id = $1`,
    );
    const leads = `season_id = $1 and function in ('leader', 'assistant_leader')`;
    await admin(`update team_member set notified_at = now() where ${leads}`);
    if (pressed) {
      await admin(
        `update team_member set opened_at = now(), opened_how = 'pressed' where ${leads}`,
      );
    }
    const { held, moved } = await manage(async (client) => {
      const before = await readOpening(client, season);
      await planOpening(client, {
        season,
        way: 'hour',
        opensAt: new Date('2027-07-11T13:00:00Z'),
        leadersAt: before.leadersAt,
        version: before.version,
      });
      return { held: before, moved: await readOpening(client, season) };
    });
    expect(held.told).toBeGreaterThan(0);
    expect(moved).toMatchObject({
      opensAt: new Date('2027-07-11T13:00:00Z'),
      leadersAt: held.leadersAt,
      told: held.told,
      opened: held.opened,
    });
    await admin(
      `update team_member set notified_at = null, opened_at = null, opened_how = null where season_id = $1`,
    );
  },
);
