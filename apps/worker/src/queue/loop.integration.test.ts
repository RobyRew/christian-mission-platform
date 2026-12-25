import { PERMISSION_KEYS, ROLES } from '@platform/core/access/catalogue';
import type { Actor, HeldGrant } from '@platform/core/access/authorize';
import type { Scope } from '@platform/core/access/scopes';
import { ROLE_GRANTS } from '@platform/core/access/matrix';
import { createLogger } from '@platform/core/log';
import { createPool } from '@platform/db/client';
import { type Context, type Queryable, withContext } from '@platform/db/context';
import {
  defineJob,
  defineSchedule,
  enqueue,
  field,
  type JobKind,
  jobPayload,
} from '@platform/db/queue';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import type { JobHandler } from './kinds.ts';
import { type Queue, type ResolveActor, startQueue } from './loop.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Line = Record<string, unknown>;
type Handle = JobHandler<unknown>['handle'];

const LONG_TIMEOUT = 60_000;
const WAIT = { timeout: 15_000, interval: 50 };

// Ana Example of the seed. A job keeps no foreign key to the person, so the row need not exist.
const ANA = '5eed0001-0000-4000-8000-000000000001';
const SUBJECT = '9b3c5a52-6f0e-4b43-9a6e-3d7f0c1d2e44';
const PERMISSION = 'inbox.manage';

const SYSTEM_KIND = defineJob({
  kind: 'test-system',
  runsAs: 'digest',
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 3,
});
const ONCE_KIND = defineJob({
  kind: 'test-once',
  runsAs: 'digest',
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 1,
});
const TWICE_KIND = defineJob({
  kind: 'test-twice',
  runsAs: 'digest',
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 2,
});
const OWN_KIND = defineJob({
  kind: 'test-own',
  runsAs: 'digest',
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 1,
  transaction: 'own',
});
const PERSON_KIND = defineJob({
  kind: 'test-person',
  runsAs: 'person',
  permission: PERMISSION,
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 1,
});
const OWN_PERSON_KIND = defineJob({
  kind: 'test-person-own',
  runsAs: 'person',
  payload: jobPayload({ subject: field.uuid() }),
  maxAttempts: 1,
});
const COUNTED_KIND = defineJob({
  kind: 'test-counted',
  runsAs: 'digest',
  payload: jobPayload({ n: field.int({ min: 0, max: 10 }) }),
  maxAttempts: 1,
});

const SYSTEM_PAYLOAD = { subject: SUBJECT };

let database: Migrated;
let app: pg.Pool;
// The pool a system job is queued on: a system kind is queued by the worker's schedules, and since 0075
// `ctx_system()` gives `digest` and `retention` only to a session of the worker.
let worker: pg.Pool;
let admin: pg.Pool;
let lines: Line[];
let stops: (() => Promise<void>)[];
let pools: pg.Pool[];

beforeAll(async () => {
  database = await migratedDatabase();
  app = createPool(database.urls.app, 4);
  worker = createPool(database.urls.worker, 4);
  admin = createPool(database.urls.admin, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  lines = [];
  stops = [];
  pools = [];
  await admin.query('delete from job');
  await admin.query('delete from job_schedule');
});

afterEach(async () => {
  for (const stop of stops) await stop();
  for (const pool of pools) await pool.end();
});

function logger(): ReturnType<typeof createLogger> {
  return createLogger({
    service: 'worker',
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line) as Line),
  });
}

function handler<P>(kind: JobKind<P>, handle: Handle): JobHandler<unknown> {
  return { kind, handle };
}

function start(
  handlers: readonly JobHandler<unknown>[],
  extra: Partial<Parameters<typeof startQueue>[0]> = {},
): { stop(): Promise<void>; pool: pg.Pool; queue: Queue } {
  const pool = createPool(database.urls.worker, 4);
  pools.push(pool);
  const queue = startQueue({
    pool,
    handlers,
    schedules: [],
    pollSeconds: 1,
    log: logger(),
    ...extra,
  });
  stops.push(() => queue.stop());
  return { stop: () => queue.stop(), pool, queue };
}

/** The claim's statement: the only one that sets a job running. */
const CLAIM_STATEMENT = "set state = 'running'";

/** Called with the answer of each claim, and the instant it was sent, before the loop receives it. */
type ClaimHook = (answer: pg.QueryResult<{ id: string }>, sentAt: number) => Promise<void>;

/**
 * Starts a queue on a pool that passes everything to a real pool of `createPool` and holds back the answer
 * of each claim until `onClaim` resolves. Functions of the real pool keep the real pool as their `this`.
 */
