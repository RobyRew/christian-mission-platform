/**
 * The queue against a database (docs/slices/P0-09.md, acceptance tests 13 to 18, 26 to 29, and the database
 * side of 19 to 22): who a job belongs to, what each role may do with it, claiming, ending, schedules, the
 * purge and the table's own checks. The worker's loop is tested beside the worker.
 */
import { getTableColumns } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../src/classes.ts';
import { withClient } from '../src/client.ts';
import { type ActorContext, type Context, type Queryable, withContext } from '../src/context.ts';
import {
  type ClaimedJob,
  QueueError,
  claimJob,
  completeJob,
  defineJob,
  defineSchedule,
  enqueue,
  expireJobs,
  failJob,
  field,
  fireSchedule,
  jobPayload,
  purgeJobs,
} from '../src/queue.ts';
import { job, jobSchedule } from '../src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const ANA = '5eed0001-0000-4000-8000-000000000001';
const MARA = '5eed0001-0000-4000-8000-000000000002';

const PERSON_KIND = defineJob({
  kind: 'test-person',
  runsAs: 'person',
  payload: jobPayload({ n: field.int({ min: 0, max: 100 }).optional() }),
});
const DIGEST_KIND = defineJob({ kind: 'test-digest', runsAs: 'digest', payload: jobPayload({}) });
const TWICE_KIND = defineJob({
  kind: 'test-twice',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 2,
  leaseSeconds: 10,
});
const ONCE_KIND = defineJob({
  kind: 'test-once',
  runsAs: 'digest',
  payload: jobPayload({}),
  maxAttempts: 1,
  leaseSeconds: 10,
});
const SCHEDULED_KIND = defineJob({
  kind: 'test-scheduled',
  runsAs: 'reminders',
  payload: jobPayload({ n: field.int({ min: 0, max: 10 }) }),
});

let database: MigratedDatabase | undefined;
let workerPool: pg.Pool | undefined;
let appPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

beforeAll(async () => {
  database = await migratedDatabase();
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
}, LONG_TIMEOUT);

afterAll(async () => {
  await workerPool?.end();
  await appPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await withClient(db().urls.admin, async (client) => {
    await client.query('delete from job');
    await client.query('delete from job_schedule');
  });
});

function actorContext(
  person: string,
  permissions: readonly string[] = [],
): { actor: ActorContext } {
  return { actor: { person, permissions, regions: [], seasons: [], teams: [] } };
}

interface JobRow {
  id: string;
  kind: string;
  payload: unknown;
  actor_person: string | null;
  actor_system: string | null;
  state: string;
  run_at: Date;
  attempts: number;
  max_attempts: number;
  lease_seconds: number;
  locked_until: Date | null;
  dedupe_key: string | null;
  last_error: string | null;
  finished_at: Date | null;
}

async function jobs(): Promise<JobRow[]> {
  return withClient(
    db().urls.admin,
    async (client) => (await client.query<JobRow>('select * from job order by id')).rows,
  );
}

async function jobById(id: string): Promise<JobRow> {
  const row = (await jobs()).find((candidate) => candidate.id === id);
  if (row === undefined) throw new Error(`no job ${id}`);
  return row;
}

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

// Queues one job as the given context on the worker's pool; returns its id.
async function queue<P>(
  context: Context,
  kind: Parameters<typeof enqueue<P>>[1],
  payload: P,
  options?: Parameters<typeof enqueue<P>>[3],
): Promise<string> {
  const result = await withContext(worker(), context, (client) =>
    enqueue(client, kind, payload, options),
  );
  return result.id;
}

// The first column of the first row a statement gives, on a connection of its own.
async function scalar(text: string, values: unknown[] = []): Promise<unknown> {
  return withClient(db().urls.admin, async (client) => {
    const result = await client.query({ text, values, rowMode: 'array' });
    return (result.rows as unknown[][])[0]?.[0];
  });
}

async function ctxValue(client: Queryable, fn: 'ctx_system' | 'ctx_person'): Promise<string> {
  const result = (await client.query(`select public.${fn}() as value`)) as {
    rows: { value: unknown }[];
  };
  return String(result.rows[0]?.value);
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

// The code of the error a statement ends with, on a connection of its own; fails when it succeeds.
async function refusal(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<string | undefined> {
  const error = await rejection(withClient(url, (client) => client.query(text, values)));
  return codeOf(error);
}

async function claimed(kinds: readonly string[]): Promise<ClaimedJob> {
  const claim = await claimJob(worker(), kinds);
  if (claim === undefined) throw new Error('no job was claimed');
  return claim;
}

describe('enqueue and the actor of a job', () => {
  test('a person kind queued as Ana adds one pending job of hers and returns created', async () => {
    const result = await withContext(app(), actorContext(ANA), (client) =>
      enqueue(client, PERSON_KIND, { n: 1 }),
    );
    expect(result.created).toBe(true);
    expect(typeof result.id).toBe('string');
    const rows = await jobs();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.id,
      kind: 'test-person',
      payload: { n: 1 },
      actor_person: ANA,
      actor_system: null,
      state: 'pending',
      attempts: 0,
      max_attempts: 5,
      lease_seconds: 300,
      locked_until: null,
      finished_at: null,
      last_error: null,
    });
  });

  test('a system kind queued under its system context records the system and no person', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    expect(await jobById(id)).toMatchObject({ actor_person: null, actor_system: 'digest' });
  });

  test('the kind decides max_attempts and lease_seconds on the row', async () => {
    const id = await queue({ system: 'digest' }, TWICE_KIND, {});
    expect(await jobById(id)).toMatchObject({ max_attempts: 2, lease_seconds: 10 });
  });

  test('runAt sets when the job falls due', async () => {
    const runAt = new Date(Date.now() + 3_600_000);
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt });
    expect((await jobById(id)).run_at.getTime()).toBe(runAt.getTime());
  });
});

