/**
 * The rules of packages/season/src/tasks/tasks.ts (docs/hardening.md, "P3-05 — tasks") that need a database:
 * a change carrying a stale version is refused, and a card marks a task overdue or due today by the
 * database's day (UTC) and only while the task is not done. The seed gives the featured season and the tasks
 * of its teams; the questions are asked as a Coordinator's `tasks.manage` context, as `withContext` writes it.
 * Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { TaskError } from '../src/tasks/errors.ts';
import { readId, readLabel, readState, readTaskValues, readVersion } from '../src/tasks/input.ts';
import { attachmentOf, listTasks, moveTask, saveTask, setAttachment } from '../src/tasks/tasks.ts';

const LONG_TIMEOUT = 60_000;
const ID = '5eed0305-0001-4000-8000-000000000001';

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const SARA = '5eed0203-0001-4000-8000-000000000007';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const CRAFTS = '5eed0305-0001-4000-8000-000000000002';
const GAMES = '5eed0305-0001-4000-8000-000000000003';
const HALL = '5eed0305-0001-4000-8000-000000000004';
const SONGS = '5eed0305-0001-4000-8000-000000000005';

let database: MigratedDatabase;

const MANAGER: Context = {
  actor: {
    person: SAM,
    purpose: 'tasks.manage',
    permissions: [],
    regions: [],
    seasons: [SUMMER_CAMPS],
    teams: [],
  },
};

function asManager<T>(work: (client: Parameters<typeof listTasks>[0]) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, MANAGER, (inner) => work(inner)),
  );
}

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function refusalCode(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return error instanceof TaskError ? error.code : 'other';
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('a change carrying a stale version is refused', () => {
  const values = { title: 'An invented title', description: null, dueOn: null };

  test(
    'a save at the version read passes, a second at that version is stale and changes nothing',
    async () => {
      const [before] = await adminRows<{ version: number }>(
        `select version from task where id = $1`,
        [SONGS],
      );
      const read = before?.version ?? 0;
      await asManager((client) => saveTask(client, { id: SONGS, expected: read, values }));
      const stale = await refusalCode(
        asManager((client) =>
          saveTask(client, {
            id: SONGS,
            expected: read,
            values: { ...values, title: 'Another invented title' },
          }),
        ),
      );
      expect(stale).toBe('stale');
      const [after] = await adminRows<{ version: number; title: string }>(
        `select version, title from task where id = $1`,
        [SONGS],
      );
      expect(after).toEqual({ version: read + 1, title: 'An invented title' });
    },
    LONG_TIMEOUT,
  );

  test(
    'a move at the version read passes, a second at that version is stale and the state stays',
    async () => {
      const [before] = await adminRows<{ version: number }>(
        `select version from task where id = $1`,
        [GAMES],
      );
      const read = before?.version ?? 0;
      await asManager((client) => moveTask(client, { id: GAMES, expected: read, state: 'doing' }));
      const stale = await refusalCode(
        asManager((client) => moveTask(client, { id: GAMES, expected: read, state: 'done' })),
      );
      expect(stale).toBe('stale');
      const [after] = await adminRows<{ state: string }>(`select state from task where id = $1`, [
        GAMES,
      ]);
      expect(after?.state).toBe('doing');
    },
    LONG_TIMEOUT,
  );

  test(
    'a task that is not there is not_found, not stale',
    async () => {
      const code = await refusalCode(
        asManager((client) =>
          moveTask(client, {
            id: '5eed0305-0001-4000-8000-0000000000ff',
            expected: 1,
            state: 'doing',
          }),
        ),
      );
      expect(code).toBe('not_found');
    },
    LONG_TIMEOUT,
  );
});

describe('overdue is due before today and not done; due today is today and not done', () => {
  test(
    'the card marks by the day where the season is, and a done task carries neither mark',
    async () => {
      await admin(
        `update task set state = 'todo', due_on = (now() at time zone 'Europe/Bucharest')::date - 1 where id = $1`,
        [PRINT],
      );
      await admin(
        `update task set state = 'todo', due_on = (now() at time zone 'Europe/Bucharest')::date where id = $1`,
        [CRAFTS],
      );
      await admin(
        `update task set state = 'todo', due_on = (now() at time zone 'Europe/Bucharest')::date + 1 where id = $1`,
        [GAMES],
      );
      // Done tasks, one due before today and one due today.
      await admin(
        `update task set due_on = (now() at time zone 'Europe/Bucharest')::date - 1 where id = $1`,
        [HALL],
      );
      await admin(
        `update task set state = 'done', due_on = (now() at time zone 'Europe/Bucharest')::date where id = $1`,
        [SONGS],
      );
      const cards = await asManager((client) =>
        listTasks(client, { season: SUMMER_CAMPS }, undefined),
      );
      const marks = (id: string) => {
        const card = cards.find((each) => each.id === id);
        return card === undefined ? null : { overdue: card.overdue, dueToday: card.dueToday };
      };
      expect(marks(PRINT)).toEqual({ overdue: true, dueToday: false });
      expect(marks(CRAFTS)).toEqual({ overdue: false, dueToday: true });
      expect(marks(GAMES)).toEqual({ overdue: false, dueToday: false });
      expect(marks(HALL)).toEqual({ overdue: false, dueToday: false });
      expect(marks(SONGS)).toEqual({ overdue: false, dueToday: false });
    },
    LONG_TIMEOUT,
  );
});

function asPerson<T>(
  person: string,
  work: (client: Parameters<typeof listTasks>[0]) => Promise<T>,
  purpose?: string,
): Promise<T> {
  const context: Context = {
    actor: {
      person,
      purpose,
      permissions: [],
      regions: [],
      seasons: purpose === undefined ? [] : [SUMMER_CAMPS],
      teams: [],
    },
  };
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, context, (inner) => work(inner)),
  );
}

describe('replacing or removing a task file gives the old file, for the caller to discard', () => {
  const FIRST = '5eed0305-00a0-4000-8000-000000000001';
  const SECOND = '5eed0305-00a0-4000-8000-000000000002';

  test(
    'a first file gives nothing, a replacement the first, a removal the second, the same file nothing',
    async () => {
      for (const id of [FIRST, SECOND]) {
        await admin(
          `insert into media_asset (id, kind, content_type, hash, byte_size, state)
           values ($1, 'pdf', 'application/pdf', repeat('a', 64), 10, 'ready')`,
          [id],
        );
      }
      const set = (asset: string | null) =>
        asManager((client) => setAttachment(client, { id: CRAFTS, asset, name: 'plan.pdf' }));
      expect(await set(FIRST)).toBeNull();
      expect(await set(FIRST)).toBeNull();
      expect(await set(SECOND)).toBe(FIRST);
      expect(await set(null)).toBe(SECOND);
      const [row] = await adminRows<{
        attachment_id: string | null;
        attachment_name: string | null;
      }>(`select attachment_id, attachment_name from task where id = $1`, [CRAFTS]);
      expect(row).toEqual({ attachment_id: null, attachment_name: null });
    },
    LONG_TIMEOUT,
  );
});

describe("a task's file is read only by someone who can read the task", () => {
  const FILE = '5eed0305-00a0-4000-8000-000000000003';

  test(
    'a member of the team and a manager read it; a member of another team and a context of another purpose do not',
    async () => {
      await admin(
        `insert into media_asset (id, kind, content_type, hash, byte_size, state)
         values ($1, 'pdf', 'application/pdf', repeat('b', 64), 10, 'ready')`,
        [FILE],
      );
      await admin(
        `update task set attachment_id = $2, attachment_name = 'plan.pdf' where id = $1`,
        [PRINT, FILE],
      );
      const expected = { id: FILE, name: 'plan.pdf', contentType: 'application/pdf' };
      expect(await asPerson(NADIA, (client) => attachmentOf(client, PRINT))).toEqual(expected);
      expect(await asManager((client) => attachmentOf(client, PRINT))).toEqual(expected);
      expect(await asPerson(SARA, (client) => attachmentOf(client, PRINT))).toBeNull();
      expect(await asPerson(SAM, (client) => attachmentOf(client, PRINT), 'teams.read')).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

// docs/hardening.md, "P3-05 — tasks": the inputs of packages/season/src/tasks/input.ts, each read beside one
// that goes through. A refusal is a TaskError('invalid') naming the fields at fault.

function fieldsOf(work: () => unknown): string[] {
  try {
    work();
  } catch (error) {
    if (error instanceof TaskError && error.code === 'invalid') return error.fields ?? [];
    throw error;
  }
  throw new Error('The call was not refused');
}

describe('the title, description and due date of a task are refused by name', () => {
  const good = { title: 'An invented task', description: 'An invented line', dueOn: '2026-02-28' };

  test('a form that passes is read into its values', () => {
    expect(readTaskValues(good)).toEqual({
      title: 'An invented task',
      description: 'An invented line',
      dueOn: '2026-02-28',
    });
    expect(readTaskValues({ title: 'An invented task', description: '  ', dueOn: '' })).toEqual({
      title: 'An invented task',
      description: null,
      dueOn: null,
    });
  });

  test('a title is required and holds 200 code points at most', () => {
    expect(fieldsOf(() => readTaskValues({ ...good, title: '   ' }))).toEqual(['title']);
    expect(fieldsOf(() => readTaskValues({ ...good, title: 'a'.repeat(201) }))).toEqual(['title']);
    expect(fieldsOf(() => readTaskValues({ ...good, title: 'An\u0001invented' }))).toEqual([
      'title',
    ]);
    expect(readTaskValues({ ...good, title: 'a'.repeat(200) }).title).toHaveLength(200);
    // Two UTF-16 units each: counted in code points, 200 pass and 201 do not.
    expect(readTaskValues({ ...good, title: '\u{1F600}'.repeat(200) }).title).toBe(
      '\u{1F600}'.repeat(200),
    );
    expect(fieldsOf(() => readTaskValues({ ...good, title: '\u{1F600}'.repeat(201) }))).toEqual([
      'title',
    ]);
  });

  test('a description holds 4000 code points at most', () => {
    expect(fieldsOf(() => readTaskValues({ ...good, description: 'a'.repeat(4001) }))).toEqual([
      'description',
    ]);
    expect(readTaskValues({ ...good, description: 'a'.repeat(4000) }).description).toHaveLength(
      4000,
    );
  });

  test('a due date is a day of the calendar written YYYY-MM-DD', () => {
    for (const dueOn of ['2026-02-30', '2026/02/28', '28-02-2026', '2026-13-01', 'tomorrow']) {
      expect(fieldsOf(() => readTaskValues({ ...good, dueOn }))).toEqual(['dueOn']);
    }
    expect(readTaskValues({ ...good, dueOn: '2028-02-29' }).dueOn).toBe('2028-02-29');
  });

  test('every field at fault is named at once, in the order of the form', () => {
    expect(
      fieldsOf(() => readTaskValues({ title: '', description: 'a'.repeat(4001), dueOn: 'x' })),
    ).toEqual(['title', 'description', 'dueOn']);
  });
});

describe('the state, label, id and version inputs are refused by name', () => {
  test('a state is one of todo, doing and done', () => {
    for (const state of ['todo', 'doing', 'done'] as const) expect(readState(state)).toBe(state);
    expect(fieldsOf(() => readState('paused'))).toEqual(['state']);
    expect(fieldsOf(() => readState(null))).toEqual(['state']);
  });

  test('a label is required and holds 200 code points at most', () => {
    expect(readLabel('  An invented line ')).toBe('An invented line');
    expect(fieldsOf(() => readLabel(''))).toEqual(['label']);
    expect(fieldsOf(() => readLabel('a'.repeat(201)))).toEqual(['label']);
    expect(readLabel('a'.repeat(200))).toHaveLength(200);
  });

  test('an id is read in lower case and names its field when it is none', () => {
    expect(readId(ID.toUpperCase(), 'task')).toBe(ID);
    expect(fieldsOf(() => readId('not an id', 'task'))).toEqual(['task']);
    expect(fieldsOf(() => readId(undefined, 'item'))).toEqual(['item']);
  });

  test('a version is a positive whole number of at most nine digits, named expected', () => {
    expect(readVersion('1')).toBe(1);
    expect(readVersion('123456789')).toBe(123456789);
    for (const value of ['0', '-1', '1.5', '1234567890', 'abc', '', null]) {
      expect(fieldsOf(() => readVersion(value))).toEqual(['expected']);
    }
  });
});
