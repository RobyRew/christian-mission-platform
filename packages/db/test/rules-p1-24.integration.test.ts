/**
 * The two locks of a team (docs/slices/P1-24.md, sections 2, 4 and 5), each rule as a test of 0089_team_opening.sql.
 * The seed gives the featured season, whose teams its people opened: each test first writes the opening it needs as
 * the superuser, outside every context, then becomes a service role with a context written by hand as `withContext`
 * writes it, and is rolled back. `now()` stands still inside a transaction, so an hour is just ahead or just past to
 * the microsecond. The last tests commit, in a database of their own. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { migrate, readMigrations } from '../src/migrate.ts';
import { seed } from '../src/seed/seed.ts';
import {
  type FreshDatabase,
  freshDatabase,
  type MigratedDatabase,
  migratedDatabase,
  MIGRATIONS_DIRECTORY,
} from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const HILL = '5eed0203-0021-4000-8000-000000000003';
/** The seed's people by their number, all accepted: 1 leads North, 2 assists there, 6 leads Riverside; 9 to 12 have no team. */
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const LEADER = someone(1);
const ASSISTANT = someone(2);
const HELPER = someone(4);
const ELSEWHERE = someone(7);
const TEAMLESS = someone(9);

let database: MigratedDatabase;
/** The staff member who arranges the teams, in no season of the seed. */
let office: string;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
}

const own = (person: string): Hand => ({ person });
const manage = (person = office): Hand => ({ person, purpose: 'teams.manage', seasons: [SEASON] });
const job: Hand = { system: 'team-opening' };

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

async function valueIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T> {
  const [row] = await rowsIn<{ value: T }>(client, text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** Becomes `role` in the context `hand`, in the transaction the client is in. */
async function become(client: pg.Client, hand: Hand, role = 'app_rw'): Promise<void> {
  await client.query('reset role');
  await client.query(`set local role ${role}`);
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', $2, true),
            set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', $6, true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [
      hand.person ?? '',
      hand.system ?? '',
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
    ],
  );
}

/** Leaves every context and every role: the superuser of the test. */
async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

/** One transaction as the superuser, rolled back; `work` becomes who it needs with `become`. */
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

/** The refusal `work` ends in, or null; the transaction goes on after it. */
async function refusalOf(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<{ code?: string | undefined; constraint?: string | undefined } | null> {
  await client.query('savepoint refused');
  try {
    await client.query(text, values);
    await client.query('release savepoint refused');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint refused');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** What the season's opening is, each value as SQL; the marks of its people are cleared, as nobody has opened any. */
async function opening(client: pg.Client, set: Readonly<Record<string, string>>): Promise<void> {
  await leave(client);
  await client.query(
    `update team_member set opened_at = null, opened_how = null, notified_at = null where season_id = $1`,
    [SEASON],
  );
  await client.query('update team set opened_at = null, opened_by = null where season_id = $1', [
    SEASON,
  ]);
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  // The roles of the seed were given under an opening that is not there any more.
  await client.query(
    `select team_roles_sync(person_id, season_id) from team_member where season_id = $1`,
    [SEASON],
  );
  const names = Object.keys(set);
  if (names.length === 0) return;
  await client.query(
    `insert into team_opening (season_id, ${names.join(', ')}) values ($1, ${Object.values(set).join(', ')})`,
    [SEASON],
  );
}

/** Opens teams by hand, `seconds` ago by the clock, as an evening on the big screen does. */
async function byHand(client: pg.Client, seconds: number, ...teams: string[]): Promise<void> {
  await opening(client, { way: `'room'`, version: '1' });
  await client.query(
    `update team set opened_at = clock_timestamp() - make_interval(secs => $1) where id = any ($2)`,
    [seconds, teams],
  );
}

const CAME = { way: `'now'`, opens_at: `now() - interval '1 hour'`, version: '1' };

interface Door {
  state: string;
  opens_at: Date | null;
}

async function doorOf(client: pg.Client, person: string): Promise<Door | undefined> {
  await become(client, own(person));
  const [row] = await rowsIn<Door>(
    client,
    'select state, opens_at from own_team_doors() where season = $1',
    [SEASON],
  );
  return row;
}

async function press(client: pg.Client, person: string, season = SEASON): Promise<boolean> {
  await become(client, own(person));
  return valueIn<boolean>(client, 'select team_open_mine($1) as value', [season]);
}

interface Marks {
  team: string;
  opened: boolean;
  how: string | null;
  told: boolean;
  knew: boolean;
}

async function marksOf(client: pg.Client, person: string): Promise<Marks | undefined> {
  await leave(client);
  const [row] = await rowsIn<Marks>(
    client,
    `select team_id::text as team, opened_at is not null as opened, opened_how as how,
            notified_at is not null as told, knew_at is not null as knew
       from team_member where season_id = $1 and person_id = $2`,
    [SEASON, person],
  );
  return row;
}

/** The standing team roles of a person, as `role active`. */
async function rolesOf(client: pg.Client, person: string): Promise<string[]> {
  await leave(client);
  return (
    await rowsIn<{ role: string }>(
      client,
      `select role from role_assignment
        where person_id = $1 and scope_type = 'team' and revoked_at is null order by role`,
      [person],
    )
  ).map((row) => row.role);
}

/** The day the season starts, moved from today by `days`, in the zone of the season. */
async function startsIn(client: pg.Client, days: number): Promise<void> {
  await leave(client);
  await client.query('alter table season disable trigger season_guard');
  await client.query(
    `update season
        set registration_opens_on = date '2020-01-01', registration_closes_on = date '2020-01-02', training_day = null,
            answers_on = null, contribution_due_on = null, travel_due_on = null, evaluation_day = null,
            starts_on = (now() at time zone time_zone)::date + $2::integer,
            ends_on = (now() at time zone time_zone)::date + $2::integer + 7
      where id = $1`,
    [SEASON, days],
  );
  await client.query('alter table season enable always trigger season_guard');
}

/** Writes a placing as a session of `seconds` ago would have left it: the triggers of the table stand aside for it. */
async function aged(client: pg.Client, person: string, seconds: number): Promise<void> {
  await leave(client);
  const triggers = ['guard', 'marks', 'roles', 'task_leave'];
  for (const each of triggers) {
    await client.query(`alter table team_member disable trigger team_member_${each}`);
  }
  await client.query(
    `update team_member set updated_at = now() - make_interval(secs => $2) where person_id = $1`,
    [person, seconds],
  );
  await client.query(
    `update team_move set moved_at = now() - make_interval(secs => $2)
      where member_id = (select id from team_member where person_id = $1)`,
    [person, seconds],
  );
  for (const each of triggers) {
    await client.query(`alter table team_member enable always trigger team_member_${each}`);
  }
}

async function suspend(client: pg.Client, person: string): Promise<void> {
  await leave(client);
  await client.query(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
    person,
    office,
  ]);
}

interface Told {
  given_name: string;
  email: string | null;
  placed: boolean;
  team_name: string | null;
  function: string | null;
}

async function tell(client: pg.Client): Promise<Told[]> {
  await become(client, job, 'worker_rw');
  return rowsIn<Told>(
    client,
    'select given_name, email, placed, team_name, function from team_openings_tell()',
  );
}

const namesOf = (told: readonly Told[]): string[] => told.map((row) => row.given_name).sort();

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  office = await withClient(database.urls.admin, (client) =>
    valueIn<string>(
      client,
      `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
       returning id::text as value`,
    ),
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the word a person is given (own_team_doors)', () => {
  test('nothing planned: closed, whether they are in a team or not', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      for (const person of [HELPER, ELSEWHERE, LEADER, TEAMLESS]) {
        expect(await doorOf(client, person)).toEqual({ state: 'closed', opens_at: null });
      }
    }));

  test('an hour ahead is said to everybody alike, and only with the countdown', () =>
    rolledBack(async (client) => {
      const hour = { way: `'hour'`, opens_at: `now() + interval '2 days'` };
      await opening(client, { ...hour, countdown: 'true' });
      const [first, ...others] = [
        await doorOf(client, HELPER),
        await doorOf(client, LEADER),
        await doorOf(client, TEAMLESS),
      ];
      expect(first?.state).toBe('closed');
      expect(first?.opens_at).toBeInstanceOf(Date);
      expect(others).toEqual([first, first]);
      await opening(client, hour);
      expect(await doorOf(client, HELPER)).toEqual({ state: 'closed', opens_at: null });
      expect(await doorOf(client, TEAMLESS)).toEqual({ state: 'closed', opens_at: null });
    }));

  test('the hour counts by the clock of the database, to the microsecond, and no job has to run for it', () =>
    rolledBack(async (client) => {
      await opening(client, { way: `'hour'`, opens_at: `now() + interval '1 microsecond'` });
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
      expect(await press(client, HELPER)).toBe(false);
      await opening(client, { way: `'hour'`, opens_at: 'now()' });
      expect((await doorOf(client, HELPER))?.state).toBe('ready');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('none');
      expect(await press(client, HELPER)).toBe(true);
      expect((await doorOf(client, HELPER))?.state).toBe('open');
    }));

  test('it is given in a context of their own alone, and to nobody suspended', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await become(client, { person: HELPER, purpose: 'portal.read', seasons: [SEASON] });
      expect(await rowsIn(client, 'select from own_team_doors()')).toEqual([]);
      await suspend(client, HELPER);
      expect(await doorOf(client, HELPER)).toBeUndefined();
      expect(await press(client, HELPER)).toBe(false);
      expect((await marksOf(client, HELPER))?.opened).toBe(false);
    }));
});