describe('a statement outside a context', () => {
  // A system context each service runs (0075: `ctx_system()` gives a value only to a session of a role that
  // runs it, and `digest` is the worker's alone).
  const OWN_SYSTEM = { app: 'idp-webhook', worker: 'digest' } as const;

  test.each(['app', 'worker'] as const)(
    '%s_rw cannot insert into job with no live context',
    async (which) => {
      const url = db().urls[which];
      // A positive control: the same statement inside a context is accepted.
      await withContext(
        which === 'app' ? app() : worker(),
        { system: OWN_SYSTEM[which] },
        (client) => client.query(`insert into job (kind) values ('control')`),
      );
      expect(await jobs()).toHaveLength(1);

      expect(await refusal(url, `insert into job (kind) values ('no-context')`)).toBe(
        CHECK_VIOLATION,
      );
      expect(await jobs()).toHaveLength(1);
    },
  );

  test.each(['app', 'worker'] as const)(
    '%s_rw cannot insert on a connection that holds a context left by an earlier transaction',
    async (which) => {
      await withClient(db().urls[which], async (client) => {
        await withContext(client, { system: OWN_SYSTEM[which] }, (inner) =>
          inner.query(`insert into job (kind) values ('inside')`),
        );
        const error = await rejection(client.query(`insert into job (kind) values ('after')`));
        expect(codeOf(error)).toBe(CHECK_VIOLATION);
      });
      expect((await jobs()).map((row) => row.kind)).toEqual(['inside']);
    },
  );

  test.each(['app', 'worker'] as const)('%s_rw cannot name the actor of a job', async (which) => {
    const pool = which === 'app' ? app() : worker();
    for (const column of ['actor_person', 'actor_system', 'state', 'attempts', 'id']) {
      const value =
        column === 'actor_person'
          ? `'${ANA}'`
          : column === 'id'
            ? '99'
            : column === 'attempts'
              ? '3'
              : `'digest'`;
      const error = await rejection(
        withContext(pool, { system: 'digest' }, (client) =>
          client.query(
            `insert into job (kind, ${column}) overriding system value values ('named', ${value})`,
          ),
        ),
      );
      expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    }
    expect(await jobs()).toHaveLength(0);
  });
});

describe('the context a job is queued under', () => {
  async function auditCount(): Promise<number> {
    return Number(await scalar('select count(*) from audit_event'));
  }

  async function auditWrite(client: Queryable): Promise<void> {
    await client.query(
      `insert into audit_event (action, entity, entity_id, fields) values ('update', 'person', 'p-1', '{given_name}')`,
    );
  }

  // Positive controls first, so that each refusal below is owed to the mismatch alone.
  test('the matching contexts queue', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {});
    await queue(actorContext(ANA), PERSON_KIND, {});
    expect(await jobs()).toHaveLength(2);
  });

  test.each([
    ['a person kind under a system context', { system: 'digest' }, PERSON_KIND],
    ['a system kind under a person context', actorContext(ANA), DIGEST_KIND],
    ['a system kind under another system context', { system: 'retention' }, DIGEST_KIND],
  ])('%s throws context and rolls the caller back', async (_name, context, kind) => {
    const before = await auditCount();
    const error = await rejection(
      withContext(worker(), context, async (client) => {
        await auditWrite(client);
        // The cases mix two kinds, so the payload type is named rather than taken from the first.
        await enqueue<unknown>(client, kind, {});
      }),
    );
    expect(error).toBeInstanceOf(QueueError);
    expect((error as QueueError).code).toBe('context');
    expect(await jobs()).toHaveLength(0);
    expect(await auditCount()).toBe(before);
  });

  test('queue() under another system context is refused', async () => {
    const error = await rejection(queue({ system: 'retention' }, DIGEST_KIND, {}));
    expect((error as QueueError).code).toBe('context');
  });
});

