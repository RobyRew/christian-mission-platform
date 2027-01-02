/**
 * The work that failed and "Try again" on the page of the server (docs/slices/P1-23.md, section 5;
 * src/components/server/failed.ts; packages/db/migrations/0104_failed_work.sql), against a database of this file's own:
 * what is named and what is left out, who may have it tried again and what becomes of the job, and the record of it.
 * The jobs are written through the superuser; the actors are those of the access harness.
 */
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import type { Actor } from '@platform/core/access/authorize';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import {
  FAILED_WORK_MS,
  readFailedWork,
  retryFailedWork,
} from '../src/components/server/failed.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 90_000;
const DAY = 86_400_000;

function persona(name: string): Actor {
  const found = PERSONAS.find((each) => each.name === name);
  const actor = found === undefined ? undefined : actorOf(found);
  if (actor === undefined) throw new Error(`The harness has no ${name}`);
  return actor;
}
const admin = persona('system admin');
const director = persona('director');

let database: MigratedDatabase;
let app: pg.Pool;

async function superuser(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(database.urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  app = createPool(database.urls.app, 4);
  for (const actor of [admin, director]) {
    await superuser(
      `insert into person (id, given_name, family_name, source) values ($1, 'Staff', 'Example', 'staff')`,
      [actor.person],
    );
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await superuser('delete from job');
});

/** A job as the queue leaves it, `ago` milliseconds after it ended when it did. */
async function job(
  kind: string,
  state: 'pending' | 'dead' | 'done',
  over: { payload?: object; ago?: number; key?: string; error?: string } = {},
): Promise<string> {
  const { rows } = await superuser(
    `with made as (
       select set_config('platform.at', now()::text, true), set_config('platform.system', 'digest', true)
     )
     insert into job (kind, payload, state, attempts, max_attempts, dedupe_key, last_error, finished_at)
     select $1, $2::jsonb, $3, case when $3 = 'pending' then 0 else 5 end, 5, $4, $5,
            case when $3 = 'pending' then null
                 else now() - make_interval(secs => $6::double precision / 1000) end
       from made
     returning id::text as id`,
    [
      kind,
      JSON.stringify(over.payload ?? {}),
      state,
      over.key ?? null,
      over.error ?? null,
      over.ago ?? 60_000,
    ],
  );
  return (rows as { id: string }[])[0]?.id ?? '';
}

const failed = () =>
  asStaff(app, admin, 'system.manage', (client) => readFailedWork(client, new Date()));
const retry = (kind: string, actor = admin) =>
  asStaff(app, actor, 'system.manage', (client) => retryFailedWork(client, kind, new Date()));
const states = async () =>
  (await superuser('select id::text as id, state, attempts from job order by id')).rows as {
    id: string;
    state: string;
    attempts: number;
  }[];

describe('the work that failed', () => {
  test('is named by kind, with its number and its latest error', async () => {
    await job('erasure', 'dead', { payload: { n: 1 }, error: 'PgError:57014', ago: 3 * DAY });
    await job('erasure', 'dead', { payload: { n: 2 }, error: 'FileError', ago: DAY });
    await job('fx-rates', 'dead', { error: 'TypeError', ago: 2 * DAY });
    await job('digest-done', 'done');
    expect(await failed()).toEqual([
      { kind: 'erasure', count: 2, latest: expect.any(Date) as Date, code: 'FileError' },
      { kind: 'fx-rates', count: 1, latest: expect.any(Date) as Date, code: 'TypeError' },
    ]);
  });

  test.each(['done', 'pending'] as const)(
    'is not named once the same work was queued again and is %s',
    async (state) => {
      await job('fx-rates', 'dead', { error: 'TypeError' });
      await job('fx-rates', state);
      expect(await failed()).toEqual([]);
    },
  );

  test('is named once when it failed in every slot, and stays named beside another payload', async () => {
    await job('fx-rates', 'dead', { ago: 2 * DAY });
    await job('fx-rates', 'dead', { ago: DAY });
    await job('erasure', 'dead', { payload: { n: 1 } });
    await job('erasure', 'done', { payload: { n: 2 } });
    expect((await failed()).map(({ kind, count }) => [kind, count])).toEqual([
      ['erasure', 1],
      ['fx-rates', 1],
    ]);
  });

  test('is named for a week', async () => {
    await job('erasure', 'dead', { ago: FAILED_WORK_MS + 60_000 });
    expect(await failed()).toEqual([]);
  });
});

describe('"Try again"', () => {
  test('puts the failed work of that kind back among what waits, for the actor it had, and is recorded', async () => {
    const first = await job('receipt-reading', 'dead', { payload: { n: 1 }, error: 'FileError' });
    const second = await job('receipt-reading', 'dead', { payload: { n: 2 }, error: 'FileError' });
    const other = await job('fx-rates', 'dead');
    expect(await retry('receipt-reading')).toBe(2);
    expect(await states()).toEqual([
      { id: first, state: 'pending', attempts: 0 },
      { id: second, state: 'pending', attempts: 0 },
      { id: other, state: 'dead', attempts: 5 },
    ]);
    const { rows } = await superuser('select actor_system, last_error from job where id = $1', [
      first,
    ]);
    expect(rows).toEqual([{ actor_system: 'digest', last_error: null }]);
    const recorded = await superuser(
      `select actor_person::text as person, entity, entity_id from audit_event where action = 'job.retry'`,
    );
    expect(recorded.rows).toEqual([
      { person: admin.person, entity: 'job', entity_id: 'receipt_reading' },
    ]);
    expect(await failed()).toEqual([expect.objectContaining({ kind: 'fx-rates' })]);
  });

  test('puts a thousand back at once, the oldest first, and the rest the next time', async () => {
    await superuser(
      `with made as (
         select set_config('platform.at', now()::text, true), set_config('platform.system', 'digest', true)
       )
       insert into job (kind, payload, state, attempts, max_attempts, finished_at)
       select 'erasure', jsonb_build_object('n', n), 'dead', 5, 5, now() - interval '1 minute'
         from made, generate_series(1, 1003) n
        order by n`,
    );
    expect(await retry('erasure')).toBe(1000);
    const left = await superuser(
      `select (payload->>'n')::integer as n from job where state = 'dead' order by n`,
    );
    expect(left.rows).toEqual([{ n: 1001 }, { n: 1002 }, { n: 1003 }]);
    expect(await failed()).toMatchObject([{ kind: 'erasure', count: 3 }]);
    expect(await retry('erasure')).toBe(3);
    expect(await failed()).toEqual([]);
  });

  test('changes nothing when it went through meanwhile, and records nothing', async () => {
    await job('fx-rates', 'dead');
    await job('fx-rates', 'done');
    const before = await superuser('select count(*) from audit_event');
    expect(await retry('fx-rates')).toBe(0);
    expect((await superuser('select count(*) from audit_event')).rows).toEqual(before.rows);
  });

  test('leaves a job whose key another one waits under', async () => {
    const dead = await job('page-schedule', 'dead', { payload: { n: 1 }, key: 'slot-1' });
    await job('page-schedule', 'pending', { payload: { n: 2 }, key: 'slot-1' });
    expect(await retry('page-schedule')).toBe(0);
    expect((await states())[0]).toMatchObject({ id: dead, state: 'dead' });
  });

  test('is refused by the database to whoever does not keep the server', async () => {
    const dead = await job('fx-rates', 'dead');
    const bare = {
      actor: {
        person: director.person,
        purpose: 'seasons.manage',
        permissions: ['seasons.manage'],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    await expect(
      withContext(app, bare, (client) => client.query('select retry_jobs($1::bigint[])', [[dead]])),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await states()).toMatchObject([{ state: 'dead' }]);
  });

  test('may be asked by the application alone', async () => {
    const worker = createPool(database.urls.worker, 1);
    try {
      await expect(worker.query(`select retry_jobs('{}')`)).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await worker.end();
    }
  });
});
