import { EventEmitter } from 'node:events';

import { createLogger } from '@platform/core/log';
import { PendingError } from '@platform/media/errors';
import type { ProcessOutcome } from '@platform/media/process';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { startMediaTimer } from './media.ts';
import { run } from './run.ts';

type Line = Record<string, unknown>;

function capture(): { lines: Line[]; log: ReturnType<typeof createLogger> } {
  const lines: Line[] = [];
  const log = createLogger({
    service: 'worker',
    write: (line) => lines.push(JSON.parse(line) as Line),
  });
  return { lines, log };
}

/** The fields of a line beyond those the logger sets on every line. */
function ownFields(line: Line): string[] {
  return Object.keys(line)
    .filter((key) => !['time', 'level', 'service', 'msg'].includes(key))
    .sort();
}

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const READY: ProcessOutcome = { id: '11111111-1111-4111-8111-111111111111', state: 'ready' };
const FAILED: ProcessOutcome = {
  id: '22222222-2222-4222-8222-222222222222',
  state: 'failed',
  failure: 'decode',
};
const MISSING: ProcessOutcome = {
  id: '33333333-3333-4333-8333-333333333333',
  state: 'failed',
  failure: 'missing',
};

describe('startMediaTimer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('runs the first tick at once and the next one an interval after it ended', async () => {
    const { log } = capture();
    const tick = vi.fn(() => Promise.resolve<ProcessOutcome[]>([]));
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });

    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(tick).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(tick).toHaveBeenCalledTimes(3);

    await timer.stop();
  });

  test('counts the interval from the end of a tick, not from its start', async () => {
    const { log } = capture();
    const tick = vi.fn(
      () =>
        new Promise<ProcessOutcome[]>((resolve) => {
          setTimeout(() => {
            resolve([]);
          }, 4_000);
        }),
    );
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });

    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    // The first tick ends at 4 s, so the next comes at 14 s.
    await vi.advanceTimersByTimeAsync(13_999);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(4_000);
    await timer.stop();
  });

  test('never overlaps a tick that lasts longer than the interval', async () => {
    const { log } = capture();
    let active = 0;
    let widest = 0;
    const tick = vi.fn(() => {
      active += 1;
      widest = Math.max(widest, active);
      return new Promise<ProcessOutcome[]>((resolve) => {
        setTimeout(() => {
          active -= 1;
          resolve([]);
        }, 12_000);
      });
    });
    const timer = startMediaTimer({ intervalSeconds: 5, tick, log });

    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(11_999);
    expect(tick).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(tick.mock.calls.length).toBeGreaterThan(1);
    expect(widest).toBe(1);

    await vi.advanceTimersByTimeAsync(12_000);
    await timer.stop();
  });

  test('writes one line per outcome with the asset, the state and, when failed, the failure', async () => {
    const { lines, log } = capture();
    const tick = vi.fn(() => Promise.resolve([READY, FAILED, MISSING]));
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });

    await vi.advanceTimersByTimeAsync(0);

    const processed = lines.filter((line) => line['msg'] === 'media processed');
    expect(processed).toHaveLength(3);
    expect(lines).toHaveLength(3);
    expect(processed[0]).toMatchObject({ asset: READY.id, state: 'ready' });
    expect(ownFields(processed[0] ?? {})).toEqual(['asset', 'state']);
    expect(processed[1]).toMatchObject({ asset: FAILED.id, state: 'failed', failure: 'decode' });
    expect(ownFields(processed[1] ?? {})).toEqual(['asset', 'failure', 'state']);
    // An original that is not in the store is logged with its failure as the pipeline gives it.
    expect(processed[2]).toMatchObject({ asset: MISSING.id, state: 'failed', failure: 'missing' });
    expect(ownFields(processed[2] ?? {})).toEqual(['asset', 'failure', 'state']);

    await timer.stop();
  });

  test('writes no line for a tick that processed nothing', async () => {
    const { lines, log } = capture();
    const timer = startMediaTimer({
      intervalSeconds: 10,
      tick: () => Promise.resolve<ProcessOutcome[]>([]),
      log,
    });

    await vi.advanceTimersByTimeAsync(25_000);

    expect(lines).toEqual([]);
    await timer.stop();
  });

  test('writes one line for a tick that throws, with the name of the error and nothing of its message', async () => {
    const { lines, log } = capture();
    const tick = vi.fn(() => Promise.reject(new TypeError('secret-looking-message')));
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });

    await vi.advanceTimersByTimeAsync(0);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ msg: 'media processing failed', error: 'TypeError' });
    expect(ownFields(lines[0] ?? {})).toEqual(['error']);
    expect(JSON.stringify(lines)).not.toContain('secret-looking-message');

    await timer.stop();
  });

  test('says what a round processed before it says what stopped it', async () => {
    const { lines, log } = capture();
    const stopped = new pg.DatabaseError('terminating connection', 0, 'error');
    stopped.code = '57P01';
    const outcomes: ProcessOutcome[] = [
      { id: 'asset-1', state: 'ready' },
      { id: 'asset-2', state: 'failed', failure: 'missing' },
    ];
    const timer = startMediaTimer({
      intervalSeconds: 10,
      tick: () => Promise.reject(new PendingError(outcomes, stopped)),
      log,
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(lines.map((line) => line['msg'])).toEqual([
      'media processed',
      'media processed',
      'media processing failed',
    ]);
    expect(lines[0]).toMatchObject({ asset: 'asset-1', state: 'ready' });
    expect(lines[1]).toMatchObject({ asset: 'asset-2', state: 'failed', failure: 'missing' });
    // The line of the failure speaks of the error that stopped an image, not of the wrapper.
    expect(lines[2]).toMatchObject({ error: stopped.name, code: '57P01' });
    expect(JSON.stringify(lines)).not.toContain('terminating connection');

    await timer.stop();
  });

  test('adds the code of a database error to the line', async () => {
    const { lines, log } = capture();
    const failure = new pg.DatabaseError('terminating connection', 0, 'error');
    failure.code = '57P01';
    const timer = startMediaTimer({
      intervalSeconds: 10,
      tick: () => Promise.reject(failure),
      log,
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      msg: 'media processing failed',
      error: failure.name,
      code: '57P01',
    });
    expect(JSON.stringify(lines)).not.toContain('terminating connection');

    await timer.stop();
  });

  test('runs the next tick as usual after a tick that threw', async () => {
    const { lines, log } = capture();
    const tick = vi
      .fn<() => Promise<ProcessOutcome[]>>()
      .mockRejectedValueOnce(new Error('first one fails'))
      .mockResolvedValue([READY]);
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });

    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(tick).toHaveBeenCalledTimes(2);
    expect(lines.map((line) => line['msg'])).toEqual([
      'media processing failed',
      'media processed',
    ]);

    await timer.stop();
  });

  test('stop during a tick resolves after the tick ends and no tick follows', async () => {
    const { log } = capture();
    const running = deferred<ProcessOutcome[]>();
    const tick = vi.fn(() => running.promise);
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });
    await vi.advanceTimersByTimeAsync(0);
    expect(tick).toHaveBeenCalledTimes(1);

    let stopped = false;
    const stopping = timer.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(stopped).toBe(false);

    running.resolve([READY]);
    await stopping;
    expect(stopped).toBe(true);

    await vi.advanceTimersByTimeAsync(100_000);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  test('stop between two ticks cancels the next one', async () => {
    const { log } = capture();
    const tick = vi.fn(() => Promise.resolve<ProcessOutcome[]>([]));
    const timer = startMediaTimer({ intervalSeconds: 10, tick, log });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tick).toHaveBeenCalledTimes(1);

    await timer.stop();
    await vi.advanceTimersByTimeAsync(100_000);

    expect(tick).toHaveBeenCalledTimes(1);
  });

  test('stop resolves when the tick in progress fails', async () => {
    const { log } = capture();
    const running = deferred<ProcessOutcome[]>();
    const timer = startMediaTimer({
      intervalSeconds: 10,
      tick: () => running.promise.then(() => Promise.reject(new Error('late failure'))),
      log,
    });
    await vi.advanceTimersByTimeAsync(0);

    const stopping = timer.stop();
    running.resolve([]);

    await expect(stopping).resolves.toBeUndefined();
  });
});