function startHolding(
  handlers: readonly JobHandler<unknown>[],
  onClaim: ClaimHook,
  extra: Partial<Parameters<typeof startQueue>[0]> = {},
): { queue: Queue } {
  const real = createPool(database.urls.worker, 4);
  pools.push(real);
  const query = async (text: string, values?: unknown[]): Promise<unknown> => {
    const sentAt = Date.now();
    const answer = await real.query<{ id: string }>(text, values);
    if (text.includes(CLAIM_STATEMENT)) await onClaim(answer, sentAt);
    return answer;
  };
  const pool = new Proxy(real, {
    get(target, property) {
      if (property === 'query') return query;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
  const queue = startQueue({
    pool,
    handlers,
    schedules: [],
    pollSeconds: 1,
    log: logger(),
    ...extra,
  });
  stops.push(() => queue.stop());
  return { queue };
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const SYSTEM: Context = { system: 'digest' };

function personContext(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

async function queue<P>(
  kind: JobKind<P>,
  payload: P,
  as: Context = SYSTEM,
  options?: { runAt?: Date; dedupeKey?: string },
): Promise<string> {
  const queued = await withContext('system' in as ? worker : app, as, (client) =>
    enqueue(client, kind, payload, options),
  );
  return queued.id;
}

interface Row {
  state: string;
  attempts: number;
  last_error: string | null;
  finished: boolean;
  locked: boolean;
  wait: number;
  actor_person: string | null;
  actor_system: string | null;
  dedupe_key: string | null;
}

async function row(id: string): Promise<Row> {
  const result = await admin.query<Row>(
    `select state, attempts, last_error, finished_at is not null as finished,
            locked_until is not null as locked,
            extract(epoch from (run_at - now()))::float as wait,
            actor_person, actor_system, dedupe_key
       from job where id = $1`,
    [id],
  );
  const found = result.rows[0];
  if (found === undefined) throw new Error('no such job');
  return found;
}

async function untilState(id: string, state: string): Promise<Row> {
  await vi.waitFor(async () => {
    expect((await row(id)).state).toBe(state);
  }, WAIT);
  return row(id);
}

async function auditCount(action: string): Promise<number> {
  const result = await admin.query<{ n: number }>(
    'select count(*)::int as n from audit_event where action = $1',
    [action],
  );
  return result.rows[0]?.n ?? 0;
}

async function auditActors(
  action: string,
): Promise<{ person: string | null; system: string | null }[]> {
  const result = await admin.query<{ person: string | null; system: string | null }>(
    'select actor_person as person, actor_system as system from audit_event where action = $1',
    [action],
  );
  return result.rows;
}

function insertAudit(client: Queryable, action: string): Promise<unknown> {
  return client.query("insert into audit_event (action, entity, fields) values ($1, 'job', '{}')", [
    action,
  ]);
}

/** The id of the server session of a connection. */
async function backendPid(client: Queryable): Promise<number> {
  const result = (await client.query('select pg_backend_pid() as pid')) as {
    rows: { pid: number }[];
  };
  const pid = result.rows[0]?.pid;
  if (pid === undefined) throw new Error('no backend pid');
  return pid;
}

/** How many of the sessions `pids` the server still holds, read on the superuser's connection. */
async function sessionsOf(pids: readonly number[]): Promise<number> {
  const result = await admin.query<{ n: number }>(
    'select count(*)::int as n from pg_stat_activity where pid = any($1::int[])',
    [[...pids]],
  );
  return result.rows[0]?.n ?? 0;
}

/** The idle-in-transaction limit a connection reads from the server, in milliseconds. */
async function idleLimit(client: Queryable): Promise<string | undefined> {
  const result = (await client.query(
    "select setting from pg_settings where name = 'idle_in_transaction_session_timeout'",
  )) as { rows: { setting: string }[] };
  return result.rows[0]?.setting;
}

/** Whether a promise has resolved, looked at after the tasks already due have run. */
async function hasResolved(promise: Promise<unknown>): Promise<boolean> {
  return Promise.race([
    promise.then(() => true),
    new Promise<boolean>((done) => {
      setTimeout(() => {
        done(false);
      }, 50);
    }),
  ]);
}

function linesOf(message: string): Line[] {
  return lines.filter((line) => line['msg'] === message);
}

/** A director of the organisation, who holds the permission of the person kind plainly. */
function director(person: string): Actor {
  return {
    person,
    secondFactor: true,
    assignments: [
      {
        role: 'director',
        staff: ROLES.director.staff,
        scope: { type: 'org' },
        grants: ROLE_GRANTS.director,
      },
    ],
  };
}

/** A permission the director does not hold, for the "false for another" half of the test. */
function permissionTheDirectorLacks(): string {
  const held = new Set(ROLE_GRANTS.director.map((grant) => grant.permission));
  const lacking = PERMISSION_KEYS.find((key) => !held.has(key));
  if (lacking === undefined) throw new Error('the director holds every permission');
  return lacking;
}

describe('startQueue, a job of the job transaction', () => {
  test('runs a system kind under its context, writes the record under it and marks the job done', async () => {
    const seen: { system: string | null; person: string | null }[] = [];
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([
      handler(SYSTEM_KIND, async (_job, { client }) => {
        const result = await client.query<{ system: string | null; person: string | null }>(
          'select ctx_system() as system, ctx_person() as person',
        );
        seen.push(...result.rows);
        await insertAudit(client, 'test.system-done');
      }),
    ]);

    const done = await untilState(id, 'done');

    expect(seen).toEqual([{ system: 'digest', person: null }]);
    expect(done.finished).toBe(true);
    expect(done.locked).toBe(false);
    expect(done.attempts).toBe(1);
    expect(await auditActors('test.system-done')).toEqual([{ person: null, system: 'digest' }]);
    expect(linesOf('job done')).toMatchObject([
      { level: 'debug', kind: 'test-system', id, attempt: 1 },
    ]);
    expect(JSON.stringify(lines)).not.toContain(SUBJECT);
  });

  test('gives the handler the job id, the payload as its kind parses it and the attempt', async () => {
    const calls: unknown[] = [];
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([
      handler(SYSTEM_KIND, (job) => {
        calls.push(job);
        return Promise.resolve();
      }),
    ]);

    await untilState(id, 'done');
    expect(calls).toEqual([{ id, payload: SYSTEM_PAYLOAD, attempt: 1 }]);
  });

  test('runs jobs one at a time in the order they fall due', async () => {
    const order: number[] = [];
    let active = 0;
    let widest = 0;
    const now = Date.now();
    const third = await queue(COUNTED_KIND, { n: 3 }, SYSTEM, { runAt: new Date(now - 1_000) });
    await queue(COUNTED_KIND, { n: 1 }, SYSTEM, { runAt: new Date(now - 3_000) });
    await queue(COUNTED_KIND, { n: 2 }, SYSTEM, { runAt: new Date(now - 2_000) });

    start([
      handler(COUNTED_KIND, async (job) => {
        active += 1;
        widest = Math.max(widest, active);
        order.push((job.payload as { n: number }).n);
        await new Promise((done) => setTimeout(done, 100));
        active -= 1;
      }),
    ]);

    await untilState(third, 'done');
    expect(order).toEqual([1, 2, 3]);
    expect(widest).toBe(1);
  });

  test('rolls the writes of a handler that throws back, retries the job 30 seconds later and logs job retry without the payload', async () => {
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([
      handler(SYSTEM_KIND, async (_job, { client }) => {
        await insertAudit(client, 'test.retry');
        throw new Error('secret-looking-message');
      }),
    ]);

    await vi.waitFor(async () => {
      expect((await row(id)).attempts).toBe(1);
      expect((await row(id)).state).toBe('pending');
    }, WAIT);

    const retried = await row(id);
    expect(retried.last_error).toBe('Error');
    expect(retried.wait).toBeGreaterThan(20);
    expect(retried.wait).toBeLessThanOrEqual(31);
    expect(retried.finished).toBe(false);
    expect(retried.locked).toBe(false);
    expect(await auditCount('test.retry')).toBe(0);

    expect(linesOf('job retry')).toMatchObject([
      { level: 'warn', kind: 'test-system', id, attempt: 1, error: 'Error' },
    ]);
    expect(linesOf('job dead')).toEqual([]);
    expect(JSON.stringify(lines)).not.toContain(SUBJECT);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');
  });

  test('does not claim a retried job again before its run_at', async () => {
    const calls = vi.fn();
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([
      handler(SYSTEM_KIND, () => {
        calls();
        return Promise.reject(new Error('again'));
      }),
    ]);

    await vi.waitFor(async () => {
      expect((await row(id)).attempts).toBe(1);
    }, WAIT);
    await new Promise((done) => setTimeout(done, 2_500));

    expect(calls).toHaveBeenCalledTimes(1);
    expect((await row(id)).attempts).toBe(1);
  });

  test('ends the job as dead on the attempt that spends max_attempts, with one job dead line and no payload', async () => {
    const id = await queue(TWICE_KIND, SYSTEM_PAYLOAD);

    start([
      handler(TWICE_KIND, () =>
        Promise.reject(Object.assign(new TypeError('secret-looking-message'), { code: 'E_TEST' })),
      ),
    ]);

    await vi.waitFor(async () => {
      // Counted when the job is claimed, waiting again once the attempt has failed.
      expect(await row(id)).toMatchObject({ attempts: 1, state: 'pending' });
    }, WAIT);
    // The retry is 30 seconds away; the second attempt is brought forward.
    await admin.query("update job set run_at = now() where id = $1 and state = 'pending'", [id]);

    const dead = await untilState(id, 'dead');

    expect(dead.attempts).toBe(2);
    expect(dead.finished).toBe(true);
    expect(dead.locked).toBe(false);
    expect(dead.last_error).toBe('TypeError:E_TEST');
    expect(linesOf('job dead')).toMatchObject([
      { level: 'error', kind: 'test-twice', id, attempt: 2, error: 'TypeError:E_TEST' },
    ]);
    expect(linesOf('job dead')).toHaveLength(1);
    expect(linesOf('job retry')).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain(SUBJECT);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');
  });

  test('ends a job of one attempt as dead at once', async () => {
    const id = await queue(ONCE_KIND, SYSTEM_PAYLOAD);

    start([handler(ONCE_KIND, () => Promise.reject(new RangeError('x')))]);

    const dead = await untilState(id, 'dead');
    expect(dead.attempts).toBe(1);
    expect(dead.last_error).toBe('RangeError');
  });

  test('leaves a job of a kind it has no handler for as it is', async () => {
    const waiting = await queue(ONCE_KIND, SYSTEM_PAYLOAD);
    const handled = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([handler(SYSTEM_KIND, () => Promise.resolve())]);

    await untilState(handled, 'done');
    const left = await row(waiting);
    expect(left.state).toBe('pending');
    expect(left.attempts).toBe(0);
  });
});

describe('startQueue, leases', () => {
  test('claims a running job past its lease again as a new attempt and rolls back the first attempt that tries to complete', async () => {
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    const entered = deferred();
    const release = deferred();
    const secondAttempts: number[] = [];

    start([
      handler(SYSTEM_KIND, async (_job, { client }) => {
        await insertAudit(client, 'test.lease-first');
        entered.resolve();
        await release.promise;
      }),
    ]);
    await entered.promise;
    expect((await row(id)).state).toBe('running');
    // The first attempt's lease runs out while it still works.
    await admin.query("update job set locked_until = now() - interval '1 second' where id = $1", [
      id,
    ]);
    const firstLog = lines.length;

    start([
      handler(SYSTEM_KIND, async (job, { client }) => {
        secondAttempts.push(job.attempt);
        await insertAudit(client, 'test.lease-second');
      }),
    ]);
    const done = await untilState(id, 'done');
    expect(done.attempts).toBe(2);
    expect(secondAttempts).toEqual([2]);

    release.resolve();
    await vi.waitFor(() => {
      expect(linesOf('job lease lost')).toHaveLength(1);
    }, WAIT);

    expect(linesOf('job lease lost')).toMatchObject([
      { level: 'warn', kind: 'test-system', id, attempt: 1 },
    ]);
    expect(await auditCount('test.lease-first')).toBe(0);
    expect(await auditCount('test.lease-second')).toBe(1);
    const after = await row(id);
    expect(after.state).toBe('done');
    expect(after.attempts).toBe(2);
    // The attempt that lost the lease neither retries nor kills the job.
    expect(lines.slice(firstLog).some((line) => line['msg'] === 'job retry')).toBe(false);
    expect(linesOf('job dead')).toEqual([]);
  });

  test('ends a running job past its lease whose attempts are spent as dead with LeaseExpired and does not claim it', async () => {
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    await admin.query(
      `update job set state = 'running', attempts = max_attempts,
              locked_until = now() - interval '1 second' where id = $1`,
      [id],
    );
    const calls = vi.fn();

    start([
      handler(SYSTEM_KIND, () => {
        calls();
        return Promise.resolve();
      }),
    ]);

    const dead = await untilState(id, 'dead');
    expect(dead.last_error).toBe('LeaseExpired');
    expect(dead.attempts).toBe(3);
    expect(dead.finished).toBe(true);
    expect(dead.locked).toBe(false);
    expect(linesOf('job dead')).toMatchObject([
      { level: 'error', kind: 'test-system', id, error: 'LeaseExpired' },
    ]);
    expect(calls).not.toHaveBeenCalled();
  });

  test('leaves a running job still within its lease alone', async () => {
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    await admin.query(
      `update job set state = 'running', attempts = 1,
              locked_until = now() + interval '10 minutes' where id = $1`,
      [id],
    );
    const calls = vi.fn();
    const other = await queue(COUNTED_KIND, { n: 1 });

    start([
      handler(SYSTEM_KIND, () => {
        calls();
        return Promise.resolve();
      }),
      handler(COUNTED_KIND, () => Promise.resolve()),
    ]);

    await untilState(other, 'done');
    expect(calls).not.toHaveBeenCalled();
    expect((await row(id)).state).toBe('running');
  });
});

describe('startQueue, a job of a person', () => {
  test('runs under the plain context of the kind permission, for Ana, and marks the job done', async () => {
    const lacking = permissionTheDirectorLacks();
    const seen: { person: string | null; system: string | null; has: boolean; other: boolean }[] =
      [];
    const resolved: unknown[] = [];
    const resolveActor: ResolveActor = (person, client) => {
      resolved.push([person, typeof client.query]);
      return Promise.resolve(director(person));
    };
    const id = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));

    start(
      [
        handler(PERSON_KIND, async (_job, { client }) => {
          const result = await client.query<{
            person: string | null;
            system: string | null;
            has: boolean;
            other: boolean;
          }>(
            'select ctx_person() as person, ctx_system() as system, ctx_has($1) as has, ctx_has($2) as other',
            [PERMISSION, lacking],
          );
          seen.push(...result.rows);
          await insertAudit(client, 'test.person-done');
        }),
      ],
      { resolveActor },
    );

    const done = await untilState(id, 'done');

    expect(done.actor_person).toBe(ANA);
    expect(done.actor_system).toBeNull();
    expect(resolved).toEqual([[ANA, 'function']]);
    expect(seen).toEqual([{ person: ANA, system: null, has: true, other: false }]);
    expect(await auditActors('test.person-done')).toEqual([{ person: ANA, system: null }]);
  });

  test('runs a kind with no permission under her own context: no permission and no place', async () => {
    const seen: {
      person: string | null;
      has: boolean;
      regions: number;
      seasons: number;
      teams: number;
    }[] = [];
    const id = await queue(OWN_PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));

    start(
      [
        handler(OWN_PERSON_KIND, async (_job, { client }) => {
          const result = await client.query<{
            person: string | null;
            has: boolean;
            regions: number;
            seasons: number;
            teams: number;
          }>(
            `select ctx_person() as person, ctx_has($1) as has,
                    cardinality(ctx_regions()) as regions,
                    cardinality(ctx_seasons()) as seasons,
                    cardinality(ctx_teams()) as teams`,
            [PERMISSION],
          );
          seen.push(...result.rows);
        }),
      ],
      { resolveActor: (person) => Promise.resolve(director(person)) },
    );

    await untilState(id, 'done');
    expect(seen).toEqual([{ person: ANA, has: false, regions: 0, seasons: 0, teams: 0 }]);
  });

  test('ends the job as dead with ActorGone after one attempt when the resolver answers undefined, and runs no handler', async () => {
    const calls = vi.fn();
    const id = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));

    start(
      [
        handler(PERSON_KIND, () => {
          calls();
          return Promise.resolve();
        }),
      ],
      { resolveActor: () => Promise.resolve(undefined) },
    );

    const dead = await untilState(id, 'dead');
    expect(dead.last_error).toBe('ActorGone');
    expect(dead.attempts).toBe(1);
    expect(dead.finished).toBe(true);
    expect(calls).not.toHaveBeenCalled();
    expect(linesOf('job dead')).toMatchObject([
      { level: 'error', kind: 'test-person', id, attempt: 1, error: 'ActorGone' },
    ]);
  });

  test('ends the job as dead at once for a person kind of several attempts when the person is gone', async () => {
    const several = defineJob({
      kind: 'test-person-several',
      runsAs: 'person',
      payload: jobPayload({ subject: field.uuid() }),
      maxAttempts: 5,
    });
    const id = await queue(several, SYSTEM_PAYLOAD, personContext(ANA));

    start([handler(several, () => Promise.resolve())], {
      resolveActor: () => Promise.resolve(undefined),
    });

    const dead = await untilState(id, 'dead');
    expect(dead.last_error).toBe('ActorGone');
    expect(dead.attempts).toBe(1);
  });

  test('does not claim a person job without a resolver and leaves it pending', async () => {
    const calls = vi.fn();
    const personJob = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));
    const systemJob = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);

    start([
      handler(PERSON_KIND, () => {
        calls();
        return Promise.resolve();
      }),
      handler(SYSTEM_KIND, () => Promise.resolve()),
    ]);

    // The system job is claimed after the person job fell due, so the loop has looked at both.
    await untilState(systemJob, 'done');
    await new Promise((done) => setTimeout(done, 1_500));

    const left = await row(personJob);
    expect(left.state).toBe('pending');
    expect(left.attempts).toBe(0);
    expect(calls).not.toHaveBeenCalled();
  });
});

