/**
 * What Today reads (src/components/portal/today.ts; docs/slices/P1-22.md, 3.11), over the seeded database: Nadia leads
 * the north team and has her second step here, Iris is in it, Sofía is accepted, Mihai waits for an answer, Lucía has
 * not sent her application, Ana is the president and takes part in nothing.
 */
import { createPool, withClient } from '@platform/db/client';
import { openOwnTeam, readOwnDoors } from '@platform/season/teams/opening';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { asOwn } from '../src/applicant.ts';
import { loadBefore } from '../src/components/portal/before.ts';
import { loadHome, withSessionFactor } from '../src/components/portal/load.ts';
import {
  loadCampDay,
  loadHeld,
  readKept,
  readTodaySeasons,
  type TodaySeason,
  todayView,
} from '../src/components/portal/today.ts';
import { loadWaiting } from '../src/components/portal/waiting.ts';
import { tripOf } from '../src/components/trip-steps/steps.ts';

const LONG_TIMEOUT = 180_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const MIHAI = '5eed0001-0000-4000-8000-000000000009';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const ANA = '5eed0001-0000-4000-8000-000000000001';

const NOW = new Date('2026-12-24T09:00:00Z');
const REQUEST = { now: NOW, requestId: 'req-example' };
const MEMBER = { ...REQUEST, manages: false };

let database: MigratedDatabase;
let app: pg.Pool;

const seasonsOf = (person: string, context = person): Promise<TodaySeason[]> =>
  asOwn(app, context, (client) => readTodaySeasons(client, person, NOW));
const nearOf = async (person: string): Promise<TodaySeason> => {
  const near = tripOf(await seasonsOf(person));
  if (near === undefined) throw new Error('No season');
  return near;
};
/** Home as `person` opens it, with their second step done. */
const homeOf = (person: string) =>
  withSessionFactor(
    () => Promise.resolve(true),
    () => asOwn(app, person, (client) => loadHome(client, person, NOW)),
  );

/** Statements as the owner, with the triggers of `table` off: the state a test starts from. */
async function set(table: string, ...statements: [string, unknown[]][]): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query(`alter table ${table} disable trigger user`);
    for (const [text, values] of statements) {
      expect((await client.query(text, values)).rowCount).toBeGreaterThan(0);
    }
    await client.query(`alter table ${table} enable trigger user`);
    await client.query('commit');
  });
}
const eventAt = (title: string, from: string, to: string): [string, unknown[]] => [
  `insert into event (kind, visibility, season_id, title, starts_at, ends_at, all_day, time_zone, created_by)
   select kind, 'season', $1, $2, $3, $4, false, 'Europe/Bucharest', created_by from event limit 1`,
  [SUMMER_CAMPS, JSON.stringify({ en: title, ro: title, es: title }), from, to],
];

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await set('role_assignment', [
    `update role_assignment set active = true where person_id = $1 and role = 'team_leader'`,
    [NADIA],
  ]);
  app = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the seasons of Today', () => {
  test('are the person’s own, each with its page', async () => {
    const viewsOf = async (person: string) => (await seasonsOf(person)).map(todayView);
    expect(await viewsOf(SOFIA)).toEqual(['before']);
    expect(await viewsOf(IRIS)).toEqual(['before']);
    // Whoever does not go yet reads their application, sent or not.
    expect(await viewsOf(MIHAI)).toEqual(['application']);
    expect(await viewsOf(LUCIA)).toEqual(['application']);
    // The control: whoever takes part in none has none, though her role reads them all.
    expect(await viewsOf(ANA)).toEqual([]);
  });

  test('say the training day with its hour and place, and the days left', async () => {
    const nadia = await nearOf(NADIA);
    expect(nadia).toMatchObject({
      id: SUMMER_CAMPS,
      today: '2026-12-24',
      daysLeft: 220,
      trainingDay: '2027-07-10',
      team: { name: 'Example Village North', leads: true },
    });
    expect(nadia.trainingHour).toMatch(/^\d\d:\d\d$/);
    expect(nadia.trainingVenue).not.toBeNull();
  });

  test('say by which days something is asked until that day is over, and then no more', async () => {
    const due = (travel: string, contribution: string): [string, unknown[]] => [
      'update season set travel_due_on = $2, contribution_due_on = $3 where id = $1',
      [SUMMER_CAMPS, travel, contribution],
    ];
    await set('season', due('2027-07-20', '2026-12-24'));
    expect(await nearOf(SOFIA)).toMatchObject({
      travelDueOn: '2027-07-20',
      contributionDueOn: '2026-12-24',
    });
    await set('season', due('2026-12-23', '2026-12-23'));
    expect(await nearOf(SOFIA)).toMatchObject({ travelDueOn: null, contributionDueOn: null });
  });

  test('say nothing of an application read in another person’s context', async () => {
    const seasons = await seasonsOf(NADIA, MIHAI);
    expect(seasons.map(({ application, team }) => [application, team])).toEqual(
      seasons.map(() => [null, null]),
    );
  });

  test('leave no record beside those of the dashboard, which is read first and says the same reading', async () => {
    const recordsOf = async (visit: (client: pg.PoolClient) => Promise<unknown>) => {
      const count = async () =>
        withClient(database.urls.admin, async (client) => {
          const { rows } = await client.query<{ count: number }>(
            'select count(*)::int as count from data_access_event where actor_person = $1',
            [SOFIA],
          );
          return rows[0]?.count ?? 0;
        });
      const before = await count();
      await asOwn(app, SOFIA, visit);
      return (await count()) - before;
    };
    const home = await recordsOf((client) => loadHome(client, SOFIA, NOW));
    expect(home).toBeGreaterThan(0);
    const both = await recordsOf(async (client) => {
      await loadHome(client, SOFIA, NOW);
      await readTodaySeasons(client, SOFIA, NOW);
    });
    expect(both).toBe(home);
  });
});

