/**
 * The pool `createPool` makes, against a database (docs/slices/P0-09.md, "After the review" 3, acceptance
 * tests 35 and 38): its limits, read back from the server, and what becomes of a connection's `error`
 * event when the server ends its session.
 */
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const WAIT = { timeout: 10_000, interval: 25 };

let database: MigratedDatabase | undefined;
let pools: pg.Pool[] = [];

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterEach(async () => {
  for (const pool of pools) await pool.end();
  pools = [];
});

afterAll(async () => {
  await database?.drop();
}, LONG_TIMEOUT);

/** A pool of `createPool` on the worker's address, whose `error` events are counted. */
function pool(): { pool: pg.Pool; errors: unknown[] } {
  const made = createPool(db().urls.worker, 2);
  pools.push(made);
  const errors: unknown[] = [];
  made.on('error', (error) => errors.push(error));
  return { pool: made, errors };
}

async function setting(client: pg.PoolClient, name: string): Promise<string | undefined> {
  const result = await client.query<{ setting: string }>(
    'select setting from pg_settings where name = $1',
    [name],
  );
  return result.rows[0]?.setting;
}

async function backendPid(client: pg.PoolClient): Promise<number> {
  const result = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
  const pid = result.rows[0]?.pid;
  if (pid === undefined) throw new Error('no backend pid');
  return pid;
}

/** Ends the session `pid` from the superuser's connection. */
async function terminate(pid: number): Promise<void> {
  await withClient(db().urls.admin, async (client) => {
    const result = await client.query<{ ended: boolean }>(
      'select pg_terminate_backend($1) as ended',
      [pid],
    );
    expect(result.rows[0]?.ended).toBe(true);
  });
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

describe('the limits of createPool', () => {
  test('a connection reads a statement limit and an idle-in-transaction limit of 60 seconds from the server', async () => {
    const { pool: made } = pool();
    const client = await made.connect();
    try {
      // pg_settings gives both in milliseconds.
      expect(await setting(client, 'statement_timeout')).toBe('60000');
      expect(await setting(client, 'idle_in_transaction_session_timeout')).toBe('60000');
    } finally {
      client.release();
    }
  });

  test('the pool gives up on a connection after 10 seconds and turns TCP keepalive on after 10 idle seconds', () => {
    const { pool: made } = pool();
    expect(made.options.connectionTimeoutMillis).toBe(10_000);
    expect(made.options.keepAlive).toBe(true);
    expect(made.options.keepAliveInitialDelayMillis).toBe(10_000);
    expect(made.options.max).toBe(2);
  });
});

describe('the error of a connection the server ends', () => {
  test('one out of the pool, between two statements: the pool raises its error event and the next statement is refused', async () => {
    const { pool: made, errors } = pool();
    const client = await made.connect();
    const pid = await backendPid(client);

    // Without a listener on the connection, this error would be an uncaught exception of the process.
    await terminate(pid);
    await vi.waitFor(() => {
      expect(errors).toHaveLength(1);
    }, WAIT);
    await expect(client.query('select 1')).rejects.toThrow();
    client.release();

    // The server's message and the closed socket are one event of the pool, not two.
    await pause(300);
    expect(errors).toHaveLength(1);
    // The pool is usable after it.
    const next = await made.connect();
    expect((await next.query<{ one: number }>('select 1 as one')).rows).toEqual([{ one: 1 }]);
    next.release();
  });

  test('one out of the pool that sits idle in a transaction past the server limit: the pool raises its error event', async () => {
    const { pool: made, errors } = pool();
    const client = await made.connect();
    await client.query('begin');
    await client.query("select set_config('idle_in_transaction_session_timeout', '500', true)");

    await vi.waitFor(() => {
      expect(errors).toHaveLength(1);
    }, WAIT);
    await expect(client.query('select 1')).rejects.toThrow();
    client.release();
  });

  test('an idle one in the pool raises the pool error event once', async () => {
    const { pool: made, errors } = pool();
    const client = await made.connect();
    const pid = await backendPid(client);
    client.release();
    expect(made.idleCount).toBe(1);

    await terminate(pid);
    await vi.waitFor(() => {
      expect(errors).toHaveLength(1);
    }, WAIT);
    await pause(300);
    expect(errors).toHaveLength(1);
    expect(made.totalCount).toBe(0);
  });
});