describe('the press (team_open_mine)', () => {
  test('too early, without a team and for another season: the same answer, and nothing written', () =>
    rolledBack(async (client) => {
      await opening(client, { way: `'hour'`, opens_at: `now() + interval '1 hour'` });
      const other = await valueIn<string>(
        client,
        `select id::text as value from season where id <> $1 order by id limit 1`,
        [SEASON],
      );
      const audit = `select count(*)::integer as value from audit_event where action = 'team_member.open'`;
      const before = await valueIn<number>(client, audit);
      const answers = [
        await press(client, HELPER),
        await press(client, TEAMLESS),
        await press(client, HELPER, other),
        await press(client, HELPER, '5eed0002-0000-4000-8000-0000000000ff'),
      ];
      await opening(client, CAME);
      answers.push(await press(client, TEAMLESS));
      expect(answers).toEqual([false, false, false, false, false]);
      expect((await marksOf(client, HELPER))?.opened).toBe(false);
      expect(await valueIn<number>(client, audit)).toBe(before);
    }));

  test('in a season put away before its first day it says no like every other, and writes nothing', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await startsIn(client, 30);
      await client.query('alter table season disable trigger user');
      await client.query(`update season set state = 'archived', featured = false where id = $1`, [
        SEASON,
      ]);
      await client.query('alter table season enable trigger user');
      expect(await doorOf(client, HELPER)).toBeUndefined();
      expect(await press(client, HELPER)).toBe(false);
      expect((await marksOf(client, HELPER))?.opened).toBe(false);
    }));

  test('it is made in a context of one’s own: one made for a permission opens nothing', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await become(client, { person: HELPER, purpose: 'teams.manage', seasons: [SEASON] });
      expect(await valueIn(client, 'select team_open_mine($1) as value', [SEASON])).toBe(false);
      await become(client, { system: 'team-opening' });
      expect(await valueIn(client, 'select team_open_mine($1) as value', [SEASON])).toBe(false);
      expect((await marksOf(client, HELPER))?.opened).toBe(false);
    }));

  test('it opens the team of the person who presses and no other, and a second press changes nothing', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      expect(await press(client, HELPER)).toBe(true);
      await leave(client);
      // A moment of its own, to see that the second press does not write another.
      await client.query(
        `update team_member set opened_at = now() - interval '5 minutes' where person_id = $1`,
        [HELPER],
      );
      expect(await press(client, HELPER)).toBe(true);
      await leave(client);
      expect(
        await valueIn<boolean>(
          client,
          `select opened_at = now() - interval '5 minutes' as value from team_member where person_id = $1`,
          [HELPER],
        ),
      ).toBe(true);
      expect((await marksOf(client, LEADER))?.opened).toBe(false);
      expect((await doorOf(client, ELSEWHERE))?.state).toBe('ready');
    }));

  test('a role of the team comes with the press, and not with the hour', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      expect(await rolesOf(client, LEADER)).toEqual([]);
      expect(await press(client, LEADER)).toBe(true);
      expect(await rolesOf(client, LEADER)).toEqual(['team_leader']);
      expect(await rolesOf(client, ASSISTANT)).toEqual([]);
    }));

  test('nothing of the team is read before it, and all of it after', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      const seen = async (): Promise<number[]> => {
        await become(client, own(HELPER));
        return [
          (await rowsIn(client, 'select from own_teams()')).length,
          (await rowsIn(client, 'select from team_roster($1)', [NORTH])).length,
          (await rowsIn(client, 'select from team_member')).length,
          (await rowsIn(client, 'select from task where team_id = $1', [NORTH])).length,
        ];
      };
      expect(await seen()).toEqual([0, 0, 0, 0]);
      await press(client, HELPER);
      const [teams, roster, raw, tasks] = await seen();
      expect([teams, roster, raw]).toEqual([1, 5, 0]);
      expect(tasks).toBeGreaterThan(0);
      expect(await rowsIn(client, 'select from team_roster($1)', [RIVERSIDE])).toEqual([]);
    }));
});

describe('the morning after the first day takes the place of the press, never of the office', () => {
  test('it comes at six by the season’s clock, for everybody the office opened to, and the job gives the roles', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      // In summer, in winter and west of Greenwich: six by the clock of the place.
      expect(
        await rowsIn(
          client,
          `select team_morning(day, zone) = morning::timestamptz as six
             from (values (date '2027-07-05', 'Europe/Bucharest', '2027-07-06 06:00+03'),
                          (date '2027-01-05', 'Europe/Bucharest', '2027-01-06 06:00+02'),
                          (date '2027-07-05', 'America/Lima', '2027-07-06 06:00-05')) v (day, zone, morning)`,
        ),
      ).toEqual([{ six: true }, { six: true }, { six: true }]);
      await startsIn(client, 0);
      expect((await doorOf(client, HELPER))?.state).toBe('ready');
      await startsIn(client, -2);
      expect((await doorOf(client, HELPER))?.state).toBe('open');
      expect(await rolesOf(client, LEADER)).toEqual([]);
      const told = await tell(client);
      expect(await marksOf(client, HELPER)).toMatchObject({ opened: true, how: 'day', told: true });
      expect(await rolesOf(client, LEADER)).toEqual(['team_leader']);
      // Nobody had pressed, so all of them are written to.
      expect(told).toHaveLength(8);
    }));

  test('without it the team stays closed, on that morning and after', () =>
    rolledBack(async (client) => {
      for (const set of [
        {},
        { way: `'room'` },
        { way: `'hour'`, opens_at: `now() + interval '1 hour'` },
      ]) {
        await opening(client, set);
        await startsIn(client, -2);
        expect((await doorOf(client, HELPER))?.state).toBe('closed');
        expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
        expect(await tell(client)).toEqual([]);
        expect((await marksOf(client, HELPER))?.opened).toBe(false);
      }
    }));
});

