/**
 * What names a team outside its own page (docs/slices/P1-24.md, sections 2 and 4), each rule as a test of
 * 0090_team_secret_everywhere.sql: messages and surveys, tasks, cash, the copy of one's own data, the names a text may
 * hold; and the walk over the catalogue of the database, which fails when something new reads a team without asking.
 * The tests write the opening they need as the superuser, then become a service role with a context written by hand as
 * `withContext` writes it, and are rolled back. Names are invented.
 */
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** The seed's people by their number: 1 leads North, 2 assists there, 4 is of it, 6 leads Riverside, 9 has no team. */
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const LEADER = someone(1);
const ASSISTANT = someone(2);
const HELPER = someone(4);
const ELSEWHERE = someone(7);
const TEAMLESS = someone(9);

let database: MigratedDatabase;
/** Somebody of the office, in no season of the seed. */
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
/** The office with one permission, held for the season. */
const holds = (purpose: string): Hand => ({ person: office, purpose, seasons: [SEASON] });
/** The office with one permission, held everywhere. */
const holdsAll = (purpose: string): Hand => ({
  person: office,
  purpose,
  permissions: [purpose],
});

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

/** What the season's opening is, with nobody's team opened. */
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
    [SEASON, came ? 'now' : 'hour', came ? '-1 hour' : '1 day'],
  );
  await client.query(
    `select team_roles_sync(person_id, season_id) from team_member where season_id = $1`,
    [SEASON],
  );
}
const secret = (client: pg.Client): Promise<void> => opening(client, false);
const out = (client: pg.Client): Promise<void> => opening(client, true);

async function press(client: pg.Client, person: string): Promise<void> {
  await become(client, own(person));
  expect(await valueIn<boolean>(client, 'select team_open_mine($1) as value', [SEASON])).toBe(true);
}

/** The notices of a person, `kind subject`, since the transaction began. */
async function toldOf(client: pg.Client, person: string): Promise<string[]> {
  await leave(client);
  return (
    await rowsIn<{ line: string }>(
      client,
      `select kind || ' ' || coalesce(subject_id::text, '-') as line from notification
        where person_id = $1 and created_at >= now() order by 1`,
      [person],
    )
  ).map((row) => row.line);
}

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

