/**
 * The programme of a day and an event for several teams in the store (docs/slices/P1-22.md, 3.3 and question 7;
 * docs/slices/P1-24.md, rule 3): what a form of an event gives, moving one to another day, taking the programme of a day
 * for another, and the day a Team Leader changes for their own team. Written over the seed's season, whose teams are put
 * out as the superuser; each call is made as `app` makes it. Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, type Queryable, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { readSeasonDays } from '../src/events/dates.ts';
import {
  addEvent,
  listCalendar,
  moveEvent,
  readEvent as readRecord,
  removeEvent,
  saveEvent,
  setCancelled,
} from '../src/events/events.ts';
import { type EventValues, type HourValues, readEvent, readHour } from '../src/events/input.ts';
import { readOwnEvents } from '../src/events/portal.ts';
import {
  addTeamHour,
  leaveOutHour,
  programmeDays,
  programmeTeams,
  readTeamDay,
  saveTeamHour,
  takeBackHour,
  takeDay,
} from '../src/events/programme.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const LEADER = someone(1);
const HELPER = someone(4);
const ELSEWHERE = someone(7);
const OFFICE = someone(9);

let database: MigratedDatabase;

const asApp = <T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> =>
  withClient(database.urls.app, (client) => withContext(client, context, work));

const office = <T>(work: (client: Queryable) => Promise<T>): Promise<T> =>
  asApp(
    {
      actor: {
        person: OFFICE,
        purpose: 'events.manage',
        permissions: ['events.manage'],
        regions: [],
        seasons: [],
        teams: [],
      },
    },
    work,
  );
const leads = <T>(work: (client: Queryable) => Promise<T>): Promise<T> =>
  asApp(
    {
      actor: {
        person: LEADER,
        purpose: 'programme.manage',
        permissions: [],
        regions: [],
        seasons: [],
        teams: [NORTH],
        conditions: ['assignments_published'],
      },
    },
    work,
  );
/** The titles somebody reads on a day of theirs. */
const readBy = async (person: string, day: string): Promise<string[]> => {
  const events = await asApp(
    { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } },
    (client) =>
      readOwnEvents(client, {
        from: new Date(`${day}T00:00:00Z`),
        to: new Date(`${day}T22:00:00Z`),
      }),
  );
  return events
    .filter((event) => event.kind === 'programme')
    .map((event) => (event.cancelled ? `(${event.title.en})` : event.title.en));
};

const admin = (text: string, values: unknown[] = []): Promise<unknown> =>
  withClient(database.urls.admin, (client) => client.query(text, values));