describe('leaders before the others (section 2.1)', () => {
  const early = {
    way: `'hour'`,
    opens_at: `now() + interval '2 days'`,
    leaders: `'before'`,
    leaders_at: `now() - interval '1 hour'`,
  };

  test('at their hour a leader and an assistant are ready, and nobody else', () =>
    rolledBack(async (client) => {
      await opening(client, early);
      expect((await doorOf(client, LEADER))?.state).toBe('ready');
      expect((await doorOf(client, ASSISTANT))?.state).toBe('ready');
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
      expect(await press(client, HELPER)).toBe(false);
      expect(await press(client, LEADER)).toBe(true);
    }));

  test('they read the place, the numbers and who leads with them, and nothing that names their people', () =>
    rolledBack(async (client) => {
      await opening(client, early);
      const seen = async (): Promise<unknown[]> => {
        await become(client, own(LEADER));
        return [
          await valueIn(client, 'select location_name as value from own_teams()'),
          (
            await rowsIn<{ function: string }>(client, 'select function from team_roster($1)', [
              NORTH,
            ])
          )
            .map((row) => row.function)
            .join(' '),
          (await rowsIn(client, 'select from task where team_id = $1', [NORTH])).length > 0,
          (
            await rowsIn(
              client,
              `select from own_events(now() - interval '3 years', now() + interval '3 years') where visibility = 'team'`,
            )
          ).length > 0,
          await valueIn(client, 'select team_led_by_ctx($1) as value', [NORTH]),
        ];
      };
      const numbers = (team: string): Promise<{ people: number; shirts: unknown }[]> =>
        rowsIn(client, 'select * from own_team_numbers($1)', [team]);
      await become(client, own(LEADER));
      expect(await numbers(NORTH)).toEqual([]);
      await press(client, LEADER);
      expect(await seen()).toEqual([
        'Example Village North',
        'leader assistant_leader',
        false,
        false,
        false,
      ]);
      const [counted] = await numbers(NORTH);
      expect(counted?.people).toBe(5);
      expect(JSON.stringify(counted)).not.toContain('Vera');
      expect(await numbers(RIVERSIDE)).toEqual([]);
      expect(await rolesOf(client, LEADER)).toEqual([]);
      // Once the team is out for everybody, all of it, and the job gives the role that no press will bring.
      await client.query(`update team_opening set opens_at = now()`);
      expect(await seen()).toEqual([
        'Example Village North',
        'leader assistant_leader teacher helper helper',
        true,
        true,
        true,
      ]);
      expect(await rolesOf(client, LEADER)).toEqual([]);
      await tell(client);
      expect(await rolesOf(client, LEADER)).toEqual(['team_leader']);
      // A member who does not lead is given no numbers.
      await press(client, HELPER);
      expect(await numbers(NORTH)).toEqual([]);
    }));

  test('the page is told that the team is a secret for the others, and a context of the team reads no other place', () =>
    rolledBack(async (client) => {
      await opening(client, early);
      await press(client, ASSISTANT);
      expect(await rowsIn(client, 'select is_out from own_teams()')).toEqual([{ is_out: false }]);
      await become(client, { person: ASSISTANT, purpose: 'teams.read', teams: [NORTH] });
      expect(await rowsIn(client, 'select name from location')).toEqual([
        { name: 'Example Village North' },
      ]);
      expect(await rowsIn(client, 'select from team_opening')).toEqual([]);
      expect(await rowsIn(client, 'select from team_opening_read($1)', [SEASON])).toEqual([]);
      expect(await rowsIn(client, 'select from team_openings($1)', [SEASON])).toEqual([]);
    }));

  test('whoever stops leading before the others know has a secret again', () =>
    rolledBack(async (client) => {
      await opening(client, early);
      await press(client, ASSISTANT);
      await become(client, manage());
      await client.query(`update team_member set function = 'helper' where person_id = $1`, [
        ASSISTANT,
      ]);
      expect(await marksOf(client, ASSISTANT)).toMatchObject({ opened: false, knew: true });
      expect((await doorOf(client, ASSISTANT))?.state).toBe('closed');
    }));

  test('a task given by an early leader is told to nobody whose team is closed', () =>
    rolledBack(async (client) => {
      await opening(client, early);
      await press(client, LEADER);
      await leave(client);
      const task = await valueIn<string>(
        client,
        `select id::text as value from task where team_id = $1 order by id limit 1`,
        [NORTH],
      );
      await client.query('delete from task_assignee where task_id = $1', [task]);
      const notices = async (): Promise<number> => {
        await leave(client);
        return valueIn<number>(
          client,
          `select count(*)::integer as value from notification
            where person_id = $1 and kind = 'task_assigned' and subject_id = $2 and created_at = now()`,
          [HELPER, task],
        );
      };
      const give = async (): Promise<void> => {
        await become(client, own(LEADER));
        await client.query('reset role');
        await client.query(
          `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`,
          [task, NORTH, HELPER],
        );
      };
      await give();
      expect(await notices()).toBe(0);
      await client.query('delete from task_assignee where task_id = $1', [task]);
      await client.query(
        `update team_opening set opens_at = now(), leaders_at = now() - interval '1 hour'`,
      );
      await press(client, HELPER);
      await give();
      expect(await notices()).toBe(1);
    }));
});

describe('leaders who know already, and what the office does afterwards', () => {
  const set = 'select team_opening_set($1, $2, $3, false, null, $4) as value';
  const close = 'select team_opening_close($1)::text[] as value';
  const known = { code: '23514', constraint: 'team_opening_known' };
  const closable = 'select closable as value from team_opening_read($1)';

  /** The others learn it in five days; the leader of North has opened theirs since yesterday, and was told then. */
  async function yesterday(client: pg.Client): Promise<void> {
    await opening(client, {
      way: `'hour'`,
      opens_at: `now() + interval '5 days'`,
      leaders: `'before'`,
      leaders_at: `now() - interval '1 day'`,
      version: '1',
    });
    await client.query(
      `update team_member set opened_at = now() - interval '23 hours', opened_how = 'pressed',
              notified_at = now() - interval '23 hours'
        where person_id = $1`,
      [LEADER],
    );
  }

  test('"now" is taken back within its thirty seconds, and the leader keeps what they know', () =>
    rolledBack(async (client) => {
      await yesterday(client);
      await become(client, manage());
      await client.query(set, [SEASON, 'now', null, 1]);
      expect(await valueIn(client, closable, [SEASON])).toBe(true);
      expect(await valueIn(client, close, [SEASON])).toEqual([]);
      expect(await marksOf(client, LEADER)).toMatchObject({ opened: true, told: true });
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      // The assistant had not pressed yet, and still may.
      expect((await doorOf(client, ASSISTANT))?.state).toBe('ready');
      await become(client, manage());
      await client.query(set, [SEASON, 'now', null, 3]);
      expect(await valueIn(client, closable, [SEASON])).toBe(true);
    }));

  test('the hour of the others is moved without naming theirs again, and theirs does not go back', () =>
    rolledBack(async (client) => {
      await yesterday(client);
      await become(client, manage());
      const hour = await valueIn<Date>(client, `select now() + interval '3 days' as value`);
      expect(await valueIn(client, set, [SEASON, 'hour', hour, 1])).toBe(2);
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      await become(client, manage());
      expect(await valueIn(client, set, [SEASON, 'room', null, 2])).toBe(3);
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      await become(client, manage());
      expect(
        await refusalOf(
          client,
          `select team_opening_set($1, 'hour', $2, false, now() + interval '1 day', 3)`,
          [SEASON, hour],
        ),
      ).toEqual(known);
      expect(
        await refusalOf(client, `select team_opening_choose($1, 'secret', 'with_all', 3)`, [
          SEASON,
        ]),
      ).toEqual(known);
    }));

  test('an hour of the leaders that nobody used goes with the plan', () =>
    rolledBack(async (client) => {
      await yesterday(client);
      await client.query(
        `update team_member set opened_at = null, opened_how = null where person_id = $1`,
        [LEADER],
      );
      await become(client, manage());
      expect(await valueIn(client, close, [SEASON])).toEqual([]);
      expect((await doorOf(client, LEADER))?.state).toBe('closed');
      expect(await marksOf(client, LEADER)).toMatchObject({ told: false });
    }));

  test('their team opened by hand and closed again in its seconds does not close it to them', () =>
    rolledBack(async (client) => {
      await yesterday(client);
      await become(client, manage());
      await client.query('select team_open($1)', [NORTH]);
      await press(client, HELPER);
      await become(client, manage());
      const quicker = await valueIn<string[]>(client, close, [SEASON]);
      expect(
        await rowsIn(
          client,
          'select given_name from team_openings($1) where member = any ($2::uuid[])',
          [SEASON, quicker],
        ),
      ).toEqual([{ given_name: 'Vera' }]);
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
    }));

  test('another choice of the season keeps their press, and nobody is told twice', () =>
    rolledBack(async (client) => {
      for (const [participants, leaders] of [
        ['secret', 'placed'],
        ['placed', 'with_all'],
      ]) {
        await yesterday(client);
        await become(client, manage());
        await client.query('select team_opening_choose($1, $2, $3, 1)', [
          SEASON,
          participants,
          leaders,
        ]);
        expect(await marksOf(client, LEADER)).toMatchObject({
          opened: true,
          told: true,
          knew: false,
        });
        await aged(client, LEADER, 60);
        await client.query(`update team_opening set chosen_at = now() - interval '1 minute'`);
        expect(namesOf(await tell(client))).not.toContain('Nadia');
      }
    }));

  test('leaders who know by being placed do not hold the others’ opening open', () =>
    rolledBack(async (client) => {
      await opening(client, {
        leaders: `'placed'`,
        chosen_at: `now() - interval '1 day'`,
        version: '1',
      });
      await aged(client, LEADER, 60);
      expect(namesOf(await tell(client))).toContain('Nadia');
      await become(client, manage());
      await client.query(set, [SEASON, 'now', null, 1]);
      expect(await valueIn(client, closable, [SEASON])).toBe(true);
      expect(await valueIn(client, close, [SEASON])).toEqual([]);
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      await become(client, manage());
      await client.query('select team_open($1)', [NORTH]);
      // They were told before the team was opened by hand: its seconds are not theirs.
      expect(
        await refusalOf(client, `select team_opening_choose($1, 'secret', 'with_all', 4)`, [
          SEASON,
        ]),
      ).toEqual(known);
    }));
});

