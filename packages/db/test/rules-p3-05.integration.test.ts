/**
 * The rules of 0045_tasks.sql (docs/hardening.md, "P3-05 — tasks"): the reach of a manager, what a member
 * reads, what an assignee may change, who may be assigned, the archived season, the ticks of an item, the
 * notices of an assignment and of a due date, and the assignments of a member who leaves. The seed gives the
 * featured season with its published teams: North (Nadia the leader, Iris, Tomas, Vera and a helper) with
 * five tasks, Riverside (Radu, Sara) with one, and an empty Hill.
 *
 * A question runs on one connection: the superuser first writes what it needs outside any context, then
 * becomes `app_rw` (or `worker_rw`) with a context written by hand as `withContext` writes it; everything is
 * rolled back. Each rule is asked with its control, the same statement by someone the rule lets through.
 * Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const TOMAS = '5eed0203-0001-4000-8000-000000000003';
const HELPER = '5eed0203-0001-4000-8000-000000000005';
const SARA = '5eed0203-0001-4000-8000-000000000007';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TEAM_RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const TEAM_HILL = '5eed0203-0021-4000-8000-000000000003';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const CRAFTS = '5eed0305-0001-4000-8000-000000000002';
const GAMES = '5eed0305-0001-4000-8000-000000000003';
const HALL = '5eed0305-0001-4000-8000-000000000004';
const SONGS = '5eed0305-0001-4000-8000-000000000005';
const FORMS = '5eed0305-0001-4000-8000-000000000006';
const ITEM_PRINT_ONE = '5eed0305-0003-4000-8000-000000000001';
const ITEM_GAMES_ONE = '5eed0305-0003-4000-8000-000000000004';

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
}

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

/** A Coordinator's context for tasks: made for `tasks.manage`, reaching the featured season. */
const SEASON_MANAGER: Hand = {
  person: SAM,
  purpose: 'tasks.manage',
  seasons: [SUMMER_CAMPS],
};
/** A leader's context for tasks: made for `tasks.manage`, naming the team North. */
const NORTH_MANAGER: Hand = { person: IRIS, purpose: 'tasks.manage', teams: [TEAM_NORTH] };

async function writeContext(client: pg.Client, hand: Hand): Promise<void> {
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

/** Archives the featured season as the superuser, past `season_guard`, inside the open transaction. */
async function archive(client: pg.Client): Promise<void> {
  await writeContext(client, {
    person: SAM,
    purpose: 'seasons.manage',
    permissions: ['seasons.manage'],
  });
  await client.query('alter table season disable trigger season_guard');
  await client.query(`update season set state = 'archived', featured = false where id = $1`, [
    SUMMER_CAMPS,
  ]);
  await client.query('alter table season enable always trigger season_guard');
}

/** Takes the opening of the season's teams away, as the superuser: they are a secret again. */
async function closeTeams(client: pg.Client): Promise<void> {
  await client.query(`delete from team_opening where season_id = $1`, [SUMMER_CAMPS]);
}

/**
 * Runs `setup` as the superuser outside every context, then `work` as `role` in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  work: (client: pg.Client) => Promise<T>,
  options: { role?: string; setup?: (client: pg.Client) => Promise<void> } = {},
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await options.setup?.(client);
      await client.query(`set local role ${options.role ?? 'app_rw'}`);
      await writeContext(client, hand);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** Runs `work` as the superuser outside every context, in one transaction that is rolled back. */
async function asSuperuser<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function changed(client: pg.Client, text: string, values: unknown[] = []): Promise<number> {
  return (await client.query(text, values)).rowCount ?? 0;
}

async function idsOf(client: pg.Client, text: string, values: unknown[] = []): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(text, values);
  return rows.map((row) => row.id).sort();
}

const TASKS = `select id::text as id from task`;
const NORTH_TASKS = [PRINT, CRAFTS, GAMES, HALL, SONGS].sort();

const NEW_TASK = `insert into task (team_id, season_id, title) values ($1, $2, 'An invented task') returning id`;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
});

