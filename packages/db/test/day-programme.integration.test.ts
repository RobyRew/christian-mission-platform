/**
 * The programme of a day (0101_day_programme.sql; docs/slices/P1-22.md, question 7; docs/slices/P1-24.md, rule 3): one
 * entry for several teams, who reads it, the day of a Team Leader's own team and of no other, and what stays silent.
 * Written over the seed's season as the superuser, then read as a service role with a context written by hand, and
 * rolled back. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 180_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** The seed's people by their number: 1 leads North, 4 is of it, 7 is of Riverside, 9 has no team. */
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const LEADER = someone(1);
const HELPER = someone(4);
const ELSEWHERE = someone(7);
const TEAMLESS = someone(9);

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  teams?: string[];
  conditions?: string[];
}

const own = (person: string): Hand => ({ person });
const OFFICE: Hand = { person: TEAMLESS, purpose: 'events.manage', permissions: ['events.manage'] };
/** The leader of North as `withContext` writes them: `programme.manage` in their team, under its condition. */
const LEADS: Hand = {
  person: LEADER,
  purpose: 'programme.manage',
  teams: [NORTH],
  conditions: ['assignments_published'],
};

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

async function valueIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
  const [row] = await rowsIn<{ value: T }>(client, text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

async function become(client: pg.Client, hand: Hand, role = 'app_rw'): Promise<void> {
  await client.query('reset role');
  await client.query(`set local role ${role}`);
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', '', true),
            set_config('platform.teams', $5, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', $6, true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.teams ?? []).join(','),
      (hand.conditions ?? []).join(','),
    ],
  );
}