describe('a season without a secret, and leaders who know as soon as they are placed', () => {
  test('the team is open without a press, to participants or to leaders alone, and the role with it', () =>
    rolledBack(async (client) => {
      await opening(client, { leaders: `'placed'` });
      expect((await doorOf(client, LEADER))?.state).toBe('open');
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
      await opening(client, { participants: `'placed'` });
      expect((await doorOf(client, HELPER))?.state).toBe('open');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('none');
      await become(client, manage());
      await client.query(
        `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, 'assistant_leader')`,
        [HILL, SEASON, TEAMLESS],
      );
      expect(await rolesOf(client, TEAMLESS)).toEqual(['assistant_leader']);
    }));

  test('it is made a secret again while nobody has been told, and not after', () =>
    rolledBack(async (client) => {
      const choose = `select team_opening_choose($1, $2, $3, $4) as value`;
      await opening(client, { participants: `'placed'`, chosen_at: `now() - interval '1 hour'` });
      await become(client, { person: office, purpose: 'seasons.manage', seasons: [SEASON] });
      await client.query('savepoint choice');
      expect(await valueIn(client, choose, [SEASON, 'secret', 'with_all', 0])).toBe(1);
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      await client.query('rollback to savepoint choice');
      await leave(client);
      await client.query(`update team_member set notified_at = now() where person_id = $1`, [
        HELPER,
      ]);
      await become(client, manage());
      expect(await refusalOf(client, choose, [SEASON, 'secret', 'with_all', 0])).toEqual({
        code: '23514',
        constraint: 'team_opening_known',
      });
    }));

  test('a season that is new, or copied, starts with the first of each choice', () =>
    rolledBack(async (client) => {
      const fresh = await valueIn<string>(
        client,
        `insert into season (slug, name, kind, time_zone)
         values ('example-new', '{"en":"Example new"}', 'mission', 'Europe/Bucharest')
         returning id::text as value`,
      );
      await become(client, { ...manage(), seasons: [fresh] });
      expect(
        await rowsIn(
          client,
          'select participants, leaders, way, version from team_opening_read($1)',
          [fresh],
        ),
      ).toEqual([{ participants: 'secret', leaders: 'with_all', way: null, version: 0 }]);
    }));
});

describe('the office opens (team_opening_set, team_open, team_opening_end)', () => {
  const set = 'select team_opening_set($1, $2, $3, $4, $5, $6) as value';

  test('an hour is ahead, a version is the one the page was drawn from, and leaders are not after the others', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      await become(client, manage());
      const hour = await valueIn<Date>(client, `select now() + interval '1 day' as value`);
      const later = new Date(hour.getTime() + 60_000);
      const past = new Date(hour.getTime() - 2 * 86_400_000);
      expect(await refusalOf(client, set, [SEASON, 'hour', past, true, null, 0])).toMatchObject({
        constraint: 'team_opening_hour',
      });
      expect(await refusalOf(client, set, [SEASON, 'hour', hour, true, later, 0])).toMatchObject({
        constraint: 'team_opening_leaders_hour',
      });
      expect(await valueIn(client, set, [SEASON, 'hour', hour, true, null, 0])).toBe(1);
      expect(await refusalOf(client, set, [SEASON, 'now', null, false, null, 0])).toMatchObject({
        constraint: 'team_opening_stale',
      });
      // The hour is moved and taken back freely: nobody has opened anything.
      expect(await valueIn(client, set, [SEASON, 'hour', later, false, hour, 1])).toBe(2);
      expect(
        await rowsIn(client, 'select leaders, countdown from team_opening where season_id = $1', [
          SEASON,
        ]),
      ).toEqual([{ leaders: 'before', countdown: false }]);
      expect(await valueIn(client, set, [SEASON, 'now', null, false, null, 2])).toBe(3);
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
    }));

  test('only for whoever manages the teams of that season, and never in an archived one', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      const archived = await valueIn<string>(
        client,
        `select id::text as value from season where state = 'archived' limit 1`,
      );
      const refused = { code: '42501', constraint: undefined };
      for (const hand of [
        own(HELPER),
        { person: LEADER, purpose: 'teams.read', teams: [NORTH] },
        { person: office, purpose: 'teams.read', seasons: [SEASON] },
        { ...manage(), seasons: [archived] },
      ]) {
        await become(client, hand);
        expect(await refusalOf(client, set, [SEASON, 'now', null, false, null, 0])).toEqual(
          refused,
        );
        expect(await refusalOf(client, 'select team_open($1)', [NORTH])).toEqual(refused);
        expect(await refusalOf(client, 'select team_opening_close($1)', [SEASON])).toEqual(refused);
        expect(await refusalOf(client, 'select team_opening_end($1)', [SEASON])).toEqual(refused);
      }
      await become(client, { ...manage(), seasons: [archived] });
      expect(await refusalOf(client, set, [archived, 'now', null, false, null, 0])).toEqual({
        code: '23514',
        constraint: 'team_archived',
      });
    }));

  test('team by team: a team opened is ready for its people alone, and who has no team hears it last', () =>
    rolledBack(async (client) => {
      await opening(client, { way: `'room'`, version: '1' });
      await become(client, manage());
      const next = 'select team_open_next($1, $2)::text as value';
      const first = await valueIn<string>(client, next, [SEASON, 0]);
      expect([NORTH, RIVERSIDE]).toContain(first);
      // The same press sent twice opens one team.
      expect(await refusalOf(client, next, [SEASON, 0])).toMatchObject({
        constraint: 'team_opening_stale',
      });
      const [mine, theirs] = first === NORTH ? [HELPER, ELSEWHERE] : [ELSEWHERE, HELPER];
      expect((await doorOf(client, mine))?.state).toBe('ready');
      expect((await doorOf(client, theirs))?.state).toBe('closed');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
      await become(client, manage());
      expect(await valueIn(client, next, [SEASON, 1])).toBe(first === NORTH ? RIVERSIDE : NORTH);
      // Example Hill has nobody in it, so the evening has no more teams.
      expect(await valueIn(client, next, [SEASON, 2])).toBeNull();
      expect((await doorOf(client, theirs))?.state).toBe('ready');
      expect((await doorOf(client, TEAMLESS))?.state).toBe('closed');
      await become(client, manage());
      expect(await valueIn(client, 'select team_opening_end($1) as value', [SEASON])).toBe(true);
      expect(await valueIn(client, 'select team_opening_end($1) as value', [SEASON])).toBe(false);
      expect((await doorOf(client, TEAMLESS))?.state).toBe('none');
    }));
});