describe('dedupe keys', () => {
  test('a second enqueue while the first is pending returns the first; once it is done a third adds a row', async () => {
    const first = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k1' }),
    );
    expect(first.created).toBe(true);
    const second = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k1' }),
    );
    expect(second).toEqual({ id: first.id, created: false });
    expect(await jobs()).toHaveLength(1);

    await admin(`update job set state = 'done', finished_at = now() where id = $1`, [first.id]);
    const third = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k1' }),
    );
    expect(third.created).toBe(true);
    expect(third.id).not.toBe(first.id);
    expect(await jobs()).toHaveLength(2);
  });

  test('a running job holds its key, and a dead one frees it', async () => {
    const first = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k2' }),
    );
    await admin(
      `update job set state = 'running', locked_until = now() + interval '5 minutes', attempts = 1 where id = $1`,
      [first.id],
    );
    const while_running = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k2' }),
    );
    expect(while_running).toEqual({ id: first.id, created: false });

    await admin(
      `update job set state = 'dead', locked_until = null, finished_at = now() where id = $1`,
      [first.id],
    );
    const after = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'k2' }),
    );
    expect(after.created).toBe(true);
  });

  test('the same key on another kind, or another key on the same kind, is another job', async () => {
    const a = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'shared' }),
    );
    const b = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, TWICE_KIND, {}, { dedupeKey: 'shared' }),
    );
    const c = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, DIGEST_KIND, {}, { dedupeKey: 'other' }),
    );
    expect([a.created, b.created, c.created]).toEqual([true, true, true]);
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
  });

  test('a job with no key is never taken for a duplicate', async () => {
    const a = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const b = await queue({ system: 'digest' }, DIGEST_KIND, {});
    expect(a).not.toBe(b);
  });
});

describe('what each role may do with the tables', () => {
  test('web_ro can neither read nor insert into job or job_schedule', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {});
    const url = db().urls.web;
    expect(await refusal(url, 'select * from job')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, `insert into job (kind) values ('x')`)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, 'select * from job_schedule')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(
      await refusal(url, `insert into job_schedule (name, last_slot) values ('x', now())`),
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('app_rw reads job but cannot update or delete one, and has no right to job_schedule', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const url = db().urls.app;
    const read = await withClient(url, (client) => client.query('select id from job'));
    expect(read.rows.map((row: unknown) => (row as { id: string }).id)).toEqual([id]);
    expect(await refusal(url, `update job set state = 'done'`)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, `update job set attempts = 1`)).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, 'delete from job')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, 'select * from job_schedule')).toBe(INSUFFICIENT_PRIVILEGE);
    expect(
      await refusal(url, `insert into job_schedule (name, last_slot) values ('x', now())`),
    ).toBe(INSUFFICIENT_PRIVILEGE);
    expect(await refusal(url, `update job_schedule set last_slot = now()`)).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(await jobs()).toHaveLength(1);
  });

  test('worker_rw updates only the columns it is given', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {});
    const url = db().urls.worker;
    await withClient(url, (client) =>
      client.query(
        `update job set state = 'pending', run_at = now(), attempts = 0, last_error = null`,
      ),
    );
    for (const column of [
      'kind',
      'payload',
      'actor_person',
      'actor_system',
      'max_attempts',
      'dedupe_key',
    ]) {
      const value =
        column === 'payload'
          ? `'{}'`
          : column === 'actor_person'
            ? `'${ANA}'`
            : column === 'max_attempts'
              ? '3'
              : `'x'`;
      expect(await refusal(url, `update job set ${column} = ${value}`)).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
    }
  });

  test('backup_ro reads both tables', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {});
    await admin(`insert into job_schedule (name, last_slot) values ('backup-read', now())`);
    const url = db().urls.backup;
    const jobRows = await withClient(url, (client) => client.query('select * from job'));
    const scheduleRows = await withClient(url, (client) =>
      client.query('select * from job_schedule'),
    );
    expect(jobRows.rows).toHaveLength(1);
    expect(scheduleRows.rows).toHaveLength(1);
    expect(await refusal(url, 'delete from job')).toBe(INSUFFICIENT_PRIVILEGE);
  });
});

