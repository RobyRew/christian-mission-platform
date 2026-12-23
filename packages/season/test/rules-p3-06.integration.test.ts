/**
 * The rules of packages/season/src/sync (docs/hardening.md, "P3-06 — offline writing") that need a database:
 * a key run once (`synced`), the history (`listSyncWrites`) and the copy of a person's tasks
 * (`listKeptTasks`). Each runs on a seeded database of its own, with rows written as the superuser, and the
 * question asked as the service asks it: as `app_rw` in the person's own context. Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { FinanceError } from '../src/finance/errors.ts';
import type { SyncFields } from '../src/sync/input.ts';
import { listKeptTasks } from '../src/sync/kept.ts';
import { listSyncWrites, synced } from '../src/sync/writes.ts';
import { TaskError } from '../src/tasks/errors.ts';

const LONG_TIMEOUT = 60_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';

let database: MigratedDatabase;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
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

/** The person's own context, or the one a write of a purpose runs in. */
function ownContext(person: string, purpose?: string): Context {
  return {
    actor: {
      person,
      purpose,
      permissions: purpose === undefined ? [] : [purpose],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

function asPerson<T>(
  person: string,
  work: (client: Parameters<typeof synced>[0]) => Promise<T>,
  purpose?: string,
) {
  return withClient(database.urls.app, (client: Client) =>
    withContext(client, ownContext(person, purpose), (inner) => work(inner)),
  );
}

function fieldsOf(key: string): SyncFields {
  return { key, madeAt: new Date(), label: 'An invented line', queued: true };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('synced runs a write once per key and remembers its outcome', () => {
  const ana = seeded('Ana');
  const sam = seeded('Sam');
  const key = (last: string) => `aaaaaaaa-aaaa-4aaa-8aaa-${last.padStart(12, '0')}`;

  function run(
    person: string,
    id: string,
    work: () => Promise<string>,
    kind: 'task' | 'expense' = 'task',
  ) {
    return asPerson(
      person,
      (client) =>
        synced(client, {
          fields: fieldsOf(id),
          kind,
          work,
          linkOf: (value) => `/portal/tasks/${value}`,
        }),
      kind === 'expense' ? 'expenses.enter' : undefined,
    );
  }

  test('a second arrival of a done key runs nothing and answers the remembered outcome', async () => {
    let runs = 0;
    const work = () => {
      runs += 1;
      return Promise.resolve('first');
    };
    const first = await run(ana, key('1'), work);
    expect(first).toEqual({ state: 'done', value: 'first' });
    const second = await run(ana, key('1'), work);
    expect(second).toEqual({
      state: 'seen',
      outcome: { outcome: 'done', link: '/portal/tasks/first' },
    });
    expect(runs).toBe(1);
    const rows = await adminRows<{ n: number }>(
      'select count(*)::integer as n from sync_write where key = $1',
      [key('1')],
    );
    expect(rows[0]?.n).toBe(1);
  });

  test('the same key from another person is a key of its own and runs', async () => {
    let runs = 0;
    const work = () => {
      runs += 1;
      return Promise.resolve('bySam');
    };
    const result = await run(sam, key('1'), work);
    expect(result.state).toBe('done');
    expect(runs).toBe(1);
  });

  test('a refusal of the rules is remembered as <subject>.<code> and answers the same when sent again', async () => {
    let runs = 0;
    const work = () => {
      runs += 1;
      return Promise.reject(new TaskError('stale'));
    };
    const first = await run(ana, key('2'), work);
    expect(first.state).toBe('refused');
    if (first.state === 'refused') expect(first.reason).toBe('tasks.stale');
    const second = await run(ana, key('2'), work);
    expect(second).toEqual({
      state: 'seen',
      outcome: { outcome: 'refused', reason: 'tasks.stale' },
    });
    expect(runs).toBe(1);
    const [row] = await adminRows<{ outcome: string; reason: string; link: string | null }>(
      'select outcome, reason, link from sync_write where key = $1',
      [key('2')],
    );
    expect(row).toEqual({ outcome: 'refused', reason: 'tasks.stale', link: null });
  });

  test('a refusal of another subject carries its own subject in the reason', async () => {
    const result = await run(
      ana,
      key('3'),
      () => Promise.reject(new FinanceError('stale')),
      'expense',
    );
    expect(result.state).toBe('refused');
    if (result.state === 'refused') expect(result.reason).toBe('finance.stale');
  });

  test('what the write did before it was refused is rolled back to the savepoint', async () => {
    const outcome = await asPerson(ana, async (client) => {
      const result = await synced(client, {
        fields: fieldsOf(key('4')),
        kind: 'task',
        work: async () => {
          await client.query("select set_config('platform.sync_probe', 'written', true)");
          throw new TaskError('archived');
        },
        linkOf: () => null,
      });
      const { rows } = (await client.query(
        "select nullif(current_setting('platform.sync_probe', true), '') as probe",
      )) as { rows: { probe: string | null }[] };
      return { state: result.state, probe: rows[0]?.probe ?? null };
    });
    expect(outcome).toEqual({ state: 'refused', probe: null });
  });

  test('any other error is thrown on and nothing is remembered', async () => {
    await expect(
      run(ana, key('5'), () => Promise.reject(new Error('The disk is gone'))),
    ).rejects.toThrow('The disk is gone');
    const rows = await adminRows<{ n: number }>(
      'select count(*)::integer as n from sync_write where key = $1',
      [key('5')],
    );
    expect(rows[0]?.n).toBe(0);
    const again = await run(ana, key('5'), () => Promise.resolve('sentAgain'));
    expect(again.state).toBe('done');
  });
});

describe('listSyncWrites lists the queued rows of the last 30 days, refused first, at most 100', () => {
  const iris = '5eed0203-0001-4000-8000-000000000002';
  const vera = '5eed0203-0001-4000-8000-000000000004';

  function write(
    person: string,
    label: string,
    made: { age: string; queued: boolean; outcome: 'done' | 'refused' },
  ) {
    return admin(
      `insert into sync_write (person_id, key, kind, label, made_at, sent_at, queued, outcome, reason)
       values ($1, gen_random_uuid(), 'task', $2, now() - $3::interval, now() - $3::interval, $4, $5,
               case when $5 = 'refused' then 'tasks.invalid' end)`,
      [person, label, made.age, made.queued, made.outcome],
    );
  }

  beforeAll(async () => {
    await write(iris, 'done newest', { age: '1 hour', queued: true, outcome: 'done' });
    await write(iris, 'done older', { age: '5 days', queued: true, outcome: 'done' });
    await write(iris, 'refused old', { age: '29 days', queued: true, outcome: 'refused' });
    await write(iris, 'refused recent', { age: '2 days', queued: true, outcome: 'refused' });
    await write(iris, 'beyond thirty days', { age: '31 days', queued: true, outcome: 'refused' });
    await write(iris, 'sent at once', { age: '1 hour', queued: false, outcome: 'refused' });
    await write(vera, 'another person', { age: '1 hour', queued: true, outcome: 'refused' });
    await admin(
      `insert into sync_write (person_id, key, kind, label, made_at, sent_at, queued, outcome)
       select $1, gen_random_uuid(), 'task', 'bulk ' || n, now(), now() - (n || ' minutes')::interval, true, 'done'
         from generate_series(1, 105) as n`,
      [vera],
    );
  }, LONG_TIMEOUT);

  test('refused first, then the newest first, with the old, the immediate and the others’ left out', async () => {
    const rows = await asPerson(iris, (client) => listSyncWrites(client));
    expect(rows.map((row) => row.label)).toEqual([
      'refused recent',
      'refused old',
      'done newest',
      'done older',
    ]);
  });

  test('at most 100 rows come back, the refused one among them', async () => {
    const rows = await asPerson(vera, (client) => listSyncWrites(client));
    expect(rows).toHaveLength(100);
    expect(rows[0]?.label).toBe('another person');
    expect(rows[0]?.outcome).toBe('refused');
  });
});

describe('listKeptTasks returns only the person’s tasks of seasons not archived, done last, and reads no more than the copy needs', () => {
  const nadia = '5eed0203-0001-4000-8000-000000000001';
  const sara = '5eed0203-0001-4000-8000-000000000007';

  test('Nadia’s three tasks, the open ones first by due date, the done one last', async () => {
    const tasks = await asPerson(nadia, (client) => listKeptTasks(client, nadia));
    expect(tasks.map((task) => task.title)).toEqual([
      'Print the lesson sheets for week one',
      'Plan the games of the first day',
      'Confirm the hall with the host church',
    ]);
    expect(tasks.map((task) => task.state)).toEqual(['doing', 'todo', 'done']);
    expect(tasks[0]?.items).toHaveLength(3);
  });

  test('a task of someone else is not listed, and the control person has her own', async () => {
    const tasks = await asPerson(sara, (client) => listKeptTasks(client, sara));
    expect(tasks.map((task) => task.title)).toEqual(['Collect the signed registration forms']);
  });

  test('a task carries no description, assignee or file', async () => {
    const [task] = await asPerson(nadia, (client) => listKeptTasks(client, nadia));
    expect(Object.keys(task ?? {}).sort()).toEqual(
      [
        'dueOn',
        'dueToday',
        'id',
        'items',
        'overdue',
        'state',
        'team',
        'teamName',
        'title',
        'version',
      ].sort(),
    );
  });

  test('the tasks of an archived season are not listed', async () => {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query('alter table season disable trigger user');
      await client.query("update season set state = 'archived', featured = false where id = $1", [
        SUMMER_CAMPS,
      ]);
      await client.query('alter table season enable trigger user');
      await client.query('commit');
    });
    const tasks = await asPerson(nadia, (client) => listKeptTasks(client, nadia));
    expect(tasks).toEqual([]);
  });
});