describe('startQueue, a stored payload its kind refuses', () => {
  test('ends the job as dead with PayloadInvalid and runs no handler', async () => {
    const calls = vi.fn();
    const id = await queue(COUNTED_KIND, { n: 3 });
    await admin.query(`update job set payload = '{"n": "three"}'::jsonb where id = $1`, [id]);

    start([
      handler(COUNTED_KIND, () => {
        calls();
        return Promise.resolve();
      }),
    ]);

    const dead = await untilState(id, 'dead');
    expect(dead.last_error).toBe('PayloadInvalid');
    expect(dead.finished).toBe(true);
    expect(calls).not.toHaveBeenCalled();
    expect(linesOf('job dead')).toMatchObject([
      { level: 'error', kind: 'test-counted', id, error: 'PayloadInvalid' },
    ]);
    expect(JSON.stringify(lines)).not.toContain('three');
  });

  test('ends the job as dead with PayloadInvalid for a key the kind does not know', async () => {
    const calls = vi.fn();
    const id = await queue(COUNTED_KIND, { n: 3 });
    await admin.query(`update job set payload = '{"n": 3, "extra": 1}'::jsonb where id = $1`, [id]);

    start([
      handler(COUNTED_KIND, () => {
        calls();
        return Promise.resolve();
      }),
    ]);

    expect((await untilState(id, 'dead')).last_error).toBe('PayloadInvalid');
    expect(calls).not.toHaveBeenCalled();
  });
});