describe('taking an opening back (team_opening_close)', () => {
  const close = 'select team_opening_close($1)::text[] as value';
  const known = { code: '23514', constraint: 'team_opening_known' };

  test('now is in thirty seconds, and taken back before them it leaves no trace', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      await become(client, manage());
      await client.query(`select team_opening_set($1, 'now', null, false, null, 0)`, [SEASON]);
      const read = `select opens_at = now() + interval '30 seconds' as hour, undo_until = opens_at as undo, closable
                      from team_opening_read($1)`;
      expect(await rowsIn(client, read, [SEASON])).toEqual([
        { hour: true, undo: true, closable: true },
      ]);
      // Said again, or as an hour that comes sooner, it keeps the moment.
      await leave(client);
      await client.query(`update team_opening set opens_at = now() + interval '9 seconds'`);
      await become(client, manage());
      await client.query(`select team_opening_set($1, 'now', null, false, null, 1)`, [SEASON]);
      expect(
        await valueIn(
          client,
          `select opens_at = now() + interval '9 seconds' as value from team_opening_read($1)`,
          [SEASON],
        ),
      ).toBe(true);
      // Nobody's page has the button yet.
      expect(await doorOf(client, HELPER)).toEqual({ state: 'closed', opens_at: null });
      expect(await press(client, HELPER)).toBe(false);
      await become(client, manage());
      expect(await valueIn(client, close, [SEASON])).toEqual([]);
      expect(await marksOf(client, HELPER)).toMatchObject({
        opened: false,
        told: false,
        knew: false,
      });
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
    }));

  test('a team opened by hand is closed within thirty seconds also for whoever was quicker, and gives them', () =>
    rolledBack(async (client) => {
      await byHand(client, 20, NORTH);
      await press(client, LEADER);
      await press(client, HELPER);
      await become(client, manage());
      const quicker = await valueIn<string[]>(client, close, [SEASON]);
      expect(
        await rowsIn(
          client,
          `select given_name, state, knew_at is not null as knew from team_openings($1) where member = any($2)
            order by given_name`,
          [SEASON, quicker],
        ),
      ).toEqual([
        { given_name: 'Nadia', state: 'closed', knew: true },
        { given_name: 'Vera', state: 'closed', knew: true },
      ]);
      // Neither the role nor what it read outlives the closing.
      expect(await rolesOf(client, LEADER)).toEqual([]);
      await become(client, own(LEADER));
      expect(await rowsIn(client, 'select from own_teams()')).toEqual([]);
      expect(await rowsIn(client, 'select from team')).toEqual([]);
      expect(await rowsIn(client, `select from role_assignment where team_id is not null`)).toEqual(
        [],
      );
    }));

  test('with the thirty seconds over it is known as soon as one of them has opened it', () =>
    rolledBack(async (client) => {
      await byHand(client, 31, NORTH);
      await press(client, HELPER);
      await become(client, manage());
      expect(await refusalOf(client, close, [SEASON])).toEqual(known);
      expect(await refusalOf(client, 'select team_opening_close($1, $2)', [SEASON, NORTH])).toEqual(
        known,
      );
    }));

  test('an hour is taken back while nobody has opened theirs, and the word that it was ready goes', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await tell(client);
      const ready = async (): Promise<number> => {
        await leave(client);
        return valueIn<number>(
          client,
          `select count(*)::integer as value from notification
            where person_id = $1 and kind = 'team_ready' and created_at = now()`,
          [HELPER],
        );
      };
      expect(await ready()).toBe(1);
      await client.query('savepoint told');
      await become(client, manage());
      expect(await valueIn(client, close, [SEASON])).toEqual([]);
      expect(await marksOf(client, HELPER)).toMatchObject({ told: false, knew: false });
      expect(await ready()).toBe(0);
      await client.query('rollback to savepoint told');
      await press(client, HELPER);
      await become(client, manage());
      expect(await refusalOf(client, close, [SEASON])).toEqual(known);
      // Nor is the hour moved away from under them.
      expect(
        await refusalOf(
          client,
          `select team_opening_set($1, 'hour', now() + interval '1 day', false, null, 1)`,
          [SEASON],
        ),
      ).toMatchObject({ constraint: 'team_opening_known' });
    }));

  test('a press of an opening that was taken back counts for nothing in the next one', () =>
    rolledBack(async (client) => {
      await byHand(client, 5, NORTH);
      await press(client, HELPER);
      await become(client, manage());
      await client.query('select team_opening_close($1)', [SEASON]);
      await leave(client);
      // The mark written back by hand, as an old row would carry it.
      await client.query(
        `update team_member set opened_at = now() - interval '1 minute', opened_how = 'pressed' where person_id = $1`,
        [HELPER],
      );
      await client.query(
        `update team_opening set way = 'now', opens_at = now() where season_id = $1`,
        [SEASON],
      );
      expect((await doorOf(client, HELPER))?.state).toBe('ready');
    }));

  test('one team is closed without the others', () =>
    rolledBack(async (client) => {
      await opening(client, { way: `'room'`, version: '1' });
      await become(client, manage());
      await client.query('select team_open($1), team_open($2)', [NORTH, RIVERSIDE]);
      await client.query('select team_opening_close($1, $2)', [SEASON, NORTH]);
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      expect((await doorOf(client, ELSEWHERE))?.state).toBe('ready');
    }));
});

describe('a move after the opening', () => {
  const move = async (client: pg.Client, team: string): Promise<string> => {
    await become(client, manage());
    return valueIn<string>(
      client,
      `update team_member set team_id = $1 where person_id = $2 and season_id = $3 returning id::text as value`,
      [team, ASSISTANT, SEASON],
    );
  };
  const undo = 'select team_move_undo($1) as value';

  test('is a secret again for that person alone, and takes the role of the old team', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await press(client, ASSISTANT);
      await press(client, HELPER);
      await move(client, HILL);
      expect(await marksOf(client, ASSISTANT)).toEqual({
        team: HILL,
        opened: false,
        how: null,
        told: false,
        knew: false,
      });
      expect((await doorOf(client, ASSISTANT))?.state).toBe('ready');
      expect((await doorOf(client, HELPER))?.state).toBe('open');
      expect(await rolesOf(client, ASSISTANT)).toEqual([]);
    }));

  test('its Undo puts back also that they had opened it', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await press(client, ASSISTANT);
      const member = await move(client, HILL);
      await become(client, manage(someone(12)));
      expect(await valueIn(client, undo, [member])).toBe('changed');
      await become(client, own(ASSISTANT));
      expect(await valueIn(client, undo, [member])).toBe('none');
      await become(client, manage());
      expect(await valueIn(client, undo, [member])).toBe('undone');
      expect(await marksOf(client, ASSISTANT)).toMatchObject({
        team: NORTH,
        opened: true,
        how: 'pressed',
      });
      expect(await rolesOf(client, ASSISTANT)).toEqual(['assistant_leader']);
      await become(client, manage());
      expect(await valueIn(client, undo, [member])).toBe('none');
    }));

  test('its Undo ends with the thirty seconds, and with another move', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      const member = await move(client, HILL);
      await leave(client);
      await client.query('savepoint moved');
      await aged(client, ASSISTANT, 31);
      await become(client, manage());
      expect(await valueIn(client, undo, [member])).toBe('late');
      await leave(client);
      await client.query('rollback to savepoint moved');
      await become(client, manage());
      const again = `update team_member set team_id = $2 where id = $1`;
      await client.query(again, [member, RIVERSIDE]);
      // The last move is the one taken back, not the one before it.
      expect(await valueIn(client, undo, [member])).toBe('undone');
      expect((await marksOf(client, ASSISTANT))?.team).toBe(HILL);
      await become(client, manage());
      await client.query(again, [member, RIVERSIDE]);
      await become(client, manage(someone(12)));
      await client.query(again, [member, NORTH]);
      await become(client, manage());
      expect(await valueIn(client, undo, [member])).toBe('changed');
    }));

  test('its Undo brings back no opening that the office closed in between', () =>
    rolledBack(async (client) => {
      await opening(client, {
        way: `'now'`,
        opens_at: `now() - interval '5 seconds'`,
        version: '1',
      });
      await press(client, ASSISTANT);
      const member = await move(client, HILL);
      await client.query('select team_opening_close($1)', [SEASON]);
      expect(await valueIn(client, undo, [member])).toBe('undone');
      expect(await marksOf(client, ASSISTANT)).toMatchObject({
        team: NORTH,
        opened: false,
        knew: true,
      });
      expect(await rolesOf(client, ASSISTANT)).toEqual([]);
    }));
});