describe('a tasks.manage context reads and writes the tasks of its season reach or its named teams', () => {
  test(
    'a season reach gives every task of the season, a named team only its own',
    async () => {
      const season = await inContext(SEASON_MANAGER, async (client) => ({
        ids: await idsOf(client, TASKS),
        riverside: await changed(
          client,
          `update task set title = 'An invented title' where id = $1`,
          [FORMS],
        ),
        made: await changed(client, NEW_TASK, [TEAM_RIVERSIDE, SUMMER_CAMPS]),
      }));
      expect(season.ids).toEqual([...NORTH_TASKS, FORMS].sort());
      expect(season.riverside).toBe(1);
      expect(season.made).toBe(1);

      const team = await inContext(NORTH_MANAGER, async (client) => ({
        ids: await idsOf(client, TASKS),
        riverside: await changed(
          client,
          `update task set title = 'An invented title' where id = $1`,
          [FORMS],
        ),
        own: await changed(client, `update task set title = 'An invented title' where id = $1`, [
          PRINT,
        ]),
        madeNorth: await changed(client, NEW_TASK, [TEAM_NORTH, SUMMER_CAMPS]),
        madeRiverside: await refusalOf(client.query(NEW_TASK, [TEAM_RIVERSIDE, SUMMER_CAMPS])),
      }));
      expect(team.ids).toEqual(NORTH_TASKS);
      expect(team.riverside).toBe(0);
      expect(team.own).toBe(1);
      expect(team.madeNorth).toBe(1);
      expect(team.madeRiverside).toMatchObject({ code: '42501' });
    },
    LONG_TIMEOUT,
  );

  test(
    'a context made for another purpose reads and writes none, whatever team it names',
    async () => {
      const other = {
        person: IRIS,
        purpose: 'teams.read',
        seasons: [SUMMER_CAMPS],
        teams: [TEAM_NORTH],
      };
      const result = await inContext(other, async (client) => ({
        ids: await idsOf(client, TASKS),
        write: await changed(client, `update task set title = 'An invented title' where id = $1`, [
          PRINT,
        ]),
        made: await refusalOf(client.query(NEW_TASK, [TEAM_NORTH, SUMMER_CAMPS])),
      }));
      expect(result.ids).toEqual([]);
      expect(result.write).toBe(0);
      expect(result.made).toMatchObject({ code: '42501' });
      const nameless = await inContext(
        { person: IRIS, purpose: 'tasks.manage', teams: [TEAM_HILL] },
        (client) => idsOf(client, TASKS),
      );
      expect(nameless).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('a member reads every task of their published team in their own context', () => {
  test(
    'a member reads their team and nothing of another; nothing once the teams are closed',
    async () => {
      const nadia = await inContext({ person: NADIA }, async (client) => ({
        ids: await idsOf(client, TASKS),
        items: await idsOf(client, `select id::text as id from task_check_item`),
      }));
      expect(nadia.ids).toEqual(NORTH_TASKS);
      expect(nadia.items).toHaveLength(5);
      const sara = await inContext({ person: SARA }, (client) => idsOf(client, TASKS));
      expect(sara).toEqual([FORMS]);

      const after = await inContext({ person: NADIA }, (client) => idsOf(client, TASKS), {
        setup: closeTeams,
      });
      expect(after).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('an assignee changes the state of their task and nothing else', () => {
  test(
    'the state moves; the title, the description and the due date are refused; a manager changes them',
    async () => {
      const result = await inContext({ person: NADIA }, async (client) => {
        const state = await changed(client, `update task set state = 'doing' where id = $1`, [
          GAMES,
        ]);
        const columns: Record<string, Refusal | null> = {};
        for (const set of [
          `title = 'An invented title'`,
          `description = 'An invented line'`,
          `due_on = current_date + 30`,
        ]) {
          columns[set] = await refusalOf(
            client.query(`update task set ${set} where id = $1`, [GAMES]),
          );
          await client.query('rollback');
          await client.query('begin');
          await client.query(`set local role app_rw`);
          await writeContext(client, { person: NADIA });
        }
        const notHers = await changed(client, `update task set state = 'doing' where id = $1`, [
          SONGS,
        ]);
        return { state, columns, notHers };
      });
      expect(result.state).toBe(1);
      for (const refusal of Object.values(result.columns)) {
        expect(refusal).toEqual({ code: '23514', constraint: 'task_assignee_only' });
      }
      expect(result.notHers).toBe(0);

      const manager = await inContext(SEASON_MANAGER, (client) =>
        changed(
          client,
          `update task set title = 'An invented title', description = 'An invented line',
                  due_on = current_date + 30 where id = $1`,
          [GAMES],
        ),
      );
      expect(manager).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('an assignee is a member of the task team, and nothing of an archived season changes', () => {
  const ASSIGN = `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`;
  const RETITLE = `update task set title = 'An invented title' where id = $1`;
  const RELABEL = `update task_check_item set label = 'An invented line' where id = $1`;

  test(
    'a member of another team is refused as assignee, a member of the team passes',
    async () => {
      const refused = await inContext(SEASON_MANAGER, (client) =>
        refusalOf(client.query(ASSIGN, [GAMES, TEAM_NORTH, SARA])),
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_assignee_member' });
      const passed = await inContext(SEASON_MANAGER, (client) =>
        changed(client, ASSIGN, [GAMES, TEAM_NORTH, HELPER]),
      );
      expect(passed).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a task of an archived season is not changed by a manager; the same change passes before the archive',
    async () => {
      expect(await inContext(SEASON_MANAGER, (client) => changed(client, RETITLE, [GAMES]))).toBe(
        1,
      );
      const refused = await inContext(
        SEASON_MANAGER,
        (client) => refusalOf(client.query(RETITLE, [GAMES])),
        { setup: archive },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignee is not given to a task of an archived season; the same insert passes before the archive',
    async () => {
      expect(
        await inContext(SEASON_MANAGER, (client) =>
          changed(client, ASSIGN, [GAMES, TEAM_NORTH, HELPER]),
        ),
      ).toBe(1);
      const refused = await inContext(
        SEASON_MANAGER,
        (client) => refusalOf(client.query(ASSIGN, [GAMES, TEAM_NORTH, HELPER])),
        { setup: archive },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
    },
    LONG_TIMEOUT,
  );

  test(
    'an item of an archived season is not changed by a manager; the same change passes before the archive',
    async () => {
      expect(
        await inContext(SEASON_MANAGER, (client) => changed(client, RELABEL, [ITEM_GAMES_ONE])),
      ).toBe(1);
      const refused = await inContext(
        SEASON_MANAGER,
        (client) => refusalOf(client.query(RELABEL, [ITEM_GAMES_ONE])),
        { setup: archive },
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_archived' });
    },
    LONG_TIMEOUT,
  );
});

describe('an assignee ticks or unticks items of their own task only', () => {
  const TICK = `update task_check_item set done = true where id = $1`;
  const UNTICK = `update task_check_item set done = false where id = $1`;

  test(
    'an assignee ticks and unticks; someone not assigned does neither',
    async () => {
      const nadia = await inContext({ person: NADIA }, async (client) => {
        const ticked = await changed(client, TICK, [ITEM_GAMES_ONE]);
        const { rows } = await client.query<{ by: string }>(
          `select done_by::text as by from task_check_item where id = $1`,
          [ITEM_GAMES_ONE],
        );
        const unticked = await changed(client, UNTICK, [ITEM_GAMES_ONE]);
        return { ticked, by: rows[0]?.by, unticked };
      });
      expect(nadia).toEqual({ ticked: 1, by: NADIA, unticked: 1 });

      // Iris is a member of the team and is assigned to neither task with items.
      const iris = await inContext({ person: IRIS }, async (client) => ({
        tick: await changed(client, TICK, [ITEM_GAMES_ONE]),
        untick: await changed(client, UNTICK, [ITEM_PRINT_ONE]),
      }));
      expect(iris).toEqual({ tick: 0, untick: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    'an assignee does not rename an item; a manager does',
    async () => {
      const refused = await inContext({ person: NADIA }, (client) =>
        refusalOf(
          client.query(`update task_check_item set label = 'An invented line' where id = $1`, [
            ITEM_GAMES_ONE,
          ]),
        ),
      );
      expect(refused).toEqual({ code: '23514', constraint: 'task_assignee_only' });
      const manager = await inContext(SEASON_MANAGER, (client) =>
        changed(client, `update task_check_item set label = 'An invented line' where id = $1`, [
          ITEM_GAMES_ONE,
        ]),
      );
      expect(manager).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('task_assigned goes to the assigned person unless they assigned themselves, once the teams are published', () => {
  const ASSIGN = `insert into task_assignee (task_id, team_id, person_id) values ($1, $2, $3)`;
  const TOLD = `select person_id::text as id from notification where kind = 'task_assigned' and subject_id = $1`;

  /** Assigns as `hand`, then reads, as the superuser, whom `task_assigned` told about the task. */
  function told(hand: Hand, person: string, setup?: (client: pg.Client) => Promise<void>) {
    return inContext(
      hand,
      async (client) => {
        await client.query(ASSIGN, [GAMES, TEAM_NORTH, person]);
        await client.query('reset role');
        return idsOf(client, TOLD, [GAMES]);
      },
      setup === undefined ? {} : { setup },
    );
  }

  test(
    'a manager assigning another tells them; assigning oneself tells nobody',
    async () => {
      expect(await told(SEASON_MANAGER, HELPER)).toEqual([HELPER]);
      expect(await told(NORTH_MANAGER, IRIS)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a task of a team that is a secret is given to nobody, so nobody is told (docs/slices/P1-24.md, rule 5)',
    async () => {
      expect(await refusalOf(told(SEASON_MANAGER, HELPER, closeTeams))).toMatchObject({
        code: '42501',
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a member who leaves or moves team loses the assignments of the old team', () => {
  const ASSIGNED = `select person_id::text as id from task_assignee where task_id = $1`;

  test(
    'a member who is removed or moved to another team loses them; a change of function keeps them',
    async () => {
      const kept = await asSuperuser(async (client) => {
        await client.query(`update team_member set function = 'other' where person_id = $1`, [
          TOMAS,
        ]);
        return idsOf(client, ASSIGNED, [PRINT]);
      });
      expect(kept).toEqual([NADIA, TOMAS].sort());

      const removed = await asSuperuser(async (client) => {
        await client.query(`delete from team_member where person_id = $1`, [TOMAS]);
        return idsOf(client, ASSIGNED, [PRINT]);
      });
      expect(removed).toEqual([NADIA]);

      const moved = await asSuperuser(async (client) => {
        await client.query(`update team_member set team_id = $2 where person_id = $1`, [
          TOMAS,
          TEAM_HILL,
        ]);
        return idsOf(client, ASSIGNED, [PRINT]);
      });
      expect(moved).toEqual([NADIA]);
    },
    LONG_TIMEOUT,
  );
});

describe('task_due_notices tells each assignee once per due date', () => {
  const COUNT = `select count(*)::integer as n from notification where kind = 'task_due'`;

  /** The due dates the questions need, written as the superuser: the seed counts its own from the day it ran. */
  async function dated(client: pg.Client): Promise<void> {
    await client.query(`update task set due_on = current_date where id = $1`, [PRINT]);
    await client.query(`update task set due_on = current_date - 3 where id = $1`, [CRAFTS]);
    await client.query(`update task set due_on = current_date + 5 where id = $1`, [GAMES]);
    await client.query(`update task set due_on = current_date + 2 where id = $1`, [FORMS]);
  }

  async function run(client: pg.Client): Promise<{ told: number; notices: number }> {
    const before = (await client.query<{ n: number }>(COUNT)).rows[0]?.n ?? 0;
    await client.query('set local role worker_rw');
    const { rows } = await client.query<{ told: number }>(`select task_due_notices() as told`);
    await client.query('reset role');
    const after = (await client.query<{ n: number }>(COUNT)).rows[0]?.n ?? 0;
    return { told: rows[0]?.told ?? 0, notices: after - before };
  }

  /** Writes as the superuser in the middle of a question, then gives the job its context again. */
  async function editing(client: pg.Client, text: string, values: unknown[] = []): Promise<void> {
    await client.query(`select set_config('platform.at', '', true)`);
    await client.query(text, values);
    await writeContext(client, { system: 'reminders' });
  }

  test(
    'from the day before; once; again for a changed date',
    async () => {
      const result = await inContext(
        { system: 'reminders' },
        async (client) => {
          const first = await run(client);
          const second = await run(client);
          await editing(client, `update task set due_on = current_date + 1 where id = $1`, [FORMS]);
          const dayBefore = await run(client);
          await editing(client, `update task set due_on = current_date - 1 where id = $1`, [PRINT]);
          const changedDate = await run(client);
          return { first, second, dayBefore, changedDate };
        },
        { setup: dated, role: 'worker_rw' },
      );
      // The task due today (two assignees) and the one overdue (one); the ones due in two and five days wait.
      expect(result.first).toEqual({ told: 3, notices: 3 });
      expect(result.second).toEqual({ told: 0, notices: 0 });
      expect(result.dayBefore).toEqual({ told: 1, notices: 1 });
      expect(result.changedDate).toEqual({ told: 2, notices: 2 });
    },
    LONG_TIMEOUT,
  );

  test(
    'a done task, a season whose teams are closed and an archived season tell nobody',
    async () => {
      const done = await inContext({ system: 'reminders' }, (client) => run(client), {
        setup: async (client) => {
          await dated(client);
          await client.query(`update task set state = 'done' where id = $1`, [PRINT]);
        },
        role: 'worker_rw',
      });
      // Only the overdue task of Iris remains once the task due today is done.
      expect(done).toEqual({ told: 1, notices: 1 });
      const closed = await inContext({ system: 'reminders' }, (client) => run(client), {
        setup: async (client) => {
          await dated(client);
          await closeTeams(client);
        },
        role: 'worker_rw',
      });
      expect(closed).toEqual({ told: 0, notices: 0 });
      const archived = await inContext({ system: 'reminders' }, (client) => run(client), {
        setup: async (client) => {
          await dated(client);
          await archive(client);
        },
        role: 'worker_rw',
      });
      expect(archived).toEqual({ told: 0, notices: 0 });
    },
    LONG_TIMEOUT,
  );
});