describe('startQueue, a kind of its own transactions', () => {
  test('gives the handler a connection in no transaction, keeps what it commits and marks the job done', async () => {
    const id = await queue(OWN_KIND, SYSTEM_PAYLOAD);
    const contexts: unknown[] = [];

    start([
      handler(OWN_KIND, async (_job, { client, context }) => {
        contexts.push(context);
        // A connection already in a transaction is refused by withContext.
        await withContext(client, context, (inner) => insertAudit(inner, 'test.own-ok'));
      }),
    ]);

    const done = await untilState(id, 'done');
    expect(done.finished).toBe(true);
    expect(done.locked).toBe(false);
    expect(contexts).toEqual([{ system: 'digest' }]);
    expect(await auditActors('test.own-ok')).toEqual([{ person: null, system: 'digest' }]);
  });

  test('keeps a write the handler committed when it then throws, and ends the job dead with the error summary', async () => {
    const id = await queue(OWN_KIND, SYSTEM_PAYLOAD);

    start([
      handler(OWN_KIND, async (_job, { client, context }) => {
        await withContext(client, context, (inner) => insertAudit(inner, 'test.own-kept'));
        throw new SyntaxError('secret-looking-message');
      }),
    ]);

    const dead = await untilState(id, 'dead');
    expect(dead.attempts).toBe(1);
    expect(dead.last_error).toBe('SyntaxError');
    expect(await auditCount('test.own-kept')).toBe(1);
    expect(linesOf('job dead')).toMatchObject([
      { level: 'error', kind: 'test-own', id, attempt: 1, error: 'SyntaxError' },
    ]);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');
  });

  // This test said the connection went back to the pool; "After the review" 4 has it closed instead.
  test('closes the connection after the handler instead of giving it back to the pool', async () => {
    const first = await queue(OWN_KIND, SYSTEM_PAYLOAD);
    const second = await queue(OWN_KIND, SYSTEM_PAYLOAD, SYSTEM, { dedupeKey: 'second' });
    const pids: number[] = [];

    const running = start([
      handler(OWN_KIND, async (_job, { client }) => {
        pids.push(await backendPid(client));
      }),
    ]);

    await running.queue.idle();
    expect((await row(first)).state).toBe('done');
    expect((await row(second)).state).toBe('done');
    expect(pids).toHaveLength(2);
    expect(new Set(pids).size).toBe(2);
    await vi.waitFor(async () => {
      expect(await sessionsOf(pids)).toBe(0);
    }, WAIT);
  });
});