describe('messages for a team', () => {
  async function messageFor(client: pg.Client, audience: unknown): Promise<string> {
    await leave(client);
    return valueIn<string>(
      client,
      `insert into campaign (name, season_id, audience, subject, body)
       values ('Example', $1, $2::jsonb, '{"en":"Example"}', '{"en":"Example"}') returning id::text as value`,
      [SEASON, JSON.stringify(audience)],
    );
  }
  const reached = (client: pg.Client, id: string): Promise<string[]> =>
    rowsIn<{ person: string }>(client, 'select person::text as person from campaign_audience($1)', [
      id,
    ]).then((rows) => rows.map((row) => row.person));
  const SEND = `update campaign set state = 'scheduled', scheduled_at = now() where id = $1`;

  test('a team that is a secret is told apart in the form, and nobody is counted through it', () =>
    rolledBack(async (client) => {
      const id = await messageFor(client, { teams: [NORTH] });
      const byRole = await messageFor(client, { roles: ['assistant_leader'] });
      const teams = `select bool_or(is_out) as value from campaign_teams() where season = $1`;
      await secret(client);
      await become(client, holdsAll('campaigns.send'));
      expect(await valueIn<boolean>(client, teams, [SEASON])).toBe(false);
      expect(await reached(client, id)).toEqual([]);
      expect(await reached(client, byRole)).toEqual([]);
      await out(client);
      await press(client, ASSISTANT);
      await become(client, holdsAll('campaigns.send'));
      expect(await valueIn<boolean>(client, teams, [SEASON])).toBe(true);
      expect(await reached(client, id)).toContain(HELPER);
      expect(await reached(client, byRole)).toEqual([ASSISTANT]);
    }));

  test('it is refused with its reason, for the office too, and goes once the team is out', () =>
    rolledBack(async (client) => {
      const id = await messageFor(client, { teams: [NORTH] });
      await secret(client);
      await become(client, holdsAll('campaigns.send'));
      expect(await refusalOf(client, SEND, [id])).toBe('team_audience_secret');
      await out(client);
      await become(client, holdsAll('campaigns.send'));
      expect(await refusalOf(client, SEND, [id])).toBeNull();
    }));

  test('one that is on its way waits for whoever has not opened theirs, and never for one picked by name', () =>
    rolledBack(async (client) => {
      const id = await messageFor(client, { teams: [NORTH], people: [TEAMLESS] });
      await out(client);
      const recipient = async (person: string): Promise<string> =>
        valueIn<string>(
          client,
          `insert into campaign_recipient (campaign_id, person_id, email, locale, given_name, state)
           values ($1, $2, 'someone@example.org', 'en', 'Example', 'waiting') returning id::text as value`,
          [id, person],
        );
      const helper = await recipient(HELPER);
      const picked = await recipient(TEAMLESS);
      const waits = async (row: string): Promise<boolean> => {
        await become(client, { system: 'campaign-delivery' }, 'worker_rw');
        return valueIn<boolean>(client, 'select campaign_recipient_waits($1) as value', [row]);
      };
      expect([await waits(helper), await waits(picked)]).toEqual([true, false]);
      await press(client, HELPER);
      expect(await waits(helper)).toBe(false);
    }));

  // One that waited for them for ever would keep the whole message "on its way", and never be passed over.
  test('it waits for nobody the job passes over: in none of its teams any more, or without such messages', () =>
    rolledBack(async (client) => {
      const id = await messageFor(client, { teams: [NORTH] });
      await out(client);
      const recipient = (person: string): Promise<string> =>
        valueIn<string>(
          client,
          `insert into campaign_recipient (campaign_id, person_id, email, locale, given_name, state)
           values ($1, $2, 'someone@example.org', 'en', 'Example', 'waiting') returning id::text as value`,
          [id, person],
        );
      const helper = await recipient(HELPER);
      const assistant = await recipient(ASSISTANT);
      const answers = async (row: string): Promise<unknown> => {
        await become(client, { system: 'campaign-delivery' }, 'worker_rw');
        const [answer] = await rowsIn(
          client,
          'select campaign_recipient_waits($1) as waits, campaign_recipient_stop($1) as stop',
          [row],
        );
        return answer;
      };
      expect(await answers(helper)).toEqual({ waits: true, stop: null });
      expect(await answers(assistant)).toEqual({ waits: true, stop: null });
      await leave(client);
      await client.query(
        `insert into notification_pref (person_id, kind, enabled) values ($1, 'campaigns', false)
         on conflict (person_id, kind) do update set enabled = false`,
        [ASSISTANT],
      );
      await client.query(
        `update team_member set team_id = $2 where person_id = $1 and team_id = $3`,
        [HELPER, RIVERSIDE, NORTH],
      );
      expect(await answers(helper)).toEqual({ waits: false, stop: 'left' });
      expect(await answers(assistant)).toEqual({ waits: false, stop: 'opted_out' });
    }));
});