describe('claimJob', () => {
  test('takes a due job once, as a running attempt', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const first = await claimJob(worker(), [DIGEST_KIND.kind]);
    expect(first).toEqual({
      id,
      kind: 'test-digest',
      payload: {},
      attempt: 1,
      leaseSeconds: 300,
      actor: { system: 'digest' },
    });
    const row = await jobById(id);
    expect(row.state).toBe('running');
    expect(row.attempts).toBe(1);
    expect(row.locked_until).not.toBeNull();
    expect(row.finished_at).toBeNull();
    expect(await claimJob(worker(), [DIGEST_KIND.kind])).toBeUndefined();
  });

  test('sets the lease from the job, and gives it with the claim', async () => {
    const id = await queue({ system: 'digest' }, TWICE_KIND, {});
    expect((await claimed([TWICE_KIND.kind])).leaseSeconds).toBe(10);
    const seconds = Number(
      await scalar(`select extract(epoch from locked_until - now()) from job where id = $1`, [id]),
    );
    expect(seconds).toBeGreaterThan(5);
    expect(seconds).toBeLessThanOrEqual(10);
  });

  test('gives the person of a person job as its actor', async () => {
    const id = await queue(actorContext(ANA), PERSON_KIND, { n: 4 });
    const claim = await claimed([PERSON_KIND.kind]);
    expect(claim).toMatchObject({ id, payload: { n: 4 }, actor: { person: ANA } });
  });

  test('does not take a job that falls due later', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt: new Date(Date.now() + 3_600_000) });
    expect(await claimJob(worker(), [DIGEST_KIND.kind])).toBeUndefined();
  });

  test('does not take a job of a kind that is not named', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {});
    expect(await claimJob(worker(), ['some-other-kind'])).toBeUndefined();
    expect(await claimJob(worker(), [])).toBeUndefined();
    expect(await claimJob(worker(), ['some-other-kind', DIGEST_KIND.kind])).toBeDefined();
  });

  test('takes the job that fell due first, then the lower id', async () => {
    const past = (secondsAgo: number): Date => new Date(Date.now() - secondsAgo * 1000);
    const late = await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt: past(10) });
    const early = await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt: past(100) });
    const sameA = await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt: past(50) });
    const sameB = await queue({ system: 'digest' }, DIGEST_KIND, {}, { runAt: past(50) });
    const order: string[] = [];
    for (let turn = 0; turn < 4; turn += 1) order.push((await claimed([DIGEST_KIND.kind])).id);
    expect(order).toEqual([early, sameA, sameB, late]);
  });

  // One claim is made inside a transaction left open, so that it still holds its row when the other is made
  // on a second connection; only then is the first committed ("After the review" 8). The two overlap by
  // construction, not by timing.
  async function claimsOverlapping(): Promise<(ClaimedJob | undefined)[]> {
    return withClient(db().urls.worker, async (first) => {
      await first.query('begin');
      const held = await claimJob(first, [DIGEST_KIND.kind]);
      const other = await withClient(db().urls.worker, (second) =>
        claimJob(second, [DIGEST_KIND.kind]),
      );
      await first.query('commit');
      return [held, other];
    });
  }

  test('two claims at the same moment on two connections never take the same job', async () => {
    const only = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const one = await claimsOverlapping();
    expect(one[0]?.id).toBe(only);
    expect(one[1]).toBeUndefined();
    expect(await jobById(only)).toMatchObject({ state: 'running', attempts: 1 });

    await admin('delete from job');
    const a = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const b = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const two = await claimsOverlapping();
    expect(two.map((claim) => claim?.id)).toEqual([a, b]);
    expect((await jobs()).map((row) => row.attempts)).toEqual([1, 1]);
  });
});