describe('a row put back by the Undo of a decision (0085)', () => {
  const decide: () => Hand = () => ({
    person: office,
    purpose: 'applications.decide',
    permissions: ['applications.decide'],
    seasons: [SEASON],
  });
  /** Takes the assistant's application back to review as the module does: what it was is kept, then the status written. */
  const reopen = async (client: pg.Client): Promise<{ id: string; version: number }> => {
    await become(client, decide());
    const [application] = await rowsIn<{ id: string; version: number }>(
      client,
      `select id::text as id, version from application where person_id = $1 and season_id = $2`,
      [ASSISTANT, SEASON],
    );
    if (application === undefined) throw new Error('The seed gives no application');
    await client.query('select application_undo_keep($1)', [application.id]);
    await client.query(
      `update application set status = 'in_review', version = version + 1 where id = $1`,
      [application.id],
    );
    await client.query(
      `insert into application_event (application_id, kind, from_status, to_status, mail_held)
       values ($1, 'status', 'accepted', 'in_review', true)`,
      [application.id],
    );
    return { id: application.id, version: application.version + 1 };
  };
  const take = 'select application_undo_take($1, $2) as value';

  test('keeps an opening that is still theirs', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await press(client, ASSISTANT);
      const { id, version } = await reopen(client);
      expect(await valueIn(client, take, [id, version])).toBe('undone');
      expect(await marksOf(client, ASSISTANT)).toMatchObject({ opened: true, how: 'pressed' });
      expect(await rolesOf(client, ASSISTANT)).toEqual(['assistant_leader']);
    }));

  test('and none that was closed while it was away, nor the role that came with it', () =>
    rolledBack(async (client) => {
      await opening(client, {
        way: `'now'`,
        opens_at: `now() - interval '5 seconds'`,
        version: '1',
      });
      await press(client, ASSISTANT);
      const { id, version } = await reopen(client);
      await become(client, manage());
      await client.query('select team_opening_close($1)', [SEASON]);
      await become(client, decide());
      expect(await valueIn(client, take, [id, version])).toBe('undone');
      expect(await marksOf(client, ASSISTANT)).toMatchObject({ opened: false, told: false });
      expect(await rolesOf(client, ASSISTANT)).toEqual([]);
      expect((await doorOf(client, ASSISTANT))?.state).toBe('closed');
    }));
});

describe('who reads and writes a mark', () => {
  test('no statement of the application writes one, nor reads who has opened', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      const denied = { code: '42501', constraint: undefined };
      for (const hand of [
        manage(),
        own(HELPER),
        { person: LEADER, purpose: 'teams.read', teams: [NORTH] },
      ]) {
        await become(client, hand);
        for (const text of [
          `update team_member set opened_at = now(), opened_how = 'pressed'`,
          'update team_member set notified_at = now()',
          'update team_opening set opens_at = now()',
          'update team set opened_at = now()',
          `insert into team_opening (season_id) values ('${SEASON}')`,
          'select opened_at from team_member',
          'select knew_at from team_member',
          'select from team_move',
          `select team_open_to('${LEADER}', '${NORTH}')`,
          `select team_is_out('${NORTH}')`,
          `select team_secret_read('${NORTH}')`,
        ]) {
          expect([text, await refusalOf(client, text)]).toEqual([text, denied]);
        }
      }
    }));

  test('the plan and the names are read by the office alone', () =>
    rolledBack(async (client) => {
      await opening(client, { way: `'hour'`, opens_at: `now() + interval '1 day'` });
      const read = async (hand: Hand): Promise<number[]> => {
        await become(client, hand);
        return [
          (await rowsIn(client, 'select from team_opening')).length,
          (await rowsIn(client, 'select from team_opening_read($1)', [SEASON])).length,
          (await rowsIn(client, 'select from team_openings($1)', [SEASON])).length,
        ];
      };
      expect(await read(own(HELPER))).toEqual([0, 0, 0]);
      expect(await read({ person: LEADER, purpose: 'teams.read', teams: [NORTH] })).toEqual([
        0, 0, 0,
      ]);
      expect(await read({ person: office, purpose: 'campaigns.send', seasons: [SEASON] })).toEqual([
        0, 0, 0,
      ]);
      expect(await read({ person: office, purpose: 'teams.read', seasons: [SEASON] })).toEqual([
        1, 1, 0,
      ]);
      expect(await read(manage())).toEqual([1, 1, 8]);
    }));

  test('a place given with marks in the statement starts without them', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await become(client, manage());
      // As the owner's own statement inside the context, which row security and the grants let by.
      await client.query('reset role');
      await client.query(
        `insert into team_member (team_id, season_id, person_id, function, opened_at, opened_how, notified_at)
         values ($1, $2, $3, 'helper', now(), 'pressed', now())`,
        [NORTH, SEASON, TEAMLESS],
      );
      expect(await marksOf(client, TEAMLESS)).toMatchObject({ opened: false, told: false });
    }));

  test('staff who may point at a team read it with teams.read of their own, or once it is out', () =>
    rolledBack(async (client) => {
      const reads = async (person: string): Promise<boolean> => {
        await become(client, {
          person,
          purpose: 'campaigns.send',
          permissions: ['campaigns.send'],
        });
        await client.query('reset role');
        return valueIn<boolean>(client, 'select team_secret_read($1) as value', [NORTH]);
      };
      await opening(client, {});
      expect(await reads(office)).toBe(false);
      await leave(client);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id) values ($1, 'coordinator', 'season', $2)`,
        [office, SEASON],
      );
      expect(await reads(office)).toBe(true);
      expect(await reads(HELPER)).toBe(false);
      await opening(client, CAME);
      expect(await reads(HELPER)).toBe(true);
    }));
});

describe('the job of every minute (team_openings_tell)', () => {
  test('it tells thirty seconds after the opening, all at one moment, and names no team', () =>
    rolledBack(async (client) => {
      await opening(client, {
        way: `'now'`,
        opens_at: `now() - interval '29 seconds'`,
        version: '1',
      });
      expect(await tell(client)).toEqual([]);
      await opening(client, {
        way: `'now'`,
        opens_at: `now() - interval '30 seconds'`,
        version: '1',
      });
      await press(client, HELPER);
      const told = await tell(client);
      // Vera has opened hers: there is nothing to tell her.
      expect(namesOf(told)).toEqual(['Iris', 'Nadia', 'Petru', 'Radu', 'Sara', 'Tomas', 'Tudor']);
      for (const row of told) {
        expect(row).toMatchObject({ placed: false, team_name: null, function: null });
      }
      await leave(client);
      expect(
        await rowsIn(
          client,
          `select distinct subject_id, detail from notification where kind = 'team_ready' and created_at = now()`,
        ),
      ).toEqual([{ subject_id: null, detail: null }]);
      expect(await marksOf(client, HELPER)).toMatchObject({ told: true });
      expect(await tell(client)).toEqual([]);
    }));

  test('whoever pressed at once is marked told with the others, so that the mark says nothing of who was quick', () =>
    rolledBack(async (client) => {
      await opening(client, {
        way: `'now'`,
        opens_at: `now() - interval '10 seconds'`,
        version: '1',
      });
      await press(client, HELPER);
      expect(await tell(client)).toEqual([]);
      await become(client, { person: LEADER, purpose: 'teams.read', teams: [NORTH] });
      const told = 'select distinct notified_at is not null as told from team_member';
      expect(await rowsIn(client, told)).toEqual([{ told: false }]);
      await leave(client);
      await client.query(`update team_opening set opens_at = now() - interval '30 seconds'`);
      expect(namesOf(await tell(client))).not.toContain('Vera');
      await become(client, { person: LEADER, purpose: 'teams.read', teams: [NORTH] });
      expect(await rowsIn(client, told)).toEqual([{ told: true }]);
    }));

  test('a role whose giving crossed with a closing is taken back', () =>
    rolledBack(async (client) => {
      await opening(client, {});
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, team_id, active)
         values ($1, 'assistant_leader', 'team', $2, true)`,
        [ASSISTANT, NORTH],
      );
      expect(await rolesOf(client, ASSISTANT)).toEqual(['assistant_leader']);
      await tell(client);
      expect(await rolesOf(client, ASSISTANT)).toEqual([]);
    }));

  test('its order follows no team', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await client.query('savepoint before');
      const orders = new Set<string>();
      for (let round = 0; round < 12 && orders.size < 2; round += 1) {
        orders.add((await tell(client)).map((row) => row.given_name).join(','));
        await client.query('rollback to savepoint before');
      }
      expect(orders.size).toBeGreaterThan(1);
    }));

  test('nothing leaves while an evening lasts, for its leaders neither; it does once it is ended, or forgotten', () =>
    rolledBack(async (client) => {
      await opening(client, {
        way: `'room'`,
        leaders: `'before'`,
        leaders_at: `now() - interval '1 day'`,
        version: '1',
      });
      await client.query(`update team set opened_at = now() - interval '1 hour' where id = $1`, [
        NORTH,
      ]);
      expect(await tell(client)).toEqual([]);
      await client.query('savepoint evening');
      await leave(client);
      await client.query(`update team_opening set ended_at = now() - interval '30 seconds'`);
      expect(namesOf(await tell(client))).toEqual([
        'Iris',
        'Nadia',
        'Petru',
        'Radu',
        'Tomas',
        'Vera',
      ]);
      await client.query('rollback to savepoint evening');
      await leave(client);
      await client.query(`update team set opened_at = now() - interval '13 hours' where id = $1`, [
        NORTH,
      ]);
      expect(await tell(client)).toHaveLength(6);
    }));

  test('a suspended person is not written to', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await suspend(client, HELPER);
      expect(namesOf(await tell(client))).toEqual([
        'Iris',
        'Nadia',
        'Petru',
        'Radu',
        'Sara',
        'Tomas',
        'Tudor',
      ]);
      expect(await marksOf(client, HELPER)).toMatchObject({ told: false });
    }));

  test('whoever knew their team is told of a move after its thirty seconds, and whoever did not is moved without a word', () =>
    rolledBack(async (client) => {
      const move = async (team: string): Promise<void> => {
        await become(client, manage());
        await client.query('update team_member set team_id = $1 where person_id = any ($2)', [
          team,
          [ASSISTANT, HELPER],
        ]);
      };
      await opening(client, CAME);
      expect(await tell(client)).toHaveLength(8);
      await press(client, ASSISTANT);
      await move(HILL);
      expect(await tell(client)).toEqual([]);
      await aged(client, ASSISTANT, 30);
      await aged(client, HELPER, 30);
      expect(namesOf(await tell(client))).toEqual(['Iris']);
      // The team they are moved to is theirs to open, for both alike.
      for (const person of [ASSISTANT, HELPER]) {
        expect((await doorOf(client, person))?.state).toBe('ready');
      }
      // Moved to a team that is still closed, they hear of it as the others do, when it opens.
      await byHand(client, 60, NORTH);
      expect(await tell(client)).toEqual([]);
      await leave(client);
      await client.query('update team_opening set ended_at = now() - interval $$1 minute$$');
      await tell(client);
      await move(HILL);
      expect((await doorOf(client, HELPER))?.state).toBe('closed');
      expect(await marksOf(client, HELPER)).toMatchObject({ told: false });
    }));

  test('only the job’s own context tells', () =>
    rolledBack(async (client) => {
      await opening(client, CAME);
      await become(client, { system: 'reminders' }, 'worker_rw');
      expect(await refusalOf(client, 'select from team_openings_tell()')).toMatchObject({
        code: '42501',
      });
      await become(client, manage());
      expect(await refusalOf(client, 'select from team_openings_tell()')).toMatchObject({
        code: '42501',
      });
    }));

  test('the email that names a team is queued in a season without a secret alone, for somebody just told', () =>
    rolledBack(async (client) => {
      const queue = `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html)
                     values (gen_random_uuid(), 1, $1, $2, 'en', 'Example', 'Example', '<p>Example</p>')`;
      const named = { code: '23514', constraint: 'email_outbox_team_named' };
      const KEY = 'team.assignment_published';
      await opening(client, CAME);
      const [first] = await tell(client);
      expect(await refusalOf(client, queue, [KEY, first?.email])).toEqual(named);
      expect(await refusalOf(client, queue, ['team.ready', first?.email])).toBeNull();
      await opening(client, { participants: `'placed'`, chosen_at: `now() - interval '1 minute'` });
      expect(await refusalOf(client, queue, [KEY, first?.email])).toEqual(named);
      const told = await tell(client);
      expect(told).toHaveLength(8);
      expect(told.find((row) => row.given_name === 'Vera')).toMatchObject({
        placed: true,
        team_name: 'Example Village North',
        function: 'helper',
      });
      expect(await refusalOf(client, queue, [KEY, first?.email])).toBeNull();
      expect(await refusalOf(client, queue, [KEY, 'nobody.example@example.org'])).toEqual(named);
    }));
});