describe('surveys for a team', () => {
  async function surveyFor(client: pg.Client, audience: unknown): Promise<string> {
    await leave(client);
    return valueIn<string>(
      client,
      `insert into survey (season_id, title, audience, closes_on, form_definition_id)
       select $1, '{"en":"Example"}', $2::jsonb, (now() + interval '9 days')::date, f.id
         from form_definition f
        where f.season_id = $1 and f.kind = 'survey' and f.status = 'published'
        order by f.version desc limit 1
       returning id::text as value`,
      [SEASON, JSON.stringify(audience)],
    );
  }
  const OPEN = `update survey set state = 'open' where id = $1`;
  const SEND = `insert into survey_assignment (survey_id, season_id, person_id, invited_at) values ($1, $2, $3, now())`;
  const mine = async (client: pg.Client, person: string, id: string): Promise<number> => {
    await become(client, own(person));
    return (await rowsIn(client, 'select id from survey_assignment where survey_id = $1', [id]))
      .length;
  };

  test('it is opened for no secret team, and the list says "in a team" and not which', () =>
    rolledBack(async (client) => {
      const id = await surveyFor(client, { teams: [NORTH] });
      const all = await surveyFor(client, {});
      await secret(client);
      await become(client, holds('surveys.manage'));
      expect(await refusalOf(client, OPEN, [id])).toBe('team_audience_secret');
      const audience = `select person::text as person, team, team_name, placed from survey_audience($1)
                         where person = any ($2) order by person`;
      expect(await rowsIn(client, audience, [id, [HELPER, TEAMLESS]])).toEqual([]);
      expect(await rowsIn(client, audience, [all, [HELPER, TEAMLESS]])).toEqual([
        { person: HELPER, team: null, team_name: null, placed: true },
        { person: TEAMLESS, team: null, team_name: null, placed: false },
      ]);
      await out(client);
      await become(client, holds('surveys.manage'));
      expect(await rowsIn(client, audience, [id, [HELPER, TEAMLESS]])).toMatchObject([
        { person: HELPER, team: NORTH, placed: false },
      ]);
      expect(await refusalOf(client, OPEN, [id])).toBeNull();
    }));

  test('the database writes the team of a row, and none while it is a secret', () =>
    rolledBack(async (client) => {
      const id = await surveyFor(client, {});
      const teamOf = async (person: string): Promise<string | null> => {
        await leave(client);
        return valueIn<string | null>(
          client,
          `select team_id::text as value from survey_assignment where survey_id = $1 and person_id = $2`,
          [id, person],
        );
      };
      const lineOf = async (person: string) => {
        await become(client, holds('surveys.manage'));
        return rowsIn(
          client,
          'select team::text as team, placed from survey_respondents($1) where person = $2',
          [id, person],
        );
      };
      await secret(client);
      await become(client, holds('surveys.manage'));
      await client.query(OPEN, [id]);
      await client.query(
        SEND.replace('invited_at', 'team_id, invited_at').replace('$3, now()', '$3, $4, now()'),
        [id, SEASON, HELPER, NORTH],
      );
      expect(await teamOf(HELPER)).toBeNull();
      expect(await lineOf(HELPER)).toEqual([{ team: null, placed: true }]);
      await out(client);
      await become(client, holds('surveys.manage'));
      await client.query(SEND, [id, SEASON, ELSEWHERE]);
      expect(await teamOf(ELSEWHERE)).toBe(RIVERSIDE);
      expect(await lineOf(HELPER)).toEqual([{ team: NORTH, placed: false }]);
    }));

  test('whoever has not opened theirs hears nothing and sees nothing of it, and is told at the press', () =>
    rolledBack(async (client) => {
      const id = await surveyFor(client, { teams: [NORTH] });
      await out(client);
      await press(client, LEADER);
      await become(client, holds('surveys.manage'));
      await client.query(OPEN, [id]);
      await client.query(SEND, [id, SEASON, HELPER]);
      await client.query(SEND, [id, SEASON, LEADER]);
      expect(await toldOf(client, LEADER)).toContain(`survey_open ${id}`);
      expect(await toldOf(client, HELPER)).toEqual([]);
      expect([await mine(client, LEADER, id), await mine(client, HELPER, id)]).toEqual([1, 0]);
      const reminded = `select assignment::text as id from survey_reminder_recipients($1)`;
      await become(client, holds('surveys.manage'));
      expect(await rowsIn(client, reminded, [id])).toHaveLength(1);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER)).toEqual([`survey_open ${id}`]);
      expect(await mine(client, HELPER, id)).toBe(1);
      await become(client, holds('surveys.manage'));
      expect(await rowsIn(client, reminded, [id])).toHaveLength(2);
    }));

  test('no statement of the application reads who was left waiting, or the team on a row', () =>
    rolledBack(async (client) => {
      for (const hand of [holds('surveys.manage'), own(HELPER)]) {
        await become(client, hand);
        expect(await refusalOf(client, 'select waits from survey_assignment')).toBe('refused');
        expect(await refusalOf(client, 'select team_id from survey_assignment')).toBe('refused');
      }
    }));
});