describe('startQueue, stopping', () => {
  test('lets a job in progress end as done before stop resolves and claims no job after the stop', async () => {
    const first = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    const entered = deferred();
    const release = deferred();
    const calls = vi.fn();

    const running = start([
      handler(SYSTEM_KIND, async () => {
        calls();
        entered.resolve();
        await release.promise;
      }),
    ]);
    await entered.promise;

    let stopped = false;
    const stopping = running.stop().then(() => {
      stopped = true;
    });
    const second = await queue(SYSTEM_KIND, { subject: '0f6a1d0e-6f0e-4b43-9a6e-3d7f0c1d2e45' });
    await new Promise((done) => setTimeout(done, 1_500));
    expect(stopped).toBe(false);
    expect((await row(first)).state).toBe('running');

    release.resolve();
    await stopping;

    expect((await row(first)).state).toBe('done');
    await new Promise((done) => setTimeout(done, 1_500));
    const left = await row(second);
    expect(left.state).toBe('pending');
    expect(left.attempts).toBe(0);
    expect(calls).toHaveBeenCalledTimes(1);
  });

  test('resolves a stop during the wait without waiting out the poll', async () => {
    const running = start([handler(SYSTEM_KIND, () => Promise.resolve())], { pollSeconds: 60 });
    // A turn has found nothing due, and the loop waits 60 seconds.
    await running.queue.idle();

    const began = Date.now();
    await running.stop();

    expect(Date.now() - began).toBeLessThan(5_000);
  });

  test('can be stopped twice', async () => {
    const running = start([handler(SYSTEM_KIND, () => Promise.resolve())], { pollSeconds: 60 });

    await running.stop();
    await expect(running.stop()).resolves.toBeUndefined();
  });
});

describe('startQueue, errors of the loop', () => {
  test('logs an error event of the pool as one queue error line and goes on', async () => {
    const running = start([handler(SYSTEM_KIND, () => Promise.resolve())]);

    running.pool.emit('error', new TypeError('secret-looking-message'));

    expect(linesOf('queue error')).toMatchObject([{ level: 'error', error: 'TypeError' }]);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');

    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    await untilState(id, 'done');
  });

  test('logs a turn that fails as queue error and takes the next turn', async () => {
    const healthy = start([handler(SYSTEM_KIND, () => Promise.resolve())]);
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    await untilState(id, 'done');
    await healthy.stop();

    // A pool whose connections are refused: every turn fails.
    const broken = createPool('postgres://nobody:none@127.0.0.1:1/none', 1);
    pools.push(broken);
    const log = logger();
    const loop = startQueue({
      pool: broken,
      handlers: [handler(SYSTEM_KIND, () => Promise.resolve())],
      schedules: [],
      pollSeconds: 1,
      log,
    });
    stops.push(() => loop.stop());

    await vi.waitFor(() => {
      expect(linesOf('queue error').length).toBeGreaterThanOrEqual(2);
    }, WAIT);
    expect(linesOf('queue error')[0]).toMatchObject({ level: 'error' });
    expect(JSON.stringify(lines)).not.toContain('nobody');
    await expect(loop.stop()).resolves.toBeUndefined();
  });
});