async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** The constraint a refused statement names, `refused` for a refusal without one, or null for one that passed. */
async function refusalOf(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<string | null> {
  await client.query('savepoint refused');
  try {
    await client.query(text, values);
    await client.query('release savepoint refused');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint refused');
    return (error as { constraint?: string }).constraint ?? 'refused';
  }
}

/** Whether the hour of the teams of the season has come, with nobody's team opened. */
async function opening(client: pg.Client, came: boolean): Promise<void> {
  await leave(client);
  await client.query(
    `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
    [SEASON],
  );
  await client.query('update team set opened_at = null, opened_by = null where season_id = $1', [
    SEASON,
  ]);
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  await client.query(
    `insert into team_opening (season_id, way, opens_at, version)
     values ($1, $2, now() + $3::interval, 1)`,
    [SEASON, came ? 'now' : 'hour', came ? '-2 days' : '1 day'],
  );
  await client.query(
    `select team_roles_sync(person_id, season_id) from team_member where season_id = $1`,
    [SEASON],
  );
}
const secret = (client: pg.Client): Promise<void> => opening(client, false);

async function press(client: pg.Client, person: string): Promise<void> {
  await become(client, own(person));
  expect(await valueIn<boolean>(client, 'select team_open_mine($1) as value', [SEASON])).toBe(true);
}

/** The teams are out, and the leader, the helper and somebody of Riverside have opened theirs. */
async function out(client: pg.Client): Promise<void> {
  await opening(client, true);
  for (const person of [LEADER, HELPER, ELSEWHERE]) await press(client, person);
  await leave(client);
}

interface NewRow {
  kind?: string;
  visibility?: string;
  team?: string | null;
  teams?: string[];
  replaces?: string | null;
  title?: string;
}

const INSERT = `insert into event (season_id, kind, visibility, team_id, teams, replaces, title, starts_at, ends_at,
                                   time_zone)
                values ($1, $2, $3, $4, $5::uuid[], $6, jsonb_build_object('en', $7::text),
                        now() + interval '2 days', now() + interval '2 days 1 hour', 'Europe/Bucharest')`;
const valuesOf = (row: NewRow): unknown[] => [
  SEASON,
  row.kind ?? 'programme',
  row.visibility ??
    ((row.team ?? undefined) === undefined && row.teams === undefined ? 'season' : 'team'),
  row.team ?? null,
  row.teams ?? [],
  row.replaces ?? null,
  row.title ?? 'Example hour',
];
const add = (client: pg.Client, row: NewRow = {}): Promise<string> =>
  valueIn<string>(client, `${INSERT} returning id::text as value`, valuesOf(row));
const refused = (client: pg.Client, row: NewRow): Promise<string | null> =>
  refusalOf(client, INSERT, valuesOf(row));

/** The rows of `ids` that somebody reads as their own. */
async function ownOf(client: pg.Client, person: string, ids: string[]): Promise<string[]> {
  await become(client, own(person));
  const rows = await rowsIn<{ id: string }>(
    client,
    `select id::text as id from own_events(now(), now() + interval '9 days') where id = any ($1) order by id`,
    [ids],
  );
  await leave(client);
  return rows.map((row) => row.id);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('what a row may be', () => {
  test('the programme is of a season, for all of it or for teams, and has an hour', () =>
    rolledBack(async (client) => {
      expect(await refused(client, {})).toBeNull();
      expect(await refused(client, { team: NORTH })).toBeNull();
      expect(await refused(client, { visibility: 'public' })).toBe('event_programme');
      const allDay = `insert into event (season_id, kind, visibility, title, starts_at, ends_at, all_day, time_zone)
                      values ($1, 'programme', 'season', '{"en":"Example"}', now(), now() + interval '1 day', true, 'UTC')`;
      expect(await refusalOf(client, allDay, [SEASON])).toBe('event_programme');
      const noSeason = `insert into event (kind, visibility, title, starts_at, ends_at, time_zone)
                        values ('programme', 'public', '{"en":"Example"}', now(), now() + interval '1 hour', 'UTC')`;
      expect(await refusalOf(client, noSeason)).toBe('event_programme');
    }));

  test('one team is named on its own, several in a list, of the season and each once', () =>
    rolledBack(async (client) => {
      const several = await add(client, { kind: 'meeting', teams: [RIVERSIDE, NORTH, NORTH] });
      expect(
        await valueIn(client, 'select teams as value from event where id = $1', [several]),
      ).toEqual([NORTH, RIVERSIDE]);
      expect(await refused(client, { teams: [NORTH] })).toBe('event_teams');
      expect(await refused(client, { team: NORTH, teams: [NORTH, RIVERSIDE] })).toBe('event_teams');
      expect(await refused(client, { visibility: 'team' })).toBe('event_audience');
      expect(await refused(client, { visibility: 'season', teams: [NORTH, RIVERSIDE] })).toBe(
        'event_audience',
      );
      expect(await refused(client, { teams: [NORTH, someone(1)] })).toBe('event_teams');
    }));

  test('a row stands in the place of a programme its team reads, once', () =>
    rolledBack(async (client) => {
      const all = await add(client);
      const riverside = await add(client, { team: RIVERSIDE });
      const meeting = await add(client, { kind: 'meeting', visibility: 'season' });
      expect(await refused(client, { replaces: all })).toBe('event_replaces');
      expect(await refused(client, { team: NORTH, replaces: riverside })).toBe('event_replaces');
      expect(await refused(client, { team: NORTH, replaces: meeting })).toBe('event_replaces');
      const mine = await add(client, { team: NORTH, replaces: all });
      expect(await refused(client, { team: NORTH, replaces: all })).toBe('event_replaces_once');
      expect(await refused(client, { team: NORTH, replaces: mine })).toBe('event_replaces');
      expect(await refused(client, { team: RIVERSIDE, replaces: all })).toBeNull();
    }));
});

describe('a team that goes', () => {
  test('leaves an event for several to the others, and takes the last one with it', () =>
    rolledBack(async (client) => {
      const extra: string[] = [];
      for (const name of ['One', 'Two', 'Three']) {
        extra.push(
          await valueIn<string>(
            client,
            `with place as (insert into location (name) values ($2) returning id)
             insert into team (season_id, location_id, name) select $1, place.id, $2 from place
             returning id::text as value`,
            [SEASON, `Example ${name}`],
          ),
        );
      }
      const event = await add(client, { teams: extra });
      const held = async (): Promise<unknown> =>
        (
          await rowsIn(client, 'select team_id as team, teams from event where id = $1', [event])
        )[0];
      const remove = (team: string | undefined): Promise<unknown> =>
        client.query('delete from team where id = $1', [team]);
      const [one, two, three] = extra;
      await remove(one);
      expect(await held()).toEqual({ team: null, teams: [two, three].sort() });
      await remove(two);
      expect(await held()).toEqual({ team: three, teams: [] });
      await remove(three);
      expect(await held()).toBeUndefined();
    }));
});

describe('who reads it', () => {
  test('one for several teams is read by whoever has opened one of them, and by nobody before', () =>
    rolledBack(async (client) => {
      const both = await add(client, { teams: [NORTH, RIVERSIDE] });
      const north = await add(client, { team: NORTH });
      const all = await add(client);
      const ids = [both, north, all];
      await secret(client);
      for (const person of [LEADER, HELPER, ELSEWHERE]) {
        expect(await ownOf(client, person, ids)).toEqual([all]);
      }
      await opening(client, true);
      expect(await ownOf(client, HELPER, ids)).toEqual([all]);
      await press(client, HELPER);
      expect(await ownOf(client, HELPER, ids)).toEqual([...ids].sort());
      await press(client, ELSEWHERE);
      expect(await ownOf(client, ELSEWHERE, ids)).toEqual([both, all].sort());
      expect(await ownOf(client, TEAMLESS, ids)).toEqual([all]);
    }));

  test('the row of a team stands in the place of the one for all, for that team alone and once it is open', () =>
    rolledBack(async (client) => {
      const all = await add(client);
      const mine = await add(client, { team: NORTH, replaces: all });
      const ids = [all, mine];
      await opening(client, true);
      expect(await ownOf(client, HELPER, ids)).toEqual([all]);
      await press(client, HELPER);
      expect(await ownOf(client, HELPER, ids)).toEqual([mine]);
      await press(client, ELSEWHERE);
      expect(await ownOf(client, ELSEWHERE, ids)).toEqual([all]);
    }));

  test('what is cancelled for everybody is cancelled in the row of a team, too', () =>
    rolledBack(async (client) => {
      const all = await add(client);
      const mine = await add(client, { team: NORTH, replaces: all });
      await out(client);
      await client.query('update event set cancelled = true where id = $1', [all]);
      await become(client, own(HELPER));
      expect(
        await valueIn(
          client,
          `select cancelled as value from own_events(now(), now() + interval '9 days') where id = $1`,
          [mine],
        ),
      ).toBe(true);
    }));
});

describe('the day of a leader’s own team', () => {
  const CHANGE = `update event set title = '{"en":"Example changed"}' where id = $1`;
  const REMOVE = 'delete from event where id = $1';

  test('a leader adds, changes and removes the programme of their own team', () =>
    rolledBack(async (client) => {
      const all = await add(client);
      const north = await add(client, { team: NORTH });
      await out(client);
      await become(client, LEADS);
      const mine = await add(client, { team: NORTH, replaces: all });
      const more = await add(client, { team: NORTH });
      expect(await rowsIn(client, 'select team from programme_choices()')).toEqual([
        { team: NORTH },
      ]);
      expect((await client.query(CHANGE, [north])).rowCount).toBe(1);
      expect((await client.query(CHANGE, [mine])).rowCount).toBe(1);
      expect((await client.query(REMOVE, [more])).rowCount).toBe(1);
    }));

  test('and nothing of another team, of all the teams, or that is no programme', () =>
    rolledBack(async (client) => {
      const all = await add(client);
      const both = await add(client, { teams: [NORTH, RIVERSIDE] });
      const riverside = await add(client, { team: RIVERSIDE });
      const meeting = await add(client, { kind: 'meeting', team: NORTH });
      await out(client);
      await become(client, LEADS);
      expect(await refused(client, { team: RIVERSIDE })).toBe('refused');
      expect(await refused(client, { teams: [NORTH, RIVERSIDE] })).toBe('refused');
      expect(await refused(client, {})).toBe('refused');
      expect(await refused(client, { kind: 'meeting', team: NORTH })).toBe('refused');
      for (const id of [all, both, riverside, meeting]) {
        expect((await client.query(CHANGE, [id])).rowCount, id).toBe(0);
        expect((await client.query(REMOVE, [id])).rowCount, id).toBe(0);
      }
      // What they read is the programme of their own team: theirs, and the one for all.
      const read = await rowsIn<{ id: string }>(
        client,
        'select id::text as id from event where id = any ($1) order by id',
        [[all, both, riverside, meeting]],
      );
      expect(read.map((row) => row.id)).toEqual([all, both].sort());
      expect(
        await refusalOf(client, 'update event set team_id = $2 where id = $1', [
          await add(client, { team: NORTH }),
          RIVERSIDE,
        ]),
      ).toBe('refused');
    }));

  test('before the hour of the teams there is nothing to change, whatever the context says', () =>
    rolledBack(async (client) => {
      const north = await add(client, { team: NORTH });
      await secret(client);
      await become(client, LEADS);
      expect(await valueIn(client, 'select programme_teams() as value')).toEqual([]);
      expect(await rowsIn(client, 'select team from programme_choices()')).toEqual([]);
      expect(await refused(client, { team: NORTH })).toBe('refused');
      expect((await client.query(CHANGE, [north])).rowCount).toBe(0);
      expect(await rowsIn(client, 'select id from event where id = $1', [north])).toEqual([]);
    }));

  test('nor in a season that is over, nor for another purpose', () =>
    rolledBack(async (client) => {
      const north = await add(client, { team: NORTH });
      await out(client);
      await become(client, { ...LEADS, purpose: 'teams.read' });
      expect((await client.query(CHANGE, [north])).rowCount).toBe(0);
      await become(client, LEADS);
      expect((await client.query(CHANGE, [north])).rowCount).toBe(1);
      await leave(client);
      for (const state of ['thanks', 'archived']) {
        await client.query('alter table season disable trigger user');
        await client.query('update season set state = $2, featured = false where id = $1', [
          SEASON,
          state,
        ]);
      }
      await become(client, LEADS);
      expect((await client.query(CHANGE, [north])).rowCount).toBe(0);
    }));
});

describe('who is told', () => {
  const toldOf = async (client: pg.Client, id: string): Promise<string[]> => {
    await leave(client);
    const rows = await rowsIn<{ line: string }>(
      client,
      `select kind || ' ' || person_id::text as line from notification
        where subject_id = $1 and created_at >= now() order by 1`,
      [id],
    );
    return rows.map((row) => row.line);
  };
  const soon = (client: pg.Client, ids: string[]): Promise<unknown> =>
    client.query(
      `update event set starts_at = now() + interval '1 hour', ends_at = now() + interval '2 hours'
        where id = any ($1)`,
      [ids],
    );

  test('nobody is reminded of the programme, and of an event for several teams each of its people is', () =>
    rolledBack(async (client) => {
      const programme = await add(client);
      const both = await add(client, { kind: 'meeting', teams: [NORTH, RIVERSIDE] });
      await soon(client, [programme, both]);
      await opening(client, true);
      await press(client, LEADER);
      await press(client, ELSEWHERE);
      await become(client, { system: 'reminders' }, 'worker_rw');
      await client.query('select event_reminder_notices()');
      expect(await toldOf(client, programme)).toEqual([]);
      expect(await toldOf(client, both)).toEqual(
        [`event_reminder ${LEADER}`, `event_reminder ${ELSEWHERE}`].sort(),
      );
      // Whoever opens their team after it is told then.
      await press(client, HELPER);
      expect(await toldOf(client, both)).toContain(`event_reminder ${HELPER}`);
    }));

  test('the leader tells the people of their own team, and not of another', () =>
    rolledBack(async (client) => {
      const north = await add(client, { team: NORTH });
      const riverside = await add(client, { team: RIVERSIDE });
      await out(client);
      await become(client, LEADS);
      expect(await valueIn(client, 'select event_change_tell($1) as value', [north])).toBe(true);
      expect(await refusalOf(client, 'select event_change_tell($1)', [riverside])).toBe('refused');
      expect(await toldOf(client, north)).toEqual([`event_changed ${HELPER}`]);
      expect(await toldOf(client, riverside)).toEqual([]);
    }));

  test('the office tells the people of several teams once they are out', () =>
    rolledBack(async (client) => {
      const both = await add(client, { teams: [NORTH, RIVERSIDE] });
      await secret(client);
      await become(client, OFFICE);
      expect(await valueIn(client, 'select event_change_tell($1) as value', [both])).toBe(false);
      await out(client);
      await become(client, OFFICE);
      expect(await valueIn(client, 'select event_change_tell($1) as value', [both])).toBe(true);
      expect(await toldOf(client, both)).toEqual(
        [LEADER, HELPER, ELSEWHERE].map((person) => `event_changed ${person}`).sort(),
      );
    }));

  test('no calendar link holds the programme', () =>
    rolledBack(async (client) => {
      const programme = await add(client);
      const meeting = await add(client, { kind: 'meeting', visibility: 'season' });
      await client.query(
        `insert into calendar_feed_token (person_id, token_hash) values ($1, sha256('example'::bytea))`,
        [HELPER],
      );
      await become(client, { system: 'calendar-feed' });
      const rows = await rowsIn<{ id: string }>(
        client,
        `select id::text as id from calendar_feed_events(sha256('example'::bytea)) where id = any ($1)`,
        [[programme, meeting]],
      );
      expect(rows).toEqual([{ id: meeting }]);
    }));
});