describe('what the person’s own tasks and money give', () => {
  test('the cash is the leader’s, of the team they lead, and nobody else’s', async () => {
    const { actor } = await homeOf(NADIA);
    const season = await nearOf(NADIA);
    if (actor === undefined || season.team === null) throw new Error('No leader');
    const waiting = await loadWaiting(app, NADIA, actor, REQUEST);
    expect(waiting.mine.length).toBeGreaterThan(0);
    expect(waiting.mine.every((task) => task.mine)).toBe(true);
    const held = await loadHeld(app, actor, season.team.id, waiting.money, REQUEST);
    expect(held.length).toBeGreaterThan(0);
    // The control: a team that is not among the leader's money has none.
    expect(await loadHeld(app, actor, SUMMER_CAMPS, waiting.money, REQUEST)).toEqual([]);
  });
});

describe('the contribution of a season', () => {
  test('waits for whoever has a place and a sum to give, until somebody marks it as given', async () => {
    const asked = async (person: string) => {
      const { actor } = await homeOf(person);
      return (await loadWaiting(app, person, actor, REQUEST)).contributions;
    };
    const [own, ...others] = await asked(SOFIA);
    expect(others).toEqual([]);
    expect(own).toMatchObject({ season: SUMMER_CAMPS, contribution: { state: 'pending' } });
    expect(own?.contribution.expected?.amountMinor).toBeGreaterThan(0);
    // Mihai has no place yet, and nothing is asked of him.
    expect(await asked(MIHAI)).toEqual([]);

    await set('contribution', [
      `insert into contribution (application_id, season_id, state, set_by) values ($1, $2, 'paid', $3)`,
      [own?.application, SUMMER_CAMPS, ANA],
    ]);
    expect(await asked(SOFIA)).toEqual([]);
  });
});

describe('a day at camp', () => {
  test('without an event of today there is no hour, and the team is read for whom to call', async () => {
    const camp = await loadCampDay(app, IRIS, await nearOf(IRIS), MEMBER);
    expect(camp.hours).toEqual([]);
    expect(camp.team?.roster.some((each) => each.own)).toBe(true);
    // Iris leads nobody: the late work of others is not hers to read.
    expect(camp.late).toEqual([]);
  });

  test('a leader reads what is late in their team and is somebody else’s', async () => {
    // A task is late by the day in the season's time zone (packages/season/src/tasks/tasks.ts); three days ago is at any hour.
    await set('task', [
      `update task set due_on = current_date - 3, state = 'todo', done_at = null
        where team_id = $1`,
      [(await nearOf(NADIA)).team?.id],
    ]);
    const { late } = await loadCampDay(app, NADIA, await nearOf(NADIA), MEMBER);
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((task) => task.overdue && !task.mine)).toBe(true);
    // Whoever may move the team's tasks reads the same without being its leader, and nobody else does.
    const iris = await nearOf(IRIS);
    expect((await loadCampDay(app, IRIS, iris, MEMBER)).late).toEqual([]);
    const managed = await loadCampDay(app, IRIS, iris, { ...REQUEST, manages: true });
    expect(managed.late.length).toBeGreaterThan(0);
  });

  test('the events of today are its hours, for whoever sees the event, and the team is read beside them', async () => {
    await set(
      'event',
      eventAt('Bible hour', '2026-12-24T08:00:00Z', '2026-12-24T09:30:00Z'),
      eventAt('Prayer', '2026-12-24T05:30:00Z', '2026-12-24T06:30:00Z'),
      eventAt('Tomorrow', '2026-12-25T08:30:00Z', '2026-12-25T09:30:00Z'),
    );
    const camp = await loadCampDay(app, IRIS, await nearOf(IRIS), MEMBER);
    expect(camp.hours.map((event) => event.title.en)).toEqual(['Prayer', 'Bible hour']);
    expect(camp.team?.roster.some((each) => each.own)).toBe(true);
  });
});