describe('closed is the same for everybody', () => {
  /**
   * Everything the person can read in a context of their own: each table and view by the columns granted, and each
   * function that changes nothing, asked with every id they could hold.
   */
  async function everything(client: pg.Client, person: string): Promise<Map<string, string>> {
    await leave(client);
    await client.query(
      `create function pg_temp.ask(question text) returns text language plpgsql as $$
       declare answer text;
       begin
         execute 'select string_agg(x::text, E''\\n'' order by x::text) from (' || question || ') x' into answer;
         return coalesce(answer, 'none');
       exception when others then
         return sqlstate;
       end $$`,
    );
    const tables = await rowsIn<{ question: string }>(
      client,
      `select format('select %s from public.%I', string_agg(quote_ident(a.attname), ', ' order by a.attnum), c.relname)
              as question
         from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p')
          and has_column_privilege('app_rw', c.oid, a.attnum, 'select')
        group by c.relname`,
    );
    const functions = await rowsIn<{ name: string; types: string[] }>(
      client,
      `select p.proname as name,
              array(select format_type(t.type, null) from unnest(p.proargtypes) with ordinality t (type, at)
                     order by t.at) as types
         from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.provolatile <> 'v'
          and p.prorettype <> 'trigger'::regtype and has_function_privilege('app_rw', p.oid, 'execute')`,
    );
    const VALUES: Readonly<Record<string, string[]>> = {
      uuid: [SEASON, person, NORTH, RIVERSIDE, LEADER].map((id) => `'${id}'::uuid`),
      text: [`'team_leader'`, `'assistant_leader'`, `'teams.read'`],
      'text[]': [`'{}'::text[]`],
      integer: ['1'],
      boolean: ['true'],
      date: ['current_date'],
      'timestamp with time zone': [`'2026-12-01T00:00Z'::timestamptz`],
    };
    const calls = functions.flatMap(({ name, types }) => {
      let lists: string[][] = [[]];
      for (const type of types) {
        const values = VALUES[type] ?? [`null::${type}`];
        lists = lists.flatMap((list) => values.map((value) => [...list, value]));
      }
      return lists.slice(0, 200).map((list) => `select ${name}(${list.join(', ')})::text`);
    });
    const clock = await valueIn<string>(client, 'select now()::text as value');
    await become(client, own(person));
    const answers = new Map<string, string>();
    for (const question of [...tables.map((each) => each.question), ...calls]) {
      const answer = await valueIn<string>(client, 'select pg_temp.ask($1) as value', [question]);
      // The clock is the one thing that differs between two readings.
      answers.set(question, answer.replaceAll(clock, 'now'));
    }
    return answers;
  }

  /** What `person` reads with this place, or with none, while the opening is `set`. */
  const reads = (
    set: Readonly<Record<string, string>>,
    place: readonly [string, string] | undefined,
  ): Promise<Map<string, string>> =>
    rolledBack(async (client) => {
      await opening(client, set);
      if (place !== undefined) {
        await client.query(
          `insert into team_member (id, team_id, season_id, person_id, function) values (gen_random_uuid(), $1, $2, $3, $4)`,
          [place[0], SEASON, TEAMLESS, place[1]],
        );
      }
      return everything(client, TEAMLESS);
    });

  const differences = (one: Map<string, string>, other: Map<string, string>): string[] =>
    [...one]
      .filter(([question, answer]) => other.get(question) !== answer)
      .map(([question]) => question);

  test(
    'no table and no function answers otherwise to somebody without a team and to somebody whose team is closed',
    // Ten readings of every table and every function, one question after another.
    { timeout: 4 * LONG_TIMEOUT },
    async () => {
      const planned = {
        way: `'hour'`,
        opens_at: `date_trunc('day', now()) + interval '9 days'`,
        countdown: 'true',
      };
      for (const set of [planned, { way: `'room'` }]) {
        const without = await reads(set, undefined);
        expect(without.size).toBeGreaterThan(200);
        expect(without.get('select own_team_doors()::text')).toContain('closed');
        for (const place of [
          [NORTH, 'helper'],
          [NORTH, 'leader'],
          [RIVERSIDE, 'assistant_leader'],
        ] as const) {
          expect([place, differences(without, await reads(set, place))]).toEqual([place, []]);
        }
      }
      // Ready says one word more, and nothing else.
      const none = await reads(CAME, undefined);
      expect(differences(none, await reads(CAME, [NORTH, 'leader']))).toEqual([
        'select own_team_doors()::text',
      ]);
    },
  );
});