describe('ending a job', () => {
  test('a system job that succeeds sees its actor, writes under it, and is done with no lock', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const job_ = await claimed([DIGEST_KIND.kind]);
    let seen: string | undefined;
    const completed = await withContext(worker(), { system: 'digest' }, async (client) => {
      seen = await ctxValue(client, 'ctx_system');
      await client.query(
        `insert into audit_event (action, entity, entity_id, fields) values ('update', 'person', 'p-1', '{given_name}')`,
      );
      return completeJob(client, job_);
    });
    expect(completed).toBe(true);
    expect(seen).toBe('digest');
    const row = await jobById(id);
    expect(row.state).toBe('done');
    expect(row.finished_at).not.toBeNull();
    expect(row.locked_until).toBeNull();
    const audit = await admin(
      `select actor_person, actor_system from audit_event where entity_id = 'p-1'`,
    );
    expect(audit.rows).toEqual([{ actor_person: null, actor_system: 'digest' }]);
  });

  test('a person job sees ctx_person equal to the job actor, and the audit entry carries it', async () => {
    await queue(actorContext(ANA), PERSON_KIND, {});
    const job_ = await claimed([PERSON_KIND.kind]);
    expect(job_.actor).toEqual({ person: ANA });
    let seen: string | undefined;
    await withContext(worker(), actorContext(ANA), async (client) => {
      seen = await ctxValue(client, 'ctx_person');
      await client.query(
        `insert into audit_event (action, entity, entity_id, fields) values ('update', 'person', 'p-2', '{given_name}')`,
      );
      expect(await completeJob(client, job_)).toBe(true);
    });
    expect(seen).toBe(ANA);
    const audit = await admin(
      `select actor_person, actor_system from audit_event where entity_id = 'p-2'`,
    );
    expect(audit.rows).toEqual([{ actor_person: ANA, actor_system: null }]);
  });

  test('completeJob returns false when the attempt is not the job’s and leaves the row alone', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const job_ = await claimed([DIGEST_KIND.kind]);
    const stale = { ...job_, attempt: job_.attempt + 1 };
    const result = await withContext(worker(), { system: 'digest' }, (client) =>
      completeJob(client, stale),
    );
    expect(result).toBe(false);
    expect((await jobById(id)).state).toBe('running');
    // A job that is not running is not completed either.
    await admin(`update job set state = 'pending', locked_until = null where id = $1`, [id]);
    expect(
      await withContext(worker(), { system: 'digest' }, (client) => completeJob(client, job_)),
    ).toBe(false);
  });

  test('failJob puts the job back pending with attempts 1, run_at about 30 seconds on and the summary', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const job_ = await claimed([DIGEST_KIND.kind]);
    const error = Object.assign(new Error('ana.example@invalid.example'), {
      name: 'DatabaseError',
      code: '57P01',
    });
    expect(await failJob(worker(), job_, error)).toBe('retry');
    const row = await jobById(id);
    expect(row.state).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.locked_until).toBeNull();
    expect(row.finished_at).toBeNull();
    expect(row.last_error).toBe('DatabaseError:57P01');
    const seconds = Number(
      await scalar(`select extract(epoch from run_at - now()) from job where id = $1`, [id]),
    );
    expect(seconds).toBeGreaterThan(20);
    expect(seconds).toBeLessThanOrEqual(31);
    // It is not due yet.
    expect(await claimJob(worker(), [DIGEST_KIND.kind])).toBeUndefined();
  });

  test('the attempt that spends max_attempts ends the job dead with finished_at', async () => {
    const id = await queue({ system: 'digest' }, TWICE_KIND, {});
    const first = await claimed([TWICE_KIND.kind]);
    expect(await failJob(worker(), first, new Error('x'))).toBe('retry');
    await admin(`update job set run_at = now() - interval '1 second' where id = $1`, [id]);
    const second = await claimed([TWICE_KIND.kind]);
    expect(second.attempt).toBe(2);
    expect(await failJob(worker(), second, new TypeError('secret text'))).toBe('dead');
    const row = await jobById(id);
    expect(row.state).toBe('dead');
    expect(row.finished_at).not.toBeNull();
    expect(row.locked_until).toBeNull();
    expect(row.attempts).toBe(2);
    expect(row.last_error).toBe('TypeError');
    expect(row.payload).toEqual({});
    expect(await claimJob(worker(), [TWICE_KIND.kind])).toBeUndefined();
  });

  test('final ends the job dead at once, with attempts left', async () => {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const job_ = await claimed([DIGEST_KIND.kind]);
    const gone = Object.assign(new Error('gone'), { name: 'ActorGone' });
    expect(await failJob(worker(), job_, gone, { final: true })).toBe('dead');
    expect(await jobById(id)).toMatchObject({
      state: 'dead',
      last_error: 'ActorGone',
      attempts: 1,
    });
  });
});

describe('a lease', () => {
  async function pastLease(id: string): Promise<void> {
    await admin(`update job set locked_until = now() - interval '1 second' where id = $1`, [id]);
  }

  test('a running job past its lease with attempts left is claimed again, and the first attempt loses', async () => {
    const id = await queue({ system: 'digest' }, TWICE_KIND, {});
    const first = await claimed([TWICE_KIND.kind]);
    // Within its lease the job is not claimed again.
    expect(await claimJob(worker(), [TWICE_KIND.kind])).toBeUndefined();
    await pastLease(id);
    const second = await claimed([TWICE_KIND.kind]);
    expect(second.id).toBe(id);
    expect(second.attempt).toBe(first.attempt + 1);
    expect((await jobById(id)).attempts).toBe(2);

    let wrote = false;
    const error = await rejection(
      withContext(worker(), { system: 'digest' }, async (client) => {
        await client.query(
          `insert into audit_event (action, entity, entity_id, fields) values ('update', 'person', 'p-lost', '{given_name}')`,
        );
        wrote = true;
        if (!(await completeJob(client, first))) throw new Error('lease lost');
      }),
    );
    expect(wrote).toBe(true);
    expect((error as Error).message).toBe('lease lost');
    expect((await admin(`select 1 from audit_event where entity_id = 'p-lost'`)).rowCount).toBe(0);

    // The first attempt's failure changes nothing either.
    expect(await failJob(worker(), first, new Error('x'))).toBe('lost');
    expect(await jobById(id)).toMatchObject({ state: 'running', attempts: 2 });
    expect(
      await withContext(worker(), { system: 'digest' }, (client) => completeJob(client, second)),
    ).toBe(true);
    expect((await jobById(id)).state).toBe('done');
  });

  test('a running job past its lease with its attempts spent becomes dead with LeaseExpired and is not claimed', async () => {
    const id = await queue({ system: 'digest' }, ONCE_KIND, {});
    const other = await queue({ system: 'digest' }, TWICE_KIND, {});
    await claimed([ONCE_KIND.kind]);
    await claimed([TWICE_KIND.kind]);
    // Both are running; only the one past its lease is touched, and only of the kinds named.
    await pastLease(id);
    expect(await claimJob(worker(), [ONCE_KIND.kind])).toBeUndefined();
    expect(await expireJobs(worker(), ['some-other-kind'])).toEqual([]);
    expect((await jobById(id)).state).toBe('running');
    expect(await expireJobs(worker(), [ONCE_KIND.kind, TWICE_KIND.kind])).toEqual([
      { id, kind: 'test-once', attempt: 1 },
    ]);
    const row = await jobById(id);
    expect(row.state).toBe('dead');
    expect(row.last_error).toBe('LeaseExpired');
    expect(row.finished_at).not.toBeNull();
    expect(row.locked_until).toBeNull();
    expect((await jobById(other)).state).toBe('running');
    expect(await claimJob(worker(), [ONCE_KIND.kind])).toBeUndefined();
    expect(await expireJobs(worker(), [ONCE_KIND.kind])).toEqual([]);
  });

  test('a running job past its lease with attempts left is not expired', async () => {
    const id = await queue({ system: 'digest' }, TWICE_KIND, {});
    await claimed([TWICE_KIND.kind]);
    await pastLease(id);
    expect(await expireJobs(worker(), [TWICE_KIND.kind])).toEqual([]);
    expect((await jobById(id)).state).toBe('running');
  });
});