describe('before camp', () => {
  const before = async (person: string) => {
    const home = await homeOf(person);
    return loadBefore(app, person, await nearOf(person), { ...REQUEST, past: home.past });
  };

  test('says who came before, and nothing of a team or a day of the teams that is not open', async () => {
    const sofia = await before(SOFIA);
    expect(sofia).toMatchObject({ came: false, last: undefined, team: undefined });
    expect(sofia.hours).toEqual([]);
    // Nadia took part in the season of 2025, and her team of this one is open to her.
    const nadia = await before(NADIA);
    expect(nadia.came).toBe(true);
    expect(nadia.team?.season.id).toBe(SUMMER_CAMPS);
  });

  test('says a day at camp once its programme has hours', async () => {
    await set(
      'event',
      eventAt('Breakfast', '2027-08-03T05:15:00Z', '2027-08-03T06:00:00Z'),
      eventAt('Songs', '2027-08-03T06:30:00Z', '2027-08-03T07:30:00Z'),
      eventAt('Crafts', '2027-08-03T08:30:00Z', '2027-08-03T09:30:00Z'),
    );
    const { hours } = await before(SOFIA);
    expect(hours.map((event) => event.title.en)).toEqual(['Breakfast', 'Songs', 'Crafts']);
  });

  test('says the day the teams are told to whoever waits for it, and not to a leader who knows first', async () => {
    const doorOf = async (person: string) =>
      (await asOwn(app, person, readOwnDoors)).find((door) => door.season === SUMMER_CAMPS)?.state;
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query('delete from team_opening where season_id = $1', [SUMMER_CAMPS]);
      await client.query(
        `insert into team_opening (season_id, way, opens_at, countdown, leaders, leaders_at)
         values ($1, 'hour', now() + interval '9 days', true, 'before', now() - interval '1 hour')`,
        [SUMMER_CAMPS],
      );
      await client.query(
        'update team_member set opened_at = null, opened_how = null where season_id = $1',
        [SUMMER_CAMPS],
      );
      await client.query('update team set opened_at = null where season_id = $1', [SUMMER_CAMPS]);
      await client.query('commit');
    });
    expect(await doorOf(SOFIA)).toBe('closed');
    expect((await before(SOFIA)).toldAt).toBeInstanceOf(Date);
    // Nadia leads: hers waits to be opened today, and the day of the others is not hers.
    expect(await doorOf(NADIA)).toBe('ready');
    expect((await before(NADIA)).toldAt).toBeUndefined();
    expect(await asOwn(app, NADIA, (client) => openOwnTeam(client, SUMMER_CAMPS))).toBe(true);
    const opened = await before(NADIA);
    expect(opened.team?.secret).toBe(true);
    expect(opened.toldAt).toBeUndefined();
  });
});

describe('the answers that are kept', () => {
  const kept = (person: string, context = person) =>
    asOwn(app, context, (client) => readKept(client, person));

  test('are of the season of the last application the person sent, and of none that was not sent', async () => {
    expect((await kept(SOFIA))?.year).toBe('2027');
    expect(await kept(LUCIA)).toBeUndefined();
    expect(await kept(ANA)).toBeUndefined();
    // Read in another person's context they are not found.
    expect(await kept(SOFIA, NADIA)).toBeUndefined();
  });

  test('say how the person helps and their T-shirt, the size of their profile first, and nobody else', async () => {
    const write = (sql: string, value: string) =>
      withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        await client.query('alter table application disable trigger user');
        await client.query('alter table person disable trigger user');
        await client.query(sql, [SOFIA, value]);
        await client.query('alter table application enable trigger user');
        await client.query('alter table person enable trigger user');
        await client.query('commit');
      });
    await write(
      'update application set core = core || $2::jsonb where person_id = $1',
      JSON.stringify({ helpDuring: ['songs', 'crafts'], tshirtSize: 's' }),
    );
    await write('update person set tshirt_size = nullif($2, $2) where id = $1', 'none');
    expect(await kept(SOFIA)).toEqual({ year: '2027', helps: ['songs', 'crafts'], size: 's' });
    await write('update person set tshirt_size = $2 where id = $1', 'l');
    expect((await kept(SOFIA))?.size).toBe('l');
  });
});