describe('startQueue, schedules and the purge', () => {
  test('queues the job of a schedule for the current slot once and runs it', async () => {
    const calls = vi.fn();
    const schedule = defineSchedule({
      name: 'test-tick',
      kind: SYSTEM_KIND,
      everySeconds: 30,
      payload: SYSTEM_PAYLOAD,
    });
    // 10 seconds after a slot, by a clock the test holds.
    const now = (): Date => new Date('2030-01-01T00:00:10.000Z');

    start(
      [
        handler(SYSTEM_KIND, () => {
          calls();
          return Promise.resolve();
        }),
      ],
      { schedules: [schedule], now },
    );

    await vi.waitFor(() => {
      expect(calls).toHaveBeenCalledTimes(1);
    }, WAIT);
    // More turns fall in the same slot and queue nothing more.
    await new Promise((done) => setTimeout(done, 2_500));

    expect(calls).toHaveBeenCalledTimes(1);
    const jobs = await admin.query<{ dedupe_key: string; actor_system: string; state: string }>(
      'select dedupe_key, actor_system, state from job',
    );
    expect(jobs.rows).toEqual([
      { dedupe_key: 'test-tick:2030-01-01T00:00:00.000Z', actor_system: 'digest', state: 'done' },
    ]);
  });

  test('deletes done jobs finished more than 7 days ago in its first turn', async () => {
    const old = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD, SYSTEM, { dedupeKey: 'old' });
    const fresh = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD, SYSTEM, { dedupeKey: 'fresh' });
    await admin.query(
      `update job set state = 'done', attempts = 1,
              finished_at = now() - interval '8 days' where id = $1`,
      [old],
    );
    await admin.query(
      `update job set state = 'done', attempts = 1,
              finished_at = now() - interval '6 days' where id = $1`,
      [fresh],
    );

    start([handler(SYSTEM_KIND, () => Promise.resolve())]);

    await vi.waitFor(async () => {
      const left = await admin.query<{ id: string }>('select id::text from job order by id');
      expect(left.rows.map((r) => r.id)).toEqual([fresh]);
    }, WAIT);
  });
});

describe('startQueue, the actor a job is recorded under', () => {
  // A plain insert, as a caller that caught the refusal of `enqueue` and committed would leave the row.
  async function insertAs(as: Context, kind: string, payload: unknown): Promise<string> {
    return withContext('system' in as ? worker : app, as, async (client) => {
      const result = (await client.query(
        'insert into job (kind, payload) values ($1, $2::jsonb) returning id::text as id',
        [kind, JSON.stringify(payload)],
      )) as { rows: { id: string }[] };
      const id = result.rows[0]?.id;
      if (id === undefined) throw new Error('no job was inserted');
      return id;
    });
  }

  test('ends a job whose actor is not the one its kind runs as dead with ActorMisfit after one attempt, and runs no handler', async () => {
    const calls = vi.fn();
    const resolved = vi.fn();
    const personUnderSystem = await insertAs(SYSTEM, PERSON_KIND.kind, SYSTEM_PAYLOAD);
    const systemUnderPerson = await insertAs(personContext(ANA), SYSTEM_KIND.kind, SYSTEM_PAYLOAD);
    const systemUnderOther = await insertAs(
      { system: 'retention' },
      SYSTEM_KIND.kind,
      SYSTEM_PAYLOAD,
    );
    // A positive control of each kind, recorded under the actor it runs as.
    const fitting = [
      await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA)),
      await queue(SYSTEM_KIND, SYSTEM_PAYLOAD),
    ];

    const running = start(
      [
        handler(PERSON_KIND, () => {
          calls('person');
          return Promise.resolve();
        }),
        handler(SYSTEM_KIND, () => {
          calls('system');
          return Promise.resolve();
        }),
      ],
      {
        resolveActor: (person) => {
          resolved(person);
          return Promise.resolve(director(person));
        },
      },
    );
    await running.queue.idle();

    for (const id of [personUnderSystem, systemUnderPerson, systemUnderOther]) {
      expect(await row(id)).toMatchObject({
        state: 'dead',
        attempts: 1,
        last_error: 'ActorMisfit',
        finished: true,
      });
    }
    for (const id of fitting) expect((await row(id)).state).toBe('done');
    expect(calls.mock.calls).toEqual([['person'], ['system']]);
    expect(resolved).toHaveBeenCalledTimes(1);
    const dead = linesOf('job dead');
    expect(dead).toHaveLength(3);
    expect(dead).toMatchObject([
      {
        level: 'error',
        kind: 'test-person',
        id: personUnderSystem,
        attempt: 1,
        error: 'ActorMisfit',
      },
      {
        level: 'error',
        kind: 'test-system',
        id: systemUnderPerson,
        attempt: 1,
        error: 'ActorMisfit',
      },
      {
        level: 'error',
        kind: 'test-system',
        id: systemUnderOther,
        attempt: 1,
        error: 'ActorMisfit',
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(SUBJECT);
  });
});

describe('startQueue, a person who no longer holds the permission', () => {
  const SEASON = '7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

  /** An actor of one role, held in `scope`, that gives the permissions of `grants`. */
  function actorWith(person: string, scope: Scope, grants: HeldGrant[]): Actor {
    return {
      person,
      secondFactor: true,
      assignments: [{ role: 'test-role', staff: false, scope, grants }],
    };
  }

  test.each([
    [
      'holds another permission only',
      (person: string) =>
        actorWith(person, { type: 'org' }, [
          { permission: permissionTheDirectorLacks(), conditions: [], reach: 'scope' },
        ]),
    ],
    [
      'holds it only under a condition',
      (person: string) =>
        actorWith(person, { type: 'org' }, [
          { permission: PERMISSION, conditions: ['application_submitted'], reach: 'scope' },
        ]),
    ],
  ])(
    'ends the job dead with PermissionGone when the actor %s, and runs no handler',
    async (_name, actorOf) => {
      const calls = vi.fn();
      const id = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));

      const running = start(
        [
          handler(PERSON_KIND, () => {
            calls();
            return Promise.resolve();
          }),
        ],
        { resolveActor: (person) => Promise.resolve(actorOf(person)) },
      );
      await running.queue.idle();

      expect(await row(id)).toMatchObject({
        state: 'dead',
        attempts: 1,
        last_error: 'PermissionGone',
      });
      expect(calls).not.toHaveBeenCalled();
      expect(linesOf('job dead')).toMatchObject([
        { level: 'error', kind: 'test-person', id, attempt: 1, error: 'PermissionGone' },
      ]);
    },
  );

  test('runs the handler when the actor holds the permission plainly in one season only', async () => {
    const seen: { has: boolean; seasons: string[] }[] = [];
    const id = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));

    const running = start(
      [
        handler(PERSON_KIND, async (_job, { client }) => {
          const result = await client.query<{ has: boolean; seasons: string[] }>(
            'select ctx_has($1) as has, ctx_seasons()::text[] as seasons',
            [PERMISSION],
          );
          seen.push(...result.rows);
        }),
      ],
      {
        resolveActor: (person) =>
          Promise.resolve(
            actorWith(person, { type: 'season', id: SEASON }, [
              { permission: PERMISSION, conditions: [], reach: 'scope' },
            ]),
          ),
      },
    );
    await running.queue.idle();

    expect((await row(id)).state).toBe('done');
    expect(seen).toEqual([{ has: false, seasons: [SEASON] }]);
  });
});