describe('fireSchedule', () => {
  const schedule = defineSchedule({
    name: 'test-minute',
    kind: SCHEDULED_KIND,
    everySeconds: 60,
    payload: { n: 3 },
  });
  const noon = Date.UTC(2026, 0, 1, 12, 0, 0);

  async function scheduled(): Promise<JobRow[]> {
    return (await jobs()).filter((row) => row.kind === 'test-scheduled');
  }

  test('two calls for one slot at the same moment on two connections queue one job', async () => {
    const now = new Date(noon + 30_000);
    const results = await Promise.all([
      fireSchedule(worker(), schedule, now),
      fireSchedule(worker(), schedule, now),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = await scheduled();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actor_system: 'reminders',
      actor_person: null,
      dedupe_key: 'test-minute:2026-01-01T12:00:00.000Z',
      payload: { n: 3 },
      state: 'pending',
    });
    const last = await scalar(`select last_slot from job_schedule where name = 'test-minute'`);
    expect((last as Date).toISOString()).toBe('2026-01-01T12:00:00.000Z');
    // The same slot again queues nothing.
    expect(await fireSchedule(worker(), schedule, new Date(noon + 59_000))).toBe(false);
    expect(await scheduled()).toHaveLength(1);
  });

  test('the next slot queues another, and a jump of five slots queues one', async () => {
    expect(await fireSchedule(worker(), schedule, new Date(noon + 5_000))).toBe(true);
    expect(await fireSchedule(worker(), schedule, new Date(noon + 65_000))).toBe(true);
    expect((await scheduled()).map((row) => row.dedupe_key)).toEqual([
      'test-minute:2026-01-01T12:00:00.000Z',
      'test-minute:2026-01-01T12:01:00.000Z',
    ]);
    expect(await fireSchedule(worker(), schedule, new Date(noon + 60_000 * 6 + 1_000))).toBe(true);
    const rows = await scheduled();
    expect(rows).toHaveLength(3);
    expect(rows[2]?.dedupe_key).toBe('test-minute:2026-01-01T12:06:00.000Z');
  });

  test('a clock behind the last slot queues nothing and does not move the slot back', async () => {
    expect(await fireSchedule(worker(), schedule, new Date(noon + 125_000))).toBe(true);
    expect(await fireSchedule(worker(), schedule, new Date(noon + 5_000))).toBe(false);
    const last = await scalar(`select last_slot from job_schedule where name = 'test-minute'`);
    expect((last as Date).toISOString()).toBe('2026-01-01T12:02:00.000Z');
    expect(await scheduled()).toHaveLength(1);
  });

  test('a schedule seen for the first time queues one for the current slot', async () => {
    const daily = defineSchedule({
      name: 'test-daily',
      kind: SCHEDULED_KIND,
      everySeconds: 86_400,
      atUtc: '03:30',
      payload: { n: 1 },
    });
    // Deployed in the afternoon: the morning's slot runs at once.
    expect(await fireSchedule(worker(), daily, new Date('2026-11-28T15:00:00Z'))).toBe(true);
    const rows = await scheduled();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.dedupe_key).toBe('test-daily:2026-11-28T03:30:00.000Z');
    expect(await fireSchedule(worker(), daily, new Date('2026-11-28T16:00:00Z'))).toBe(false);
  });

  test('two schedules keep their slots apart', async () => {
    const other = defineSchedule({
      name: 'test-other',
      kind: SCHEDULED_KIND,
      everySeconds: 60,
      payload: { n: 2 },
    });
    const now = new Date(noon + 1_000);
    expect(await fireSchedule(worker(), schedule, now)).toBe(true);
    expect(await fireSchedule(worker(), other, now)).toBe(true);
    expect(await scheduled()).toHaveLength(2);
  });

  test('queues nothing for the slot when the job could not be queued, so a later call may still queue it', async () => {
    // A schedule whose job the table refuses, by a check added for this test alone, leaves its slot
    // unmoved: the compare-and-set and the enqueue share one transaction.
    const refused = defineJob({
      kind: 'test-refused',
      runsAs: 'reminders',
      payload: jobPayload({}),
    });
    const spoiled = defineSchedule({ name: 'test-spoiled', kind: refused, everySeconds: 60 });
    await admin(
      `alter table job add constraint test_refuse_kind check (kind <> 'test-refused') not valid`,
    );
    try {
      const error = await rejection(fireSchedule(worker(), spoiled, new Date(noon)));
      expect(codeOf(error)).toBe(CHECK_VIOLATION);
      expect((await admin(`select 1 from job_schedule where name = 'test-spoiled'`)).rowCount).toBe(
        0,
      );
    } finally {
      await admin('alter table job drop constraint test_refuse_kind');
    }
    expect(await fireSchedule(worker(), spoiled, new Date(noon))).toBe(true);
  });
});