describe('run, the media settings', () => {
  function harness(env: Record<string, string>) {
    const lines: string[] = [];
    const signals = new EventEmitter();
    const exit = run({ env, write: (line) => lines.push(line), signals });
    const messages = (): Line[] => lines.map((line) => JSON.parse(line) as Line);
    return { exit, signals, messages, lines };
  }

  test('without the media settings logs started, media processing off and, at a signal, stopped', async () => {
    const { exit, signals, messages } = harness({});
    await vi.waitFor(() => {
      expect(messages().map((line) => line['msg'])).toEqual(['started', 'media processing off']);
    });

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(messages().map((line) => line['msg'])).toEqual([
      'started',
      'media processing off',
      'stopped',
    ]);
    expect(messages()[2]).toMatchObject({ signal: 'SIGTERM' });
  });

  test('logs media processing off once', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'info' });
    await vi.waitFor(() => {
      expect(messages().length).toBeGreaterThanOrEqual(2);
    });
    signals.emit('SIGINT');
    await exit;

    expect(messages().filter((line) => line['msg'] === 'media processing off')).toHaveLength(1);
  });

  test('with a private directory that does not exist logs invalid settings naming it and returns 1', async () => {
    const directory = '/nonexistent-media-directory-for-a-test/private';
    const { exit, signals, lines, messages } = harness({
      DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
      FILES_PRIVATE_DIR: directory,
    });

    await expect(exit).resolves.toBe(1);

    const invalid = messages().filter((line) => line['msg'] === 'invalid settings');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({
      level: 'error',
      service: 'worker',
      settings: 'FILES_PRIVATE_DIR',
    });
    expect(lines.join('\n')).not.toContain(directory);
    expect(lines.join('\n')).not.toContain('pw-placeholder');
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  test('with a private directory that is a file logs invalid settings naming it and returns 1', async () => {
    const { exit, messages } = harness({
      DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
      FILES_PRIVATE_DIR: '/etc/hosts',
    });

    await expect(exit).resolves.toBe(1);

    expect(messages().filter((line) => line['msg'] === 'invalid settings')).toMatchObject([
      { settings: 'FILES_PRIVATE_DIR' },
    ]);
  });

  test('with one media setting alone logs invalid settings naming the other and returns 1', async () => {
    const { exit, messages } = harness({ FILES_PRIVATE_DIR: '/srv/files/private' });

    await expect(exit).resolves.toBe(1);

    expect(messages()).toMatchObject([
      { level: 'error', msg: 'invalid settings', settings: 'DATABASE_WORKER_URL' },
    ]);
  });
});