describe('startQueue, the limit of a session idle inside a transaction', () => {
  const LEASE = 120;
  const JOB_LEASE_KIND = defineJob({
    kind: 'test-lease-job',
    runsAs: 'digest',
    payload: jobPayload({}),
    maxAttempts: 1,
    leaseSeconds: LEASE,
  });
  const OWN_LEASE_KIND = defineJob({
    kind: 'test-lease-own',
    runsAs: 'digest',
    payload: jobPayload({}),
    maxAttempts: 1,
    leaseSeconds: LEASE,
    transaction: 'own',
  });

  test('a job handler reads its lease inside its transaction, an own handler on its connection, and a connection taken afterwards reads 60 seconds', async () => {
    const read: Record<string, string | undefined> = {};
    const jobId = await queue(JOB_LEASE_KIND, {});
    const ownId = await queue(OWN_LEASE_KIND, {});

    const running = start([
      handler(JOB_LEASE_KIND, async (_job, { client }) => {
        read['job'] = await idleLimit(client);
      }),
      handler(OWN_LEASE_KIND, async (_job, { client }) => {
        read['own'] = await idleLimit(client);
      }),
    ]);
    await running.queue.idle();

    expect((await row(jobId)).state).toBe('done');
    expect((await row(ownId)).state).toBe('done');
    expect(read).toEqual({ job: String(LEASE * 1000), own: String(LEASE * 1000) });
    for (let taken = 0; taken < 2; taken += 1) {
      const client = await running.pool.connect();
      try {
        expect(await idleLimit(client)).toBe('60000');
      } finally {
        client.release();
      }
    }
  });
});

describe('startQueue, an attempt that outlasts its lease', () => {
  const SHORT_KIND = defineJob({
    kind: 'test-short-lease',
    runsAs: 'digest',
    payload: jobPayload({}),
    maxAttempts: 2,
    leaseSeconds: 10,
  });
  /** How long the answer of the second job's claim is held back. */
  const HELD_MS = 3_000;

  class HandlerEnded extends Error {
    constructor() {
      super('secret-looking-message');
      this.name = 'HandlerEnded';
    }
  }

  // The table and defineJob allow no lease under 10 seconds, so this test waits a real one. The first
  // job ends in time; were its timer left armed, it would fire before the second job's.
  test('after a job that ends in time, writes one job overrun line for the next one, counted from before its claim was sent, and then claims nothing more', async () => {
    const inTime = await queue(SHORT_KIND, {});
    const overran = await queue(SHORT_KIND, {});
    const entered = deferred();
    const release = deferred();
    const ran: string[] = [];
    let claimSent = 0;
    let claimAnswered = 0;

    const running = startHolding(
      [
        handler(SHORT_KIND, async (job) => {
          ran.push(job.id);
          if (job.id !== overran) return;
          entered.resolve();
          await release.promise;
          throw new HandlerEnded();
        }),
      ],
      async (answer, sentAt) => {
        if (answer.rows[0]?.id !== overran) return;
        // The lease began on the server when the claim ran; its answer reaches the loop later.
        claimSent = sentAt;
        await new Promise((done) => setTimeout(done, HELD_MS));
        claimAnswered = Date.now();
      },
    );
    // Should an assertion fail, the handler is let go before the queue is stopped after the test.
    stops.unshift(() => {
      release.resolve();
      return Promise.resolve();
    });
    await entered.promise;

    expect(ran).toEqual([inTime, overran]);
    expect((await row(inTime)).state).toBe('done');
    expect(await hasResolved(running.queue.overrun)).toBe(false);
    expect(linesOf('job overrun')).toEqual([]);

    await running.queue.overrun;
    const overranAt = Date.now();

    // Counted from before the claim was sent, not from its answer.
    expect(overranAt - claimSent).toBeGreaterThanOrEqual(9_900);
    expect(overranAt - claimAnswered).toBeLessThan(10_000 - HELD_MS / 2);
    const overrun = linesOf('job overrun');
    expect(overrun).toHaveLength(1);
    expect(overrun[0]).toMatchObject({
      level: 'error',
      kind: 'test-short-lease',
      id: overran,
      attempt: 1,
    });

    // Another job falls due, then the handler ends with a throw. The loop is not stopped, and claims
    // nothing more: idle() resolves once it has ended.
    const other = await queue(SHORT_KIND, {});
    release.resolve();
    await running.queue.idle();

    expect(ran).toEqual([inTime, overran]);
    expect(await row(other)).toMatchObject({ state: 'pending', attempts: 0 });
    expect(await row(overran)).toMatchObject({
      state: 'pending',
      attempts: 1,
      last_error: 'HandlerEnded',
    });
    expect(linesOf('job overrun')).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');
  }, 40_000);
});

