/**
 * One task given to several teams (0092_shared_tasks.sql, packages/season/src/tasks/tasks.ts; docs/slices/P1-22.md,
 * 3.5 and "What the database has to learn", item 6): a task in each team, with its own state and its own people,
 * counted together as far as the reader's context reaches; and the groups a list parts its tasks into by the day it is
 * in the season's time zone (TSK-03).
 *
 * The seed gives the featured season with three teams: North (Nadia, Iris, Tomas, Vera and a helper), Riverside (Radu,
 * Sara) and an empty Hill. A Coordinator's context for tasks reaches the season, Iris's her own team; Nadia reads in
 * her own. Names are invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { listKeptTasks } from '../src/sync/kept.ts';
import { TaskError } from '../src/tasks/errors.ts';
import type { TaskValues } from '../src/tasks/input.ts';
import {
  createTask,
  type ListedTask,
  listTasks,
  moveTask,
  readTask,
  removeTask,
  saveTask,
  taskSeason,
} from '../src/tasks/tasks.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const SARA = '5eed0203-0001-4000-8000-000000000007';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const HILL = '5eed0203-0021-4000-8000-000000000003';
const NOWHERE = '5eed0203-0021-4000-8000-0000000000ff';

let database: MigratedDatabase;

const contextOf = (person: string, seasons: string[], teams: string[]): Context => ({
  actor: { person, purpose: 'tasks.manage', permissions: [], regions: [], seasons, teams },
});
const OFFICE = contextOf(SAM, [SUMMER_CAMPS], []);
const LEADER = contextOf(IRIS, [], [NORTH]);
const MEMBER: Context = {
  actor: { person: NADIA, permissions: [], regions: [], seasons: [], teams: [] },
};

interface Marks {
  overdue: boolean;
  dueToday: boolean;
}

type Work<T> = (client: Parameters<typeof listTasks>[0]) => Promise<T>;

function as<T>(context: Context, work: Work<T>): Promise<T> {
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, context, (inner) => work(inner)),
  );
}

async function admin<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function refusal(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'none';
  } catch (error) {
    if (error instanceof TaskError) return error.code;
    const { constraint, code } = error as { constraint?: string; code?: string };
    return constraint ?? code ?? 'other';
  }
}

const words = (title: string, dueOn: string | null = null): TaskValues => ({
  title,
  description: null,
  dueOn,
});

const give = (teams: string[], people: string[] = [], title = 'Collect the signed forms') =>
  as(OFFICE, (client) =>
    createTask(client, { teams, people, values: words(title), season: SUMMER_CAMPS }),
  );

interface Row {
  id: string;
  team_id: string;
  title: string;
  state: string;
  version: number;
  shared_id: string | null;
}

const rowsOfTitle = (title: string): Promise<Row[]> =>
  admin<Row>(
    `select id, team_id, title, state, version, shared_id from task where title = $1 order by team_id`,
    [title],
  );

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin(`delete from task`);
});

describe('one task given to several teams', () => {
  test(
    'is a task in each of them under one shared id; a task of one team has none',
    async () => {
      await give([NORTH, RIVERSIDE, HILL]);
      const rows = await rowsOfTitle('Collect the signed forms');
      expect(rows.map((row) => row.team_id)).toEqual([NORTH, RIVERSIDE, HILL]);
      expect(new Set(rows.map((row) => row.shared_id)).size).toBe(1);
      expect(rows[0]?.shared_id).not.toBeNull();

      await give([HILL], [], 'Ask for the first-aid box');
      expect((await rowsOfTitle('Ask for the first-aid box'))[0]?.shared_id).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'each team moves its own, and the office reads how many have done it',
    async () => {
      const first = await give([NORTH, RIVERSIDE, HILL]);
      const count = async (): Promise<(ListedTask['shared'] | undefined)[]> =>
        (await as(OFFICE, (client) => listTasks(client, { season: SUMMER_CAMPS }, SAM))).map(
          (task) => task.shared,
        );
      expect((await count()).map((shared) => [shared?.done, shared?.all])).toEqual([
        [0, 3],
        [0, 3],
        [0, 3],
      ]);
      await as(OFFICE, (client) => moveTask(client, { id: first, expected: 1, state: 'done' }));
      expect((await count()).map((shared) => [shared?.done, shared?.all])).toEqual([
        [1, 3],
        [1, 3],
        [1, 3],
      ]);
      expect(
        (await rowsOfTitle('Collect the signed forms')).map((row) => row.state).sort(),
      ).toEqual(['done', 'todo', 'todo']);
      // What is done stands after what is still to do, whatever its name or its day.
      expect(
        (await as(OFFICE, (client) => listTasks(client, { season: SUMMER_CAMPS }, SAM))).map(
          (task) => task.state,
        ),
      ).toEqual(['todo', 'todo', 'done']);
      // The list of one team still says how the others stand.
      const [hill] = await as(OFFICE, (client) => listTasks(client, { team: HILL }, SAM));
      expect(hill?.shared).toMatchObject({ done: 1, all: 3 });
      const page = await as(OFFICE, (client) => readTask(client, first, SAM));
      expect(page.teams.map((each) => each.team).sort()).toEqual([NORTH, RIVERSIDE, HILL]);
      expect(page.alike).toBe(3);
    },
    LONG_TIMEOUT,
  );

  test(
    'a leader and a member read their own team alone, and no count of the others',
    async () => {
      await give([NORTH, RIVERSIDE, HILL], [NADIA]);
      for (const context of [LEADER, MEMBER]) {
        const tasks = await as(context, (client) => listTasks(client, {}, NADIA));
        expect(tasks.map((task) => [task.team, task.shared])).toEqual([[NORTH, null]]);
        const [own] = tasks;
        const page = await as(context, (client) => readTask(client, own?.id ?? '', NADIA));
        expect(page.shared).toBeNull();
        expect(page.teams).toEqual([]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a person is given it in their own team, which gets it with them; somebody in no team is refused',
    async () => {
      await give([NORTH], [SARA, NADIA]);
      const given = await admin<{ team_id: string; person_id: string }>(
        `select a.team_id, a.person_id from task_assignee a order by a.person_id`,
      );
      expect(given).toEqual([
        { team_id: NORTH, person_id: NADIA },
        { team_id: RIVERSIDE, person_id: SARA },
      ]);
      expect(await refusal(give([NORTH], [SAM]))).toBe('not_member');
      expect(await refusal(give([]))).toBe('invalid');
      expect(await refusal(give([NORTH, NOWHERE]))).toBe('not_found');
      expect(await rowsOfTitle('Collect the signed forms')).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'a leader gives a task to no team but their own',
    async () => {
      const asLeader = (teams: string[]): Promise<string> =>
        as(LEADER, (client) =>
          createTask(client, { teams, people: [], values: words('Tidy the store') }),
        );
      expect(await refusal(asLeader([NORTH, RIVERSIDE]))).toBe('not_found');
      expect(await rowsOfTitle('Tidy the store')).toEqual([]);
      expect(await refusal(asLeader([NORTH]))).toBe('none');
    },
    LONG_TIMEOUT,
  );
});

describe('what 0092_shared_tasks.sql holds, whoever writes the statement', () => {
  const insert = (context: Context, team: string, shared: string): Promise<unknown> =>
    as(context, (client) =>
      client.query(
        `insert into task (team_id, season_id, title, shared_id) values ($1, $2, 'Joined', $3)`,
        [team, SUMMER_CAMPS, shared],
      ),
    );

  test(
    'a team has a shared task once, and nobody joins a task somebody else gave',
    async () => {
      await give([RIVERSIDE, HILL]);
      const [row] = await rowsOfTitle('Collect the signed forms');
      const shared = row?.shared_id ?? '';
      expect(await refusal(insert(OFFICE, HILL, shared))).toBe('task_shared_team');
      expect(await refusal(insert(LEADER, NORTH, shared))).toBe('task_shared');
      // The control: whoever gave it gives it to one team more.
      expect(await refusal(insert(OFFICE, NORTH, shared))).toBe('none');
    },
    LONG_TIMEOUT,
  );

  test(
    'the shared id is named once: no statement of the app writes it, and the guard refuses the rest',
    async () => {
      const first = await give([RIVERSIDE, HILL]);
      const change = `update task set shared_id = null where id = $1`;
      expect(await refusal(as(OFFICE, (client) => client.query(change, [first])))).toBe('42501');
      expect(await refusal(admin(change, [first]))).toBe('task_guard');
    },
    LONG_TIMEOUT,
  );
});

describe('the words and the end of a shared task', () => {
  test(
    'saved for every team they reach each one that still has the same words, and one team alone without it',
    async () => {
      const first = await give([NORTH, RIVERSIDE, HILL]);
      const [north] = (await rowsOfTitle('Collect the signed forms')).filter(
        (row) => row.team_id === NORTH,
      );
      // North's leader writes the words anew for the team.
      await as(LEADER, (client) =>
        saveTask(client, { id: north?.id ?? '', expected: 1, values: words('Forms, by Iris') }),
      );
      const rest = (await rowsOfTitle('Collect the signed forms')).map((row) => row.id);
      const [one] = rest.filter((id) => id !== first);
      const from = one ?? first;
      // The page says how many of the three such a change reaches.
      expect((await as(OFFICE, (client) => readTask(client, from, SAM))).alike).toBe(2);
      await as(OFFICE, (client) =>
        saveTask(client, {
          id: from,
          expected: 1,
          values: words('Collect every form'),
          everywhere: true,
        }),
      );
      expect((await rowsOfTitle('Collect every form')).map((row) => row.version)).toEqual([2, 2]);
      expect(await rowsOfTitle('Forms, by Iris')).toHaveLength(1);
      await as(OFFICE, (client) =>
        saveTask(client, { id: from, expected: 2, values: words('For one team') }),
      );
      expect(await rowsOfTitle('Collect every form')).toHaveLength(1);
      // A version somebody else has changed since is refused, and nothing is saved anywhere.
      expect(
        await refusal(
          as(OFFICE, (client) =>
            saveTask(client, { id: from, expected: 2, values: words('Late'), everywhere: true }),
          ),
        ),
      ).toBe('stale');
      expect(await rowsOfTitle('Late')).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'removed from one team it stays in the others; removed from every team it goes from all in reach',
    async () => {
      const first = await give([NORTH, RIVERSIDE, HILL]);
      await as(OFFICE, (client) => removeTask(client, { id: first, expected: 1 }));
      const left = await rowsOfTitle('Collect the signed forms');
      expect(left).toHaveLength(2);
      const files = await as(OFFICE, (client) =>
        removeTask(client, { id: left[0]?.id ?? '', expected: 1, everywhere: true }),
      );
      expect(files).toEqual([]);
      expect(await rowsOfTitle('Collect the signed forms')).toEqual([]);

      await give([NORTH, RIVERSIDE]);
      const [north] = (await rowsOfTitle('Collect the signed forms')).filter(
        (row) => row.team_id === NORTH,
      );
      await as(LEADER, (client) =>
        removeTask(client, { id: north?.id ?? '', expected: 1, everywhere: true }),
      );
      expect((await rowsOfTitle('Collect the signed forms')).map((row) => row.team_id)).toEqual([
        RIVERSIDE,
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('the groups of a list', () => {
  test(
    'late before today, this week until Sunday, later after it and without a day; what is done is in none',
    async () => {
      const [dates] = await admin<Record<'yesterday' | 'today' | 'sunday' | 'monday', string>>(
        `select (today - 1)::text as yesterday, today::text as today,
                (date_trunc('week', today)::date + 6)::text as sunday,
                (date_trunc('week', today)::date + 7)::text as monday
           from (select (now() at time zone time_zone)::date as today from season where id = $1) d`,
        [SUMMER_CAMPS],
      );
      if (dates === undefined) throw new Error('The database gave no date');
      const due = { ...dates, none: null };
      for (const [title, day] of Object.entries(due)) {
        await as(OFFICE, (client) =>
          createTask(client, { teams: [HILL], people: [], values: words(title, day) }),
        );
      }
      const grouped = async (): Promise<Record<string, string>> =>
        Object.fromEntries(
          (await as(OFFICE, (client) => listTasks(client, { team: HILL }, SAM))).map((task) => [
            task.title,
            task.group,
          ]),
        );
      const parted = {
        yesterday: 'late',
        today: 'week',
        sunday: 'week',
        monday: 'later',
        none: 'later',
      };
      expect(await grouped()).toEqual(parted);
      const tasks = await as(OFFICE, (client) => listTasks(client, { team: HILL }, SAM));
      const late = tasks.find((task) => task.title === 'yesterday');
      expect(late?.days).toBe(-1);
      expect(tasks.find((task) => task.title === 'none')?.days).toBeNull();
      await as(OFFICE, (client) =>
        moveTask(client, { id: late?.id ?? '', expected: 1, state: 'done' }),
      );
      expect(await grouped()).toEqual({ ...parted, yesterday: 'done' });
    },
    LONG_TIMEOUT,
  );

  // One of the two zones has another day than UTC at any hour: they stand 25 hours apart.
  test.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])(
    'the day is the one of %s where the season stands there',
    async (zone) => {
      // The season's own rules ask for a context and a version, which this test is not about.
      await admin('alter table season disable trigger user');
      await admin('update season set time_zone = $2 where id = $1', [SUMMER_CAMPS, zone]);
      await admin('alter table season enable trigger user');
      const [dates] = await admin<Record<'yesterday' | 'today', string>>(
        `select ((now() at time zone $1)::date - 1)::text as yesterday,
                (now() at time zone $1)::date::text as today`,
        [zone],
      );
      if (dates === undefined) throw new Error('The database gave no date');
      for (const [title, day] of Object.entries(dates)) {
        await as(OFFICE, (client) =>
          createTask(client, { teams: [NORTH], people: [NADIA], values: words(title, day) }),
        );
      }
      const marks = ({ title, overdue, dueToday }: Record<'title', string> & Marks) =>
        [title, overdue, dueToday] as const;
      const expected = [
        ['today', false, true],
        ['yesterday', true, false],
      ];
      const ours = <T extends { title: string }>(tasks: readonly T[]): T[] =>
        tasks
          .filter((task) => Object.hasOwn(dates, task.title))
          .sort((one, other) => one.title.localeCompare(other.title));
      const listed = await as(OFFICE, (client) => listTasks(client, { team: NORTH }, SAM));
      expect(ours(listed).map(marks)).toEqual(expected);
      expect(ours(listed).map(({ days }) => days)).toEqual([0, -1]);
      const kept = await as(MEMBER, (client) => listKeptTasks(client, NADIA));
      expect(ours(kept).map(marks)).toEqual(expected);
      expect((await as(OFFICE, (client) => taskSeason(client, SUMMER_CAMPS))).today).toBe(
        dates.today,
      );
    },
    LONG_TIMEOUT,
  );
});