function values(overrides: Partial<EventValues> = {}): EventValues {
  return {
    kind: 'programme',
    visibility: 'season',
    season: SEASON,
    region: null,
    team: null,
    teams: [],
    role: null,
    title: { en: 'Example hour' },
    description: null,
    place: null,
    allDay: false,
    startsOn: '2027-08-03',
    endsOn: '2027-08-03',
    startTime: '09:00',
    endTime: '10:00',
    timeZone: 'Europe/Bucharest',
    ...overrides,
  };
}
const hour = (overrides: Partial<HourValues> = {}): HourValues => ({
  title: { en: 'Our own hour' },
  description: null,
  place: null,
  startTime: '11:00',
  endTime: '12:00',
  ...overrides,
});

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  // The teams are out, and the three people of the test have opened theirs.
  await admin('delete from team_opening where season_id = $1', [SEASON]);
  await admin(
    `insert into team_opening (season_id, way, opens_at, version) values ($1, 'now', now() - interval '2 days', 1)`,
    [SEASON],
  );
  await admin(
    `update team_member set opened_at = now(), opened_how = 'pressed', notified_at = now()
      where season_id = $1 and person_id = any ($2)`,
    [SEASON, [LEADER, HELPER, ELSEWHERE]],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('what a form gives', () => {
  const read = (fields: Record<string, unknown>): EventValues =>
    readEvent(
      (field) =>
        ({
          kind: 'programme',
          visibility: 'team',
          'title.en': 'Example',
          startsOn: '2027-08-03',
          startTime: '09:00',
          timeZone: 'Europe/Bucharest',
          ...fields,
        })[field],
      (team) => (team === NORTH || team === RIVERSIDE ? SEASON : undefined),
    );
  const faults = (fields: Record<string, unknown>): unknown => {
    try {
      read(fields);
      return [];
    } catch (error) {
      return (error as { fields?: string[] }).fields;
    }
  };

  test('one team is a team, several are a list, each once, of the season they share', () => {
    expect(read({ team: [NORTH] })).toMatchObject({ team: NORTH, teams: [], season: SEASON });
    expect(read({ team: [RIVERSIDE, NORTH, NORTH] })).toMatchObject({
      team: null,
      teams: [NORTH, RIVERSIDE],
      season: SEASON,
    });
    expect(faults({ team: [] })).toEqual(['team']);
    expect(faults({ team: [NORTH, someone(1)] })).toEqual(['team']);
  });

  test('the programme is for the season or for teams, and has an hour', () => {
    expect(faults({ visibility: 'public' })).toEqual(['visibility']);
    expect(faults({ visibility: 'role', role: 'missionary' })).toEqual(['visibility']);
    expect(faults({ team: NORTH, allDay: 'yes', startTime: '' })).toEqual(['startTime']);
  });

  test('hours in the wrong order are said at the second one', () => {
    expect(faults({ team: NORTH, endTime: '08:00' })).toEqual(['endTime']);
    expect(faults({ team: NORTH, endTime: '08:00', endsOn: '2027-08-04' })).toEqual([]);
    expect(() =>
      readHour((field) => ({ 'title.en': 'A', startTime: '10:00', endTime: '09:00' })[field]),
    ).toThrow(expect.objectContaining({ fields: ['endTime'] }));
    expect(readHour((field) => ({ 'title.en': 'A', startTime: '10:00' })[field])).toMatchObject({
      startTime: '10:00',
      endTime: '10:00',
    });
  });
});

describe('an event is moved to another day', () => {
  test('with its hours and its length in its own zone, over a change of the clock', async () => {
    const moved = await office(async (client) => {
      const id = await addEvent(
        client,
        values({
          startsOn: '2027-10-30',
          endsOn: '2027-10-31',
          startTime: '18:00',
          endTime: '02:00',
        }),
      );
      const from = await moveEvent(client, { id, expected: 1, day: '2027-11-01' });
      return { ...(await readRecord(client, id)), ...from };
    });
    expect(moved).toMatchObject({
      from: '2027-10-30',
      startsOn: '2027-11-01',
      endsOn: '2027-11-02',
      startTime: '18:00',
      endTime: '02:00',
      version: 2,
    });
  });

  test('a version that is not the last is refused, and the same day changes nothing', async () => {
    const id = await office((client) => addEvent(client, values()));
    await office((client) => moveEvent(client, { id, expected: 1, day: '2027-08-03' }));
    expect((await office((client) => readRecord(client, id))).version).toBe(1);
    await expect(
      office((client) => moveEvent(client, { id, expected: 2, day: '2027-08-04' })),
    ).rejects.toMatchObject({ code: 'stale' });
    await office((client) => removeEvent(client, { id, expected: 1 }));
  });
});

describe('the programme of a day', () => {
  test('is taken for another day once, without what is cancelled and what one team changed', async () => {
    const day = '2027-08-05';
    const next = '2027-08-06';
    await office(async (client) => {
      await addEvent(client, values({ title: { en: 'First' }, startsOn: day, endsOn: day }));
      await addEvent(
        client,
        values({
          title: { en: 'Second' },
          startsOn: day,
          endsOn: day,
          startTime: '14:00',
          endTime: '15:00',
          visibility: 'team',
          teams: [NORTH, RIVERSIDE],
        }),
      );
      const off = await addEvent(
        client,
        values({ title: { en: 'Off' }, startsOn: day, endsOn: day }),
      );
      await setCancelled(client, { id: off, expected: 1, cancelled: true });
      await addEvent(
        client,
        values({ kind: 'meeting', title: { en: 'Meeting' }, startsOn: day, endsOn: day }),
      );
    });
    const [first] = await leads((client) => readTeamDay(client, { team: NORTH, day }));
    if (first === undefined) throw new Error('The day of the team is empty');
    await leads((client) =>
      saveTeamHour(client, { team: NORTH, id: first.id, expected: first.version, values: hour() }),
    );
    const take = (): Promise<number> =>
      office((client) => takeDay(client, { season: SEASON, from: day, to: next }));
    expect(await take()).toBe(2);
    expect(await take()).toBe(0);
    expect(await readBy(ELSEWHERE, next)).toEqual(['First', 'Second']);
    expect(await office((client) => programmeDays(client, SEASON))).toEqual(
      expect.arrayContaining([
        { day, count: 2 },
        { day: next, count: 2 },
      ]),
    );
    // The hour is that of the clock on the wall of the season.
    const [taken] = await leads((client) => readTeamDay(client, { team: NORTH, day: next }));
    expect(taken).toMatchObject({ startTime: '09:00', from: 'all', title: { en: 'First' } });
  });
});

describe('a day that is taken twice at once', () => {
  test('is added once: the second taking waits for the first and reads what it wrote', async () => {
    const day = '2027-08-11';
    const next = '2027-08-12';
    for (const title of ['One', 'Two', 'Three']) {
      await office((client) =>
        addEvent(client, values({ title: { en: title }, startsOn: day, endsOn: day })),
      );
    }
    const taken = await Promise.all(
      [1, 2, 3].map(() =>
        office((client) => takeDay(client, { season: SEASON, from: day, to: next })),
      ),
    );
    expect(taken.toSorted()).toEqual([0, 0, 3]);
    expect(await office((client) => programmeDays(client, SEASON))).toContainEqual({
      day: next,
      count: 3,
    });
  });
});

describe('a season that is archived', () => {
  test('takes no new event, and none of its own changes', async () => {
    const { rows } = (await admin(
      `select id::text as id from season where state = 'archived' limit 1`,
    )) as { rows: { id: string }[] };
    const [season] = rows;
    if (season === undefined) throw new Error('The seed has no archived season');
    const day = '2026-08-04';
    const given = values({ kind: 'meeting', season: season.id, startsOn: day, endsOn: day });
    await expect(office((client) => addEvent(client, given))).rejects.toMatchObject({
      code: 'not_found',
    });
    const made = (await admin(
      `insert into event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
       values ($1, 'meeting', 'season', '{"en": "Look back"}', '2026-08-04T17:00Z', '2026-08-04T18:00Z', 'UTC')
       returning id::text as id`,
      [season.id],
    )) as { rows: { id: string }[] };
    const id = made.rows[0]?.id ?? '';
    expect((await office((client) => readRecord(client, id))).archived).toBe(true);
    const change = { id, expected: 1 };
    const refused = [
      (client: Queryable) => saveEvent(client, { ...change, values: given }),
      // Nor is it saved from the archived season into one that runs.
      (client: Queryable) => saveEvent(client, { ...change, values: { ...given, season: SEASON } }),
      (client: Queryable) => moveEvent(client, { ...change, day: '2026-08-05' }),
      (client: Queryable) => setCancelled(client, { ...change, cancelled: true }),
      (client: Queryable) => removeEvent(client, change),
      (client: Queryable) => takeDay(client, { season: season.id, from: day, to: '2026-08-06' }),
    ];
    for (const work of refused) {
      await expect(office<unknown>(work)).rejects.toMatchObject({ code: 'not_found' });
    }
    expect(await office((client) => readRecord(client, id))).toMatchObject({
      version: 1,
      cancelled: false,
      startsOn: day,
    });
  });
});

describe('the day of a leader’s own team', () => {
  const day = '2027-08-08';
  const dayOf = () => leads((client) => readTeamDay(client, { team: NORTH, day }));

  test('what was written for all is changed for their team alone, left out, and taken back', async () => {
    const id = await office((client) =>
      addEvent(client, values({ title: { en: 'Morning' }, startsOn: day, endsOn: day })),
    );
    expect(await leads((client) => programmeTeams(client))).toMatchObject([
      { id: NORTH, season: SEASON, timeZone: 'Europe/Bucharest' },
    ]);
    expect(await dayOf()).toMatchObject([{ id, from: 'all', cancelled: false, instead: null }]);

    const mine = await leads((client) =>
      saveTeamHour(client, { team: NORTH, id, expected: 1, values: hour() }),
    );
    expect(mine).not.toBe(id);
    expect(await dayOf()).toMatchObject([
      {
        id: mine,
        from: 'changed',
        startTime: '11:00',
        instead: { title: { en: 'Morning' }, startTime: '09:00' },
      },
    ]);
    expect(await readBy(HELPER, day)).toEqual(['Our own hour']);
    expect(await readBy(ELSEWHERE, day)).toEqual(['Morning']);

    const [changed] = await dayOf();
    await leads((client) =>
      leaveOutHour(client, { team: NORTH, id: mine, expected: changed?.version ?? 0 }),
    );
    expect(await readBy(HELPER, day)).toEqual(['(Our own hour)']);
    const [left] = await dayOf();
    expect(left).toMatchObject({ cancelled: true, from: 'changed' });
    await leads((client) =>
      takeBackHour(client, { team: NORTH, id: mine, expected: left?.version ?? 0 }),
    );
    expect(await readBy(HELPER, day)).toEqual(['Morning']);
    await office((client) => removeEvent(client, { id, expected: 1 }));
  });

  test('they add an hour of their own, and take it away', async () => {
    const id = await leads((client) => addTeamHour(client, { team: NORTH, day, values: hour() }));
    expect(await dayOf()).toMatchObject([
      { id, from: 'own', startTime: '11:00', endTime: '12:00' },
    ]);
    expect(await readBy(ELSEWHERE, day)).toEqual([]);
    await expect(
      leads((client) => leaveOutHour(client, { team: NORTH, id, expected: 1 })),
    ).rejects.toMatchObject({ code: 'not_found' });
    await leads((client) => takeBackHour(client, { team: NORTH, id, expected: 1 }));
    expect(await dayOf()).toEqual([]);
  });

  test('another team’s day is not there for them, to read or to write', async () => {
    const theirs = await office((client) =>
      addEvent(client, values({ visibility: 'team', team: RIVERSIDE, startsOn: day, endsOn: day })),
    );
    expect(await leads((client) => readTeamDay(client, { team: RIVERSIDE, day }))).toEqual([]);
    const tries: ((client: Queryable) => Promise<unknown>)[] = [
      (client) => addTeamHour(client, { team: RIVERSIDE, day, values: hour() }),
      (client) =>
        saveTeamHour(client, { team: RIVERSIDE, id: theirs, expected: 1, values: hour() }),
      (client) => saveTeamHour(client, { team: NORTH, id: theirs, expected: 1, values: hour() }),
      (client) => takeBackHour(client, { team: NORTH, id: theirs, expected: 1 }),
    ];
    for (const attempt of tries) {
      await expect(leads(attempt)).rejects.toMatchObject({ code: 'not_found' });
    }
    await office((client) => removeEvent(client, { id: theirs, expected: 1 }));
  });

  test('a row of the team goes along with the day it stands in, and away when the entry is not theirs', async () => {
    const to = '2027-08-10';
    const id = await office((client) =>
      addEvent(client, values({ title: { en: 'Evening' }, startsOn: day, endsOn: day })),
    );
    await leads((client) => saveTeamHour(client, { team: NORTH, id, expected: 1, values: hour() }));
    await office((client) => moveEvent(client, { id, expected: 1, day: to }));
    expect(await dayOf()).toEqual([]);
    expect(await leads((client) => readTeamDay(client, { team: NORTH, day: to }))).toMatchObject([
      { from: 'changed', startTime: '11:00', title: { en: 'Our own hour' } },
    ]);
    await office((client) =>
      saveEvent(client, {
        id,
        expected: 2,
        values: values({
          title: { en: 'Evening' },
          visibility: 'team',
          team: RIVERSIDE,
          startsOn: to,
          endsOn: to,
        }),
      }),
    );
    expect(await leads((client) => readTeamDay(client, { team: NORTH, day: to }))).toEqual([]);
    expect(await readBy(HELPER, to)).toEqual([]);
  });
});

describe('the calendar of the office', () => {
  test('holds the season and what is of none, the rows of the teams apart', async () => {
    const [first] = await office((client) =>
      listCalendar(client, {
        season: SEASON,
        from: new Date('2027-08-01T00:00:00Z'),
        to: new Date('2027-09-01T00:00:00Z'),
      }),
    );
    expect(first).toMatchObject({ season: SEASON, version: expect.any(Number) as number });
    const other = await office((client) =>
      listCalendar(client, {
        season: null,
        from: new Date('2020-01-01T00:00:00Z'),
        to: null,
      }),
    );
    expect(other.every((event) => event.season === null)).toBe(true);
    const all = await office((client) =>
      listCalendar(client, { season: SEASON, from: new Date('2020-01-01T00:00:00Z'), to: null }),
    );
    expect(all.every((event) => event.replaces === null)).toBe(true);
    expect(all.length).toBeGreaterThan(other.length);
  });

  test('reads the days of the season from its own row', async () => {
    const days = await office((client) => readSeasonDays(client, SEASON, { from: null, to: null }));
    expect(days.map((day) => day.date)).toContain('mission');
    expect(days.map((day) => day.date)).not.toContain('teams');
  });
});