describe('a press and a closing at the same moment', () => {
  let apart: MigratedDatabase;

  beforeAll(async () => {
    apart = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: apart.urls.admin });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await apart.drop();
  }, LONG_TIMEOUT);

  /** Two sessions, each in a transaction of its own; `first` holds its locks while `second` is sent. */
  async function crossed<A, B>(
    first: (client: pg.Client) => Promise<A>,
    second: (client: pg.Client) => Promise<B>,
  ): Promise<[A, B]> {
    return withClient(apart.urls.admin, (one) =>
      withClient(apart.urls.admin, async (other) => {
        await one.query('begin');
        await other.query('begin');
        const made = await first(one);
        const waiting = second(other);
        const settled = await Promise.race([
          waiting.then(() => 'went on'),
          new Promise((resolve) => {
            setTimeout(resolve, 300, 'waits');
          }),
        ]);
        expect(settled).toBe('waits');
        await one.query('commit');
        const answered = await waiting;
        await other.query('commit');
        return [made, answered];
      }),
    );
  }

  const openAgain = (): Promise<unknown> =>
    withClient(apart.urls.admin, async (client) => {
      await client.query('begin');
      await byHand(client, 0, NORTH);
      return client.query('commit');
    });
  const pressing = (client: pg.Client): Promise<boolean> => press(client, HELPER);
  const closing = async (client: pg.Client): Promise<number> => {
    await become(client, manage(someone(12)));
    return valueIn<number>(client, 'select cardinality(team_opening_close($1)) as value', [SEASON]);
  };

  test(
    'whichever comes second waits, and reads what the first one left',
    { timeout: LONG_TIMEOUT },
    async () => {
      await openAgain();
      // The press first: the closing finds it, and gives the one who was quicker.
      expect(await crossed(pressing, closing)).toEqual([true, 1]);
      await openAgain();
      // The closing first: the press finds the lock closed, and writes nothing.
      expect(await crossed(closing, pressing)).toEqual([0, false]);
      const marks = await withClient(apart.urls.admin, (client) => marksOf(client, HELPER));
      expect(marks).toMatchObject({ opened: false, knew: true });
    },
  );
});

describe('what was published is carried over', () => {
  let old: FreshDatabase;

  afterAll(async () => {
    await old.drop();
  }, LONG_TIMEOUT);

  test(
    'everybody of a published season knows their team still, an archived one too, and nobody else does',
    { timeout: LONG_TIMEOUT },
    async () => {
      old = await freshDatabase({ environment: 'ci' });
      const all = readMigrations(MIGRATIONS_DIRECTORY);
      const before = all.filter((each) => each.name < '0089');
      await migrate({ connectionString: old.url, migrations: before });
      const admin = database.urls.admin.replace(database.name, old.name);
      await withClient(admin, async (client) => {
        // Rows of before, with the triggers of the tables off: what is asked is what the migration makes of them.
        const triggers = await rowsIn<{ table: string; name: string }>(
          client,
          `select tgrelid::regclass::text as table, tgname as name from pg_trigger
            where not tgisinternal and tgrelid::regclass::text = any($1)`,
          [['season', 'team', 'team_member', 'team_publication', 'notification', 'person']],
        );
        for (const { table, name } of triggers) {
          await client.query(`alter table ${table} disable trigger ${name}`);
        }
        await client.query(`
          insert into person (id, given_name, family_name, source)
          select ('00000000-0000-4000-8000-00000000000' || n)::uuid, 'Person' || n, 'Example', 'staff'
            from generate_series(1, 4) n;
          insert into season (id, slug, name, kind, time_zone, state)
          select ('00000000-0000-4000-9000-00000000000' || n)::uuid, 'example-' || n, '{"en":"Example"}', 'mission', 'Europe/Bucharest',
                 case n when 2 then 'archived' else 'draft' end
            from generate_series(1, 3) n;
          insert into location (id, name) values ('00000000-0000-4000-a000-000000000001', 'Example Place');
          insert into team (id, season_id, location_id, name)
          select ('00000000-0000-4000-b000-00000000000' || n)::uuid, ('00000000-0000-4000-9000-00000000000' || n)::uuid,
                 '00000000-0000-4000-a000-000000000001', 'Example Team'
            from generate_series(1, 3) n;
          insert into team_member (team_id, season_id, person_id, function, notified_at, updated_at)
          values
            ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-9000-000000000001',
             '00000000-0000-4000-8000-000000000001', 'helper', '2026-11-01T10:00Z', '2026-10-01T10:00Z'),
            ('00000000-0000-4000-b000-000000000001', '00000000-0000-4000-9000-000000000001',
             '00000000-0000-4000-8000-000000000002', 'helper', null, '2026-10-02T10:00Z'),
            ('00000000-0000-4000-b000-000000000002', '00000000-0000-4000-9000-000000000002',
             '00000000-0000-4000-8000-000000000001', 'helper', '2026-11-01T10:00Z', '2026-10-01T10:00Z'),
            ('00000000-0000-4000-b000-000000000003', '00000000-0000-4000-9000-000000000003',
             '00000000-0000-4000-8000-000000000001', 'helper', null, '2026-10-01T10:00Z');
          insert into team_publication (season_id, published_at, published_by, announced_by)
          select ('00000000-0000-4000-9000-00000000000' || n)::uuid, '2026-11-01T10:00Z',
                 '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000004'
            from generate_series(1, 2) n;
          insert into notification (person_id, kind, season_id, subject_id, detail)
          values ('00000000-0000-4000-8000-000000000001', 'team_published', '00000000-0000-4000-9000-000000000001',
                  '00000000-0000-4000-b000-000000000001', 'helper');
          insert into notification_pref (person_id, kind, enabled)
          values ('00000000-0000-4000-8000-000000000002', 'team_published', false)`);
        for (const { table, name } of triggers) {
          await client.query(`alter table ${table} enable always trigger ${name}`);
        }
      });

      await migrate({ connectionString: old.url, migrations: all });

      await withClient(admin, async (client) => {
        expect(
          await rowsIn(
            client,
            `select right(m.season_id::text, 1) as season, right(m.person_id::text, 1) as person,
                    team_open_to(m.person_id, m.team_id) as open, m.opened_how as how, m.notified_at is not null as told
               from team_member m order by 1, 2`,
          ),
        ).toEqual([
          { season: '1', person: '1', open: true, how: 'pressed', told: true },
          { season: '1', person: '2', open: true, how: 'pressed', told: false },
          { season: '2', person: '1', open: true, how: 'pressed', told: true },
          { season: '3', person: '1', open: false, how: null, told: false },
        ]);
        expect(await rowsIn(client, 'select kind, subject_id, detail from notification')).toEqual([
          { kind: 'team_ready', subject_id: null, detail: null },
        ]);
        expect(await rowsIn(client, 'select kind, enabled from notification_pref')).toEqual([
          { kind: 'team_ready', enabled: false },
        ]);
        expect(
          await valueIn(client, `select to_regproc('team_published')::text as value`),
        ).toBeNull();
        // Nobody is written to about a season of before.
        await client.query('begin');
        expect(await tell(client)).toEqual([]);
        await client.query('rollback');
      });
    },
  );
});