describe('startQueue, connections handed to code that opens its own transactions', () => {
  test('closes the connection of an own handler that left a transaction open, and the next job gets one in no transaction', async () => {
    const first = await queue(OWN_KIND, SYSTEM_PAYLOAD);
    const second = await queue(OWN_KIND, SYSTEM_PAYLOAD, SYSTEM, { dedupeKey: 'second' });
    const pids: number[] = [];
    const refused: unknown[] = [];

    const running = start([
      handler(OWN_KIND, async (job, { client, context }) => {
        pids.push(await backendPid(client));
        if (job.id === first) {
          await client.query('begin');
          return;
        }
        // withContext refuses a connection that is in a transaction already.
        await withContext(client, context, (inner) => insertAudit(inner, 'test.own-clean')).catch(
          (error: unknown) => refused.push(error),
        );
      }),
    ]);
    await running.queue.idle();

    expect((await row(first)).state).toBe('done');
    expect((await row(second)).state).toBe('done');
    expect(refused).toEqual([]);
    expect(await auditCount('test.own-clean')).toBe(1);
    await vi.waitFor(async () => {
      expect(await sessionsOf(pids.slice(0, 1))).toBe(0);
    }, WAIT);
  });

  test.each([
    ['left a transaction open', false],
    ['threw inside a transaction', true],
  ])(
    'closes the connection of a resolver that %s, and the next job gets one in no transaction',
    async (_name, throws) => {
      const pids: number[] = [];
      const personJob = await queue(PERSON_KIND, SYSTEM_PAYLOAD, personContext(ANA));
      const resolveActor: ResolveActor = async (person, client) => {
        pids.push(await backendPid(client));
        await client.query('begin');
        if (throws) throw new Error('secret-looking-message');
        return director(person);
      };

      // An action of its own for each case: the audit trail is not emptied between tests.
      const action = throws ? 'test.after-resolver-threw' : 'test.after-resolver-open';
      const audit: Handle = async (_job, { client }) => {
        await insertAudit(client, action);
      };
      const running = start([handler(PERSON_KIND, audit), handler(SYSTEM_KIND, audit)], {
        resolveActor,
      });
      await running.queue.idle();
      const systemJob = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
      await running.queue.idle();

      expect(await row(personJob)).toMatchObject(
        throws ? { state: 'dead', last_error: 'Error' } : { state: 'done' },
      );
      expect((await row(systemJob)).state).toBe('done');
      expect(await auditCount(action)).toBe(throws ? 1 : 2);
      expect(pids).toHaveLength(1);
      await vi.waitFor(async () => {
        expect(await sessionsOf(pids)).toBe(0);
      }, WAIT);
      expect(JSON.stringify(lines)).not.toContain('secret-looking-message');
    },
  );
});

describe('startQueue, a step of a turn that fails', () => {
  test('logs a schedule that throws at every turn as queue error with its step and name, and still runs a due job of another kind', async () => {
    const REFUSED_KIND = defineJob({
      kind: 'test-refused',
      runsAs: 'reminders',
      payload: jobPayload({}),
    });
    const schedule = defineSchedule({ name: 'test-refused', kind: REFUSED_KIND, everySeconds: 60 });
    // Made to fail on purpose, in this file's own database, and dropped again below.
    await admin.query(
      `alter table job add constraint test_refuse_kind check (kind <> 'test-refused') not valid`,
    );
    try {
      const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
      const running = start(
        [
          handler(REFUSED_KIND, () => Promise.resolve()),
          handler(SYSTEM_KIND, () => Promise.resolve()),
        ],
        { schedules: [schedule] },
      );
      await running.queue.idle();
      await running.queue.idle();

      expect((await row(id)).state).toBe('done');
      const errors = linesOf('queue error');
      expect(errors.length).toBeGreaterThanOrEqual(3);
      for (const line of errors) {
        expect(line).toMatchObject({
          level: 'error',
          step: 'schedule',
          schedule: 'test-refused',
          error: 'error:23514',
        });
      }
      await running.stop();
    } finally {
      await admin.query('alter table job drop constraint test_refuse_kind');
    }
  });

  test('logs a purge the database refuses once, not at every turn, and still runs jobs', async () => {
    await admin.query('revoke delete on job from worker_rw');
    try {
      const first = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
      const running = start([handler(SYSTEM_KIND, () => Promise.resolve())]);
      await running.queue.idle();
      const second = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
      await running.queue.idle();
      await running.queue.idle();

      expect((await row(first)).state).toBe('done');
      expect((await row(second)).state).toBe('done');
      expect(linesOf('queue error')).toMatchObject([
        { level: 'error', step: 'purge', error: 'error:42501' },
      ]);
      await running.stop();
    } finally {
      await admin.query('grant delete on job to worker_rw');
    }
  });
});

describe('startQueue, idle', () => {
  test('called after a job is queued, resolves only once that job has run; called during the wait, ends it', async () => {
    const order: string[] = [];
    const running = start(
      [
        handler(SYSTEM_KIND, async () => {
          await new Promise((done) => setTimeout(done, 200));
          order.push('ran');
        }),
      ],
      { pollSeconds: 60 },
    );
    // The loop now waits 60 seconds.
    await running.queue.idle();

    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    const began = Date.now();
    await running.queue.idle();
    order.push('idle');

    expect(Date.now() - began).toBeLessThan(5_000);
    expect(order).toEqual(['ran', 'idle']);
    expect((await row(id)).state).toBe('done');
  });

  test('called while a claim that found nothing is on its way back, waits for the turn after it', async () => {
    const order: string[] = [];
    const reached = deferred();
    const letThrough = deferred();
    let holding = false;
    const running = startHolding(
      [
        handler(SYSTEM_KIND, async () => {
          await new Promise((done) => setTimeout(done, 200));
          order.push('ran');
        }),
      ],
      async (answer) => {
        if (!holding || answer.rows.length > 0) return;
        holding = false;
        reached.resolve();
        await letThrough.promise;
      },
      { pollSeconds: 60 },
    );
    // The loop now waits 60 seconds.
    await running.queue.idle();

    // A turn begins, and the answer of its claim, which found nothing, is held back.
    holding = true;
    const before = running.queue.idle();
    await reached.promise;
    const id = await queue(SYSTEM_KIND, SYSTEM_PAYLOAD);
    const after = running.queue.idle().then(async () => {
      order.push('idle');
      return (await row(id)).state;
    });
    letThrough.resolve();
    await before;

    expect(await after).toBe('done');
    expect(order).toEqual(['ran', 'idle']);
  });

  test('resolves at once once the loop has stopped', async () => {
    const running = start([handler(SYSTEM_KIND, () => Promise.resolve())], { pollSeconds: 60 });
    await running.stop();

    await expect(running.queue.idle()).resolves.toBeUndefined();
  });
});
