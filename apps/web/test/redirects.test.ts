/**
 * The reader of the redirect map (src/redirects.ts) with an injected clock and a pool of the test's
 * (docs/slices/P1-15.md, ruling 10 of "After the review: part 1"): a map is kept for
 * `REDIRECT_MAP_SECONDS`, one read runs at a time for every caller, and a failed read is kept for no one.
 *
 * The pool answers each read with the rows the test sets, or with the failure it sets, and counts the reads.
 * Every value is invented.
 */
import type { LogFields, Logger } from '@platform/core/log';
import { describe, expect, test } from 'vitest';

import type { WebPool } from '../src/database.ts';
import { REDIRECT_MAP_SECONDS, redirectMapReader } from '../src/redirects.ts';

interface Row {
  source: string;
  target: string;
}

interface FakePool {
  /** Hands out the pool, as `database.ts` hands out its own. */
  poolOf: () => WebPool;
  /** The statements the pool was given, one per read. */
  reads: string[];
  /** The rows the next reads give. */
  rows: Row[];
  /** A failure the next read gives instead of rows, then cleared. */
  failNext: Error | undefined;
  /** Holds each read until `release` is called, when set. */
  hold: boolean;
  /** Lets the reads held so far answer. */
  release: () => void;
}

function fakePool(): FakePool {
  const waiting: (() => void)[] = [];
  const fake: FakePool = {
    poolOf: () => pool,
    reads: [],
    rows: [{ source: '/old-example', target: '/about' }],
    failNext: undefined,
    hold: false,
    release: () => {
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
  async function query(text: string): Promise<{ rows: Row[] }> {
    fake.reads.push(text);
    if (fake.hold) {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    }
    const failure = fake.failNext;
    if (failure !== undefined) {
      fake.failNext = undefined;
      throw failure;
    }
    return { rows: fake.rows.map((row) => ({ ...row })) };
  }
  // The reader uses `query` alone; the rest of a pool is never reached.
  const pool = { query } as unknown as WebPool;
  return fake;
}

interface Written {
  message: string;
  fields: LogFields | undefined;
}

function fakeLog(): { log: Logger; lines: Written[] } {
  const lines: Written[] = [];
  const keep = (message: string, fields?: LogFields): void => {
    lines.push({ message, fields });
  };
  const log: Logger = {
    debug: keep,
    info: keep,
    warn: keep,
    error: keep,
    child: () => log,
  };
  return { log, lines };
}

/** A clock the test moves by hand, in milliseconds. */
function clock(): { now: () => number; at: (seconds: number) => void } {
  let time = 1_000_000;
  const start = time;
  return {
    now: () => time,
    at: (seconds) => {
      time = start + seconds * 1000;
    },
  };
}

describe('ruling 10: the lifetime of the map', () => {
  test('the map is read once, not again at 299 seconds, and again at 301 seconds', async () => {
    expect(REDIRECT_MAP_SECONDS).toBe(300);
    const pool = fakePool();
    const time = clock();
    const read = redirectMapReader(pool.poolOf, fakeLog().log, time.now);

    const first = await read();
    expect(first.get('/old-example')).toBe('/about');
    expect(pool.reads).toHaveLength(1);
    expect(pool.reads[0]).toBe('select source, target from redirect_public');

    // A row written after the read is not seen while the map is kept.
    pool.rows = [...pool.rows, { source: '/later-example', target: '/mission' }];
    time.at(299);
    const kept = await read();
    expect(pool.reads).toHaveLength(1);
    expect(kept.get('/later-example')).toBeUndefined();

    time.at(301);
    const again = await read();
    expect(pool.reads).toHaveLength(2);
    expect(again.get('/later-example')).toBe('/mission');

    // The map read at 301 seconds is kept from then on.
    time.at(301 + 299);
    await read();
    expect(pool.reads).toHaveLength(2);
  });

  test('callers that ask while a read runs wait for that read, and no second one starts', async () => {
    const pool = fakePool();
    pool.hold = true;
    const read = redirectMapReader(pool.poolOf, fakeLog().log, clock().now);

    const asked = [read(), read(), read()];
    // Let the reader reach the pool before anyone else asks.
    await Promise.resolve();
    const later = read();
    expect(pool.reads).toHaveLength(1);
    pool.release();
    const maps = await Promise.all([...asked, later]);
    expect(pool.reads).toHaveLength(1);
    for (const map of maps) expect(map.get('/old-example')).toBe('/about');

    await read();
    expect(pool.reads).toHaveLength(1);
  });

  test('a failed read gives the empty map, is logged by its name and code, and is not kept', async () => {
    const pool = fakePool();
    const { log, lines } = fakeLog();
    const read = redirectMapReader(pool.poolOf, log, clock().now);

    pool.failNext = Object.assign(new Error('a message the log must not carry'), { code: '57P01' });
    const failed = await read();
    expect(failed.size).toBe(0);
    expect(pool.reads).toHaveLength(1);
    expect(lines).toEqual([
      { message: 'redirect read failed', fields: { error: 'Error', code: '57P01' } },
    ]);

    // The next caller, at the same moment, reads again.
    const next = await read();
    expect(pool.reads).toHaveLength(2);
    expect(next.get('/old-example')).toBe('/about');
  });

  test('without a pool the map is empty and nothing is read or logged', async () => {
    const { log, lines } = fakeLog();
    const read = redirectMapReader(undefined, log, clock().now);
    expect((await read()).size).toBe(0);
    expect(lines).toEqual([]);
  });
});