describe('purgeJobs', () => {
  const DAY_MS = 86_400_000;

  // A job in the given state, finished at the given instant.
  async function finishedJob(state: 'done' | 'dead', finishedAt: Date): Promise<string> {
    const id = await queue({ system: 'digest' }, DIGEST_KIND, {});
    await admin(`update job set state = $2, finished_at = $3, locked_until = null where id = $1`, [
      id,
      state,
      finishedAt,
    ]);
    return id;
  }

  test('deletes done jobs finished more than 7 days ago and dead ones more than 30 days ago, and keeps the rest', async () => {
    const now = new Date();
    const ago = (days: number, extraMs = 0): Date =>
      new Date(now.getTime() - days * DAY_MS - extraMs);
    const doneOld = await finishedJob('done', ago(7, 60_000));
    const doneNew = await finishedJob('done', ago(6));
    const deadOld = await finishedJob('dead', ago(30, 60_000));
    const deadNew = await finishedJob('dead', ago(29));
    const deadMid = await finishedJob('dead', ago(8));
    const pending = await queue({ system: 'digest' }, DIGEST_KIND, {});
    const running = await queue({ system: 'digest' }, TWICE_KIND, {});
    await admin(
      `update job set state = 'running', attempts = 1, locked_until = now() - interval '40 days', created_at = now() - interval '40 days' where id = $1`,
      [running],
    );

    expect(await purgeJobs(worker(), now)).toEqual({ done: 1, dead: 1 });
    const remaining = (await jobs()).map((row) => row.id).sort();
    expect(remaining).toEqual([doneNew, deadNew, deadMid, pending, running].sort());
    expect(remaining).not.toContain(doneOld);
    expect(remaining).not.toContain(deadOld);
    expect(await purgeJobs(worker(), now)).toEqual({ done: 0, dead: 0 });
  });

  test('uses the present when no instant is given', async () => {
    await finishedJob('done', new Date(Date.now() - 8 * DAY_MS));
    await finishedJob('done', new Date());
    expect(await purgeJobs(worker())).toEqual({ done: 1, dead: 0 });
    expect(await jobs()).toHaveLength(1);
  });
});