describe('tasks of a team', () => {
  const ASSIGN = `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`;
  async function taskOf(client: pg.Client, title: string): Promise<string> {
    await leave(client);
    return valueIn<string>(
      client,
      `insert into task (team_id, season_id, title, due_on) values ($1, $2, $3, current_date + 9)
       returning id::text as value`,
      [NORTH, SEASON, title],
    );
  }

  // Rule 5 of 2.3: a person stands beside their team in Teams and nowhere else, for whoever reads the teams too.
  test('nobody stands beside its tasks before it is out, for whoever reads the teams either', () =>
    rolledBack(async (client) => {
      const task = await taskOf(client, 'Example');
      await client.query(ASSIGN, [task, NORTH, HELPER]);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id)
         values ($1, 'coordinator', 'season', $2)`,
        [office, SEASON],
      );
      await secret(client);
      const people = 'select count(*)::integer as value from task_people($1)';
      const given = 'select count(*)::integer as value from task_assignee where task_id = $1';
      const named = `select is_out, names_people from task_teams($1) where team = $2`;
      for (const hand of [holds('tasks.manage'), holdsAll('tasks.manage')]) {
        await become(client, hand);
        expect(await valueIn<number>(client, people, [NORTH])).toBe(0);
        expect(await valueIn<number>(client, given, [task])).toBe(0);
        expect(await rowsIn(client, named, [SEASON, NORTH])).toEqual([
          { is_out: false, names_people: false },
        ]);
      }
      await out(client);
      await become(client, holdsAll('tasks.manage'));
      expect(await valueIn<number>(client, people, [NORTH])).toBeGreaterThan(0);
      expect(await rowsIn(client, named, [SEASON, NORTH])).toEqual([
        { is_out: true, names_people: true },
      ]);
    }));

  test('trying one person after the other gives one answer, in the team or not', () =>
    rolledBack(async (client) => {
      const task = await taskOf(client, 'Example');
      await secret(client);
      await become(client, holdsAll('tasks.manage'));
      const tried = [HELPER, ELSEWHERE, TEAMLESS];
      const refused = [];
      for (const person of tried)
        refused.push(await refusalOf(client, ASSIGN, [task, NORTH, person]));
      expect(new Set(refused).size).toBe(1);
      expect(refused[0]).not.toBeNull();
    }));

  test('whoever has not opened their team is not told that a task is theirs', () =>
    rolledBack(async (client) => {
      const task = await taskOf(client, 'Example');
      await client.query(ASSIGN, [task, NORTH, HELPER]);
      await out(client);
      const theirs = 'select task_assigned($1) as value';
      await become(client, own(HELPER));
      expect(await valueIn<boolean>(client, theirs, [task])).toBe(false);
      await press(client, HELPER);
      expect(await valueIn<boolean>(client, theirs, [task])).toBe(true);
    }));

  test('what waited is told at the press as one notice, and one that is told is not told again', () =>
    rolledBack(async (client) => {
      const tasks = [await taskOf(client, 'Example one'), await taskOf(client, 'Example two')];
      await out(client);
      // Whatever the seed gave them is not what this test counts.
      await client.query('delete from task_assignee where person_id = $1', [HELPER]);
      await become(client, holdsAll('tasks.manage'));
      for (const task of tasks) await client.query(ASSIGN, [task, NORTH, HELPER]);
      expect(await toldOf(client, HELPER)).toEqual([]);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER)).toEqual(['task_assigned -']);
      await become(client, { system: 'team-opening' }, 'worker_rw');
      expect(await valueIn<number>(client, 'select team_waiting_notices() as value')).toBe(0);
      expect(await toldOf(client, HELPER)).toEqual(['task_assigned -']);
    }));

  test('one task alone is named by its notice', () =>
    rolledBack(async (client) => {
      const task = await taskOf(client, 'Example');
      await out(client);
      await client.query('delete from task_assignee where person_id = $1', [HELPER]);
      await become(client, holdsAll('tasks.manage'));
      await client.query(ASSIGN, [task, NORTH, HELPER]);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER)).toEqual([`task_assigned ${task}`]);
    }));

  test('a task that is due rings for nobody whose team is closed', () =>
    rolledBack(async (client) => {
      const task = await taskOf(client, 'Example');
      await out(client);
      await client.query('delete from task_assignee where person_id = $1', [HELPER]);
      await become(client, holdsAll('tasks.manage'));
      await client.query(ASSIGN, [task, NORTH, HELPER]);
      await client.query('update task set due_on = current_date where id = $1', [task]);
      await become(client, { system: 'reminders' }, 'worker_rw');
      await client.query('select task_due_notices()');
      expect(await toldOf(client, HELPER)).toEqual([]);
    }));

  test('the reminder of an event of the team waits, and comes with the press', () =>
    rolledBack(async (client) => {
      await out(client);
      await press(client, LEADER);
      await leave(client);
      const event = await valueIn<string>(
        client,
        `insert into event (season_id, kind, visibility, team_id, title, starts_at, ends_at, time_zone)
         values ($1, 'meeting', 'team', $2, '{"en":"Example"}', now() + interval '1 hour',
                 now() + interval '2 hours', 'UTC') returning id::text as value`,
        [SEASON, NORTH],
      );
      await become(client, { system: 'reminders' }, 'worker_rw');
      await client.query('select event_reminder_notices()');
      expect(await toldOf(client, LEADER)).toContain(`event_reminder ${event}`);
      expect(await toldOf(client, HELPER)).not.toContain(`event_reminder ${event}`);
      await press(client, HELPER);
      expect(await toldOf(client, HELPER)).toContain(`event_reminder ${event}`);
    }));
});

describe('money', () => {
  const ADVANCE = `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on)
                   values ($1, $2, $3, 5000, 'USD', current_date)`;

  test('no leader stands beside a team that is a secret', () =>
    rolledBack(async (client) => {
      const leaders = `select person::text as person from money_names($1) where team = $2`;
      await secret(client);
      for (const purpose of ['money.view', 'advances.record']) {
        await become(client, holdsAll(purpose));
        expect(await rowsIn(client, leaders, [SEASON, NORTH])).toEqual([]);
      }
      await out(client);
      await become(client, holdsAll('advances.record'));
      expect(await rowsIn(client, leaders, [SEASON, NORTH])).toEqual([{ person: LEADER }]);
    }));

  test('cash for a secret team is refused before anything is said of who leads it', () =>
    rolledBack(async (client) => {
      await secret(client);
      await become(client, holdsAll('advances.record'));
      for (const person of [LEADER, HELPER, TEAMLESS]) {
        expect(await refusalOf(client, ADVANCE, [SEASON, NORTH, person])).toBe(
          'cash_advance_untold',
        );
      }
      await out(client);
      await become(client, holdsAll('advances.record'));
      expect(await refusalOf(client, ADVANCE, [SEASON, NORTH, HELPER])).toBe('cash_advance_leader');
      expect(await refusalOf(client, ADVANCE, [SEASON, NORTH, LEADER])).toBe('cash_advance_untold');
      await press(client, LEADER);
      await become(client, holdsAll('advances.record'));
      expect(await refusalOf(client, ADVANCE, [SEASON, NORTH, LEADER])).toBeNull();
    }));

  test('a leader reads what was handed to them only while the team is theirs to see', () =>
    rolledBack(async (client) => {
      await leave(client);
      await client.query('delete from cash_advance where leader_id = $1', [LEADER]);
      await client.query(
        ADVANCE.replace('handed_on)', 'handed_on, handed_by)').replace(
          'current_date)',
          'current_date, $4)',
        ),
        [SEASON, NORTH, LEADER, office],
      );
      const read = async (): Promise<number> => {
        await become(client, own(LEADER));
        return (await rowsIn(client, 'select from cash_advance')).length;
      };
      await secret(client);
      expect(await read()).toBe(0);
      await out(client);
      expect(await read()).toBe(0);
      await press(client, LEADER);
      expect(await read()).toBe(1);
    }));
});

describe('the copy of one’s own data', () => {
  const COPY = `select entity, item from lifecycle_export($1)`;
  interface Line {
    entity: string;
    item: Record<string, unknown>;
  }
  const copyOf = async (client: pg.Client, person: string): Promise<Line[]> => {
    await become(client, holdsAll('exports.people'));
    return rowsIn<Line>(client, COPY, [person]);
  };
  const waits = async (client: pg.Client, person: string): Promise<boolean> => {
    await become(client, holdsAll('exports.people'));
    return valueIn<boolean>(client, 'select lifecycle_export_waits($1) as value', [person]);
  };

  test('nothing in it names the team before it is open, nor that something was left out', () =>
    rolledBack(async (client) => {
      await out(client);
      // What the seed's devices sent while their team was open to them, which it is not in this test.
      await client.query('delete from sync_write');
      for (const person of [HELPER, LEADER]) {
        const lines = await copyOf(client, person);
        const says = lines.filter((line) => JSON.stringify(line).includes(NORTH));
        expect(says.map((line) => line.entity)).toEqual([]);
        expect(lines.map((line) => line.entity)).not.toContain('team_member');
        expect(JSON.stringify(lines)).not.toMatch(/"waits"|secret/);
        expect(await waits(client, person)).toBe(true);
      }
      expect(await waits(client, TEAMLESS)).toBe(false);
      await press(client, HELPER);
      const lines = await copyOf(client, HELPER);
      expect(lines.filter((line) => line.entity === 'team_member')).toHaveLength(1);
      expect(await waits(client, HELPER)).toBe(false);
    }));

  // Somebody moved before they opened theirs: the message for the team they were in names it by its own row.
  test('a message for a team that is not theirs is left out, waiting or passed over, and one that reached them stays', () =>
    rolledBack(async (client) => {
      await leave(client);
      const states = [
        [`'waiting', null, null, null`, false],
        [`'skipped', 'left', null, null`, false],
        [`'queued', null, gen_random_uuid(), now()`, true],
      ] as const;
      const rows = new Map<string, boolean>();
      for (const [state, stays] of states) {
        const row = await valueIn<string>(
          client,
          `with message as (
             insert into campaign (name, season_id, audience, subject, body)
             values ('Example', $1, $2::jsonb, '{"en":"Example"}', '{"en":"Example"}') returning id
           )
           insert into campaign_recipient
             (campaign_id, person_id, email, locale, given_name, state, skipped, outbox_id, queued_at)
           select id, $3, 'someone@example.org', 'en', 'Example', ${state} from message
           returning id::text as value`,
          [SEASON, JSON.stringify({ teams: [RIVERSIDE] }), HELPER],
        );
        rows.set(row, stays);
      }
      await out(client);
      const held = (await copyOf(client, HELPER)).map((line) => line.item['id']);
      for (const [row, stays] of rows) expect(held.includes(row)).toBe(stays);
    }));

  test('the erasure counts and takes everything all the same', () =>
    rolledBack(async (client) => {
      await out(client);
      await leave(client);
      const held = await rowsIn<{ entity: string }>(
        client,
        `select entity from lifecycle_rows($1) where entity = 'team_member'`,
        [HELPER],
      );
      expect(held).toHaveLength(1);
    }));

  test('that something waits is said to the office alone', () =>
    rolledBack(async (client) => {
      await out(client);
      for (const hand of [own(HELPER), holds('teams.read'), holdsAll('exports.finance')]) {
        await become(client, hand);
        expect(
          await valueIn<boolean>(client, 'select lifecycle_export_waits($1) as value', [HELPER]),
        ).toBe(false);
      }
    }));
});

describe('the region beside a person of a public page (names_a_village)', () => {
  const ASKED = 'select names_a_village($1::text[]) as value';

  test('a village of the list is found in any writing, open or secret, and a district is a region', () =>
    rolledBack(async (client) => {
      await client.query(
        `insert into location (name, place) values ('Școala din vale', 'Însorițel, raionul Exemplu')`,
      );
      await become(client, holdsAll('content.manage'));
      const said = [
        'North',
        'example village NORTH',
        'East, Example-Hill',
        'Example District',
        'insoritel',
        'raionul Exemplu',
        'Însorițelul',
        '',
        '%',
      ];
      expect(await valueIn<boolean[]>(client, ASKED, [said])).toEqual([
        false,
        true,
        true,
        false,
        true,
        false,
        false,
        false,
        false,
      ]);
      expect(await valueIn<boolean[]>(client, ASKED, [[]])).toEqual([]);
    }));

  test('it answers nothing to whoever does not edit the pages', () =>
    rolledBack(async (client) => {
      await become(client, holdsAll('events.manage'));
      expect(await valueIn<boolean[]>(client, ASKED, [['Example Hill']])).toEqual([]);
    }));
});

describe('the names a text may hold (secret_names)', () => {
  const NAMES = `select kind, name from secret_names($1) order by kind, name`;
  interface Name {
    kind: string;
    name: string;
  }

  test('the villages and the teams of the season that are a secret, and none once they are out', () =>
    rolledBack(async (client) => {
      await secret(client);
      const places = await rowsIn<Name>(
        client,
        `select distinct 'place' as kind, l.name from team t join location l on l.id = t.location_id
          where t.season_id = $1 order by name`,
        [SEASON],
      );
      for (const purpose of [
        'events.manage',
        'announcements.write',
        'campaigns.send',
        'surveys.manage',
        'content.manage',
        // The automatic emails (0106_correction.sql).
        'seasons.manage',
      ]) {
        await become(client, holdsAll(purpose));
        const names = await rowsIn<Name>(client, NAMES, [SEASON]);
        expect(names.filter((each) => each.kind === 'place')).toEqual(places);
        // Who leads is said to whoever reads the teams alone: the question would tell it to anybody else.
        expect(names.some((each) => each.kind === 'leader')).toBe(false);
      }
      await out(client);
      await become(client, holdsAll('events.manage'));
      expect(await rowsIn(client, NAMES, [SEASON])).toEqual([]);
      expect(await rowsIn(client, NAMES, [null])).toEqual([]);
    }));

  test('its leaders for whoever reads the teams, each way a name is written', () =>
    rolledBack(async (client) => {
      await secret(client);
      await leave(client);
      // The office holds the two permissions for the season, by a role that has both.
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id)
         values ($1, 'coordinator', 'season', $2)`,
        [office, SEASON],
      );
      const [leader] = await rowsIn<{ given: string; family: string }>(
        client,
        'select given_name as given, family_name as family from person where id = $1',
        [LEADER],
      );
      if (leader === undefined) throw new Error('The seed has no such leader');
      await become(client, holds('events.manage'));
      const written = await valueIn<string[]>(
        client,
        `select written as value from secret_names($1) where kind = 'leader' and name = $2`,
        [SEASON, `${leader.given} ${leader.family}`],
      );
      expect(written).toEqual(
        expect.arrayContaining([
          `${leader.given} ${leader.family}`,
          `${leader.family} ${leader.given}`,
        ]),
      );
    }));

  test('whoever runs one season reads its names alone, also when the words are the organisation’s', () =>
    rolledBack(async (client) => {
      await secret(client);
      await become(client, holds('seasons.manage'));
      const names = await rowsIn<Name>(client, NAMES, [SEASON]);
      expect(names.some((each) => each.kind === 'place')).toBe(true);
      expect(await rowsIn(client, NAMES, [null])).toEqual(names);
      await become(client, { ...holds('seasons.manage'), seasons: [randomUUID()] });
      for (const season of [SEASON, null]) {
        expect(await rowsIn(client, NAMES, [season])).toEqual([]);
      }
    }));

  test('nobody asks for them in a context of their own, or in one made for something else', () =>
    rolledBack(async (client) => {
      await secret(client);
      for (const hand of [own(LEADER), own(TEAMLESS), holdsAll('exports.people'), own(office)]) {
        await become(client, hand);
        expect(await rowsIn(client, NAMES, [SEASON])).toEqual([]);
      }
    }));
});
