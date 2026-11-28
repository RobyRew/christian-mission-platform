import { createHmac, randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { hitCounter, purgeCounters } from '../src/rate-counter.ts';
import { migratedDatabase } from './support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const WINDOW = 60;

// Every test gives the clock itself. 2030-01-01T00:00:00Z is a whole number of minutes from the epoch, so a
// window of 60 seconds starts on it and on every minute after it.
const BASE = Date.parse('2030-01-01T00:00:00Z');
const at = (seconds: number): Date => new Date(BASE + seconds * 1000);

const SECRET = randomBytes(32);

let database: Migrated | undefined;

function db(): Migrated {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database?.drop();
}, LONG_TIMEOUT);

async function connected<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

interface CounterRow {
  name: string;
  subject: Buffer;
  window_start: Date;
  hits: number;
}

// The rows of one limit, read as the superuser.
async function counterRows(name: string): Promise<CounterRow[]> {
  return connected(db().urls.admin, async (client) => {
    const result = await client.query<CounterRow>(
      'SELECT name, subject, window_start, hits FROM rate_counter WHERE name = $1 ORDER BY window_start, subject',
      [name],
    );
    return result.rows;
  });
}

function hit(name: string, key: string, now: Date, limit = 2): Parameters<typeof hitCounter>[1] {
  return { name, key, windowSeconds: WINDOW, limit, secret: SECRET, now };
}

function onlyRow<T>(list: T[]): T {
  const [first, ...rest] = list;
  if (first === undefined || rest.length > 0) {
    throw new Error(`expected one row, found ${String(list.length)}`);
  }
  return first;
}

describe('hitCounter', () => {
  test(
    'a limit of 2 allows two hits in a window and refuses the third with the seconds left in the window',
    async () => {
      const name = 'example_limit_third';
      const key = 'example-key-one';
      await connected(db().urls.app, async (client) => {
        const first = await hitCounter(client, hit(name, key, at(5)));
        const second = await hitCounter(client, hit(name, key, at(6)));
        const third = await hitCounter(client, hit(name, key, at(10)));
        expect(first).toMatchObject({ allowed: true, hits: 1 });
        expect(second).toMatchObject({ allowed: true, hits: 2 });
        expect(third).toMatchObject({ allowed: false, hits: 3, retryAfterSeconds: 50 });
      });
      expect(onlyRow(await counterRows(name)).window_start.getTime()).toBe(BASE);
    },
    LONG_TIMEOUT,
  );

  test(
    'a hit in the next window is allowed and the row of the past window is gone',
    async () => {
      const name = 'example_limit_next';
      const key = 'example-key-two';
      await connected(db().urls.app, async (client) => {
        for (const second of [1, 2, 3]) await hitCounter(client, hit(name, key, at(second)));
        expect(await counterRows(name)).toHaveLength(1);

        const next = await hitCounter(client, hit(name, key, at(WINDOW + 1)));
        expect(next).toMatchObject({ allowed: true, hits: 1 });
      });
      const left = onlyRow(await counterRows(name));
      expect(left.window_start.getTime()).toBe(BASE + WINDOW * 1000);
      expect(left.hits).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'the table holds 32 bytes for the key and no column holds the key as given',
    async () => {
      const name = 'example_limit_stored';
      const key = 'example-key-203.0.113.9';
      await connected(db().urls.worker, (client) => hitCounter(client, hit(name, key, at(1))));
      const stored = onlyRow(await counterRows(name));
      expect(stored.subject).toHaveLength(32);
      expect(stored.subject.equals(createHmac('sha256', SECRET).update(key).digest())).toBe(true);
      for (const value of Object.values(stored)) {
        const shown = Buffer.isBuffer(value) ? value.toString('latin1') : String(value);
        expect(shown).not.toContain(key);
      }
      const columns = await connected(db().urls.admin, async (client) => {
        const result = await client.query<{ column_name: string }>(
          "SELECT column_name FROM information_schema.columns WHERE table_name = 'rate_counter'",
        );
        return result.rows.map((row) => row.column_name).sort();
      });
      expect(columns).toEqual(['hits', 'name', 'subject', 'window_start']);
    },
    LONG_TIMEOUT,
  );

  test(
    'two keys of one limit are counted apart, and one key under two secrets is stored under two values',
    async () => {
      const name = 'example_limit_apart';
      await connected(db().urls.app, async (client) => {
        await hitCounter(client, hit(name, 'example-key-a', at(1)));
        await hitCounter(client, hit(name, 'example-key-a', at(2)));
        const other = await hitCounter(client, hit(name, 'example-key-b', at(3)));
        expect(other).toMatchObject({ allowed: true, hits: 1 });
        await hitCounter(client, {
          ...hit(name, 'example-key-a', at(4)),
          secret: randomBytes(32),
        });
      });
      const stored = await counterRows(name);
      expect(stored.map((row) => row.hits).sort()).toEqual([1, 1, 2]);
    },
    LONG_TIMEOUT,
  );

  test(
    'two hits sent at once on two connections count two',
    async () => {
      const name = 'example_limit_parallel';
      const key = 'example-key-parallel';
      const [one, two] = await Promise.all([
        connected(db().urls.app, (client) => hitCounter(client, hit(name, key, at(7), 100))),
        connected(db().urls.app, (client) => hitCounter(client, hit(name, key, at(7), 100))),
      ]);
      expect([one.hits, two.hits].sort()).toEqual([1, 2]);
      expect(onlyRow(await counterRows(name)).hits).toBe(2);
    },
    LONG_TIMEOUT,
  );
});

describe('purgeCounters', () => {
  test(
    'removes the rows of windows before its moment and gives their number',
    async () => {
      await connected(db().urls.admin, (client) => client.query('DELETE FROM rate_counter'));
      const name = 'example_limit_purge';
      await connected(db().urls.worker, async (client) => {
        for (const [index, window] of [0, 1, 2, 3].entries()) {
          await hitCounter(client, hit(name, `example-key-${String(index)}`, at(window * WINDOW)));
        }
        const removed = await purgeCounters(client, at(2 * WINDOW));
        expect(removed).toBe(2);
        expect(await purgeCounters(client, at(2 * WINDOW))).toBe(0);
      });
      expect((await counterRows(name)).map((row) => row.window_start.getTime())).toEqual([
        BASE + 2 * WINDOW * 1000,
        BASE + 3 * WINDOW * 1000,
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('the table of counters', () => {
  test.each(['app', 'worker'] as const)(
    '%s_rw counts hits and purges windows',
    async (which) => {
      const name = `example_limit_role_${which}`;
      await connected(db().urls[which], async (client) => {
        const result = await hitCounter(client, hit(name, 'example-key-role', at(1)));
        expect(result).toMatchObject({ allowed: true, hits: 1 });
        expect(await purgeCounters(client, at(10 * WINDOW))).toBeGreaterThanOrEqual(1);
      });
      expect(await counterRows(name)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'web_ro cannot count a hit, purge, nor read the table',
    async () => {
      await connected(db().urls.web, async (client) => {
        const refusals: (() => Promise<unknown>)[] = [
          () => hitCounter(client, hit('example_limit_web', 'example-key-web', at(1))),
          () => purgeCounters(client, at(WINDOW)),
          () => client.query('SELECT * FROM rate_counter'),
          () => client.query('DELETE FROM rate_counter'),
        ];
        for (const attempt of refusals) {
          await expect(attempt()).rejects.toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
        }
      });
      expect(await counterRows('example_limit_web')).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