describe('the table’s own checks', () => {
  // Runs a statement as the superuser, which no privilege limits, so that only the checks answer.
  async function onRow<T>(text: string, values: unknown[] = []): Promise<T> {
    return withClient(db().urls.admin, async (client) => (await client.query(text, values)) as T);
  }

  async function fresh(): Promise<string> {
    return queue({ system: 'digest' }, DIGEST_KIND, {});
  }

  async function insertWith(payloadSql: string): Promise<string | undefined> {
    return withClient(db().urls.admin, async (client) => {
      const error = await rejection(
        withContext(client, { system: 'digest' }, (inner) =>
          inner.query(`insert into job (kind, payload) values ('shape', ${payloadSql})`),
        ),
      ).catch(() => undefined);
      return codeOf(error);
    });
  }

  test('accepts what the checks allow', async () => {
    const id = await fresh();
    await onRow(`update job set last_error = 'DatabaseError:57P01' where id = $1`, [id]);
    await onRow(
      `update job set state = 'running', attempts = 1, locked_until = now() where id = $1`,
      [id],
    );
    await onRow(
      `update job set state = 'done', locked_until = null, finished_at = now() where id = $1`,
      [id],
    );
    expect((await jobById(id)).state).toBe('done');
    // 7,900 bytes of payload is under the bound.
    await withClient(db().urls.admin, (client) =>
      withContext(client, { system: 'digest' }, (inner) =>
        inner.query(
          `insert into job (kind, payload) values ('shape', jsonb_build_object('a', repeat('x', 7900)))`,
        ),
      ),
    );
  });

  test.each([
    ['a last_error with a space', `update job set last_error = 'has space'`],
    ['an empty last_error', `update job set last_error = ''`],
    ['a last_error of 201 characters', `update job set last_error = repeat('a', 201)`],
    ['a state outside the list', `update job set state = 'paused'`],
    ['attempts above max_attempts', `update job set attempts = max_attempts + 1`],
    ['negative attempts', `update job set attempts = -1`],
    ['max_attempts of 0', `update job set max_attempts = 0`],
    ['max_attempts of 21', `update job set max_attempts = 21`],
    ['lease_seconds of 9', `update job set lease_seconds = 9`],
    ['lease_seconds of 3601', `update job set lease_seconds = 3601`],
    ['a running job without locked_until', `update job set state = 'running', attempts = 1`],
    ['a locked_until on a pending job', `update job set locked_until = now()`],
    ['a done job without finished_at', `update job set state = 'done'`],
    ['a dead job without finished_at', `update job set state = 'dead'`],
    ['a finished_at on a pending job', `update job set finished_at = now()`],
    ['both actors', `update job set actor_person = '${ANA}', actor_system = 'digest'`],
    ['no actor', `update job set actor_system = null`],
    ['an empty actor_system', `update job set actor_system = ''`],
    ['an empty dedupe_key', `update job set dedupe_key = ''`],
    ['a dedupe_key with a space', `update job set dedupe_key = 'has space'`],
    ['a dedupe_key of 201 characters', `update job set dedupe_key = repeat('k', 201)`],
    ['a kind out of form', `update job set kind = 'Bad Kind'`],
  ])('refuses %s', async (_name, statement) => {
    const id = await fresh();
    const error = await rejection(onRow(`${statement} where id = ${id}`));
    expect(codeOf(error)).toBe(CHECK_VIOLATION);
    expect((await jobById(id)).state).toBe('pending');
  });

  test('refuses a payload that is a JSON array, a scalar, and one over 8,000 bytes as text', async () => {
    expect(await insertWith(`'[]'::jsonb`)).toBe(CHECK_VIOLATION);
    expect(await insertWith(`'"text"'::jsonb`)).toBe(CHECK_VIOLATION);
    expect(await insertWith(`'null'::jsonb`)).toBe(CHECK_VIOLATION);
    // {"a": "..."} as jsonb text is 8 characters longer than the string.
    expect(await insertWith(`jsonb_build_object('a', repeat('x', 7993))`)).toBe(CHECK_VIOLATION);
    expect(await jobs()).toHaveLength(0);
  });

  test('refuses a job of a kind out of form on insert', async () => {
    const error = await rejection(
      withContext(worker(), { system: 'digest' }, (client) =>
        client.query(`insert into job (kind) values ('Bad Kind')`),
      ),
    );
    expect(codeOf(error)).toBe(CHECK_VIOLATION);
  });

  test('refuses a job_schedule name out of form', async () => {
    expect(
      codeOf(
        await rejection(
          onRow(`insert into job_schedule (name, last_slot) values ('Bad Name', now())`),
        ),
      ),
    ).toBe(CHECK_VIOLATION);
    await onRow(`insert into job_schedule (name, last_slot) values ('good-name', now())`);
  });

  test('refuses a second pending job of one kind and key, with the unique index', async () => {
    await queue({ system: 'digest' }, DIGEST_KIND, {}, { dedupeKey: 'unique' });
    const error = await rejection(
      withContext(worker(), { system: 'digest' }, (client) =>
        client.query(`insert into job (kind, dedupe_key) values ('test-digest', 'unique')`),
      ),
    );
    expect(codeOf(error)).toBe('23505');
  });
});

describe('the class and the Drizzle description', () => {
  test('job and job_schedule are declared C1', () => {
    expect(TABLE_CLASSES['job']).toBe('C1');
    expect(TABLE_CLASSES['job_schedule']).toBe('C1');
  });

  test.each([
    ['job', job],
    ['job_schedule', jobSchedule],
  ] as const)(
    'the columns of %s in the database are the columns Drizzle describes',
    async (table, description) => {
      const found = await admin(
        `select column_name from information_schema.columns where table_schema = 'public' and table_name = $1`,
        [table],
      );
      const inDatabase = found.rows
        .map((row: unknown) => (row as { column_name: string }).column_name)
        .sort();
      const inDrizzle = Object.values(getTableColumns(description))
        .map((column) => (column as { name: string }).name)
        .sort();
      expect(inDrizzle).toEqual(inDatabase);
      expect(inDatabase.length).toBeGreaterThan(0);
    },
  );

  test('neither table has row security', async () => {
    const found = await admin(
      `select relname, relrowsecurity from pg_class where relname in ('job', 'job_schedule') and relkind = 'r'`,
    );
    expect(found.rows).toHaveLength(2);
    for (const row of found.rows as { relrowsecurity: boolean }[])
      expect(row.relrowsecurity).toBe(false);
  });
});

// Ana and Mara exist in the seed; a job of Mara's is kept apart from Ana's.
describe('a job belongs to the context that queued it', () => {
  test('two people queue two jobs, each their own', async () => {
    const a = await queue(actorContext(ANA), PERSON_KIND, {});
    const b = await queue(actorContext(MARA), PERSON_KIND, {});
    expect((await jobById(a)).actor_person).toBe(ANA);
    expect((await jobById(b)).actor_person).toBe(MARA);
  });
});
