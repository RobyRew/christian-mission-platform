import { EventEmitter } from 'node:events';

import { SEASON_ADVANCE_JOB } from '@platform/db/queue';
import { describe, expect, test, vi } from 'vitest';

import type { startQueue } from './queue/loop.ts';
import { resolveActor } from './queue/resolver.ts';
import { run } from './run.ts';

function harness(env: Record<string, string>, start?: typeof startQueue) {
  const lines: string[] = [];
  const signals = new EventEmitter();
  const exit = run({
    env,
    write: (line) => lines.push(line),
    signals,
    ...(start === undefined ? {} : { startQueue: start }),
  });
  const messages = (): unknown[] => lines.map((line) => JSON.parse(line) as unknown);
  return { exit, signals, messages };
}

describe('run', () => {
  test('logs the start, waits for a stop signal, logs the stop and returns 0', async () => {
    const { exit, signals, messages } = harness({});

    // Without a database address the worker says once, after `started`, that it has no queue and so
    // processes no image; without the mail host it says that the mail lane is off, at level warn.
    expect(messages()).toMatchObject([
      { level: 'info', service: 'worker', msg: 'started' },
      { level: 'info', service: 'worker', msg: 'queue off' },
      { level: 'info', service: 'worker', msg: 'media processing off' },
      { level: 'warn', service: 'worker', msg: 'mail lane off' },
    ]);

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(messages()).toMatchObject([
      { msg: 'started' },
      { msg: 'queue off' },
      { msg: 'media processing off' },
      { msg: 'mail lane off' },
      { level: 'info', msg: 'stopped', signal: 'SIGTERM' },
    ]);
  });

  test('logs mail lane off at level warn after the other lines of start-up when MAIL_SMTP_HOST is not set, and returns 0 at SIGTERM', async () => {
    const { exit, signals, messages } = harness({ MAIL_FROM: 'missions@example.org' });

    expect(messages().map((line) => (line as { msg: string }).msg)).toEqual([
      'started',
      'queue off',
      'media processing off',
      'mail lane off',
    ]);
    expect(messages().at(-1)).toMatchObject({ level: 'warn', service: 'worker' });

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
  });

  test('returns 1 and names MAIL_FROM, with no lane started, when MAIL_SMTP_HOST is set and MAIL_FROM is not', async () => {
    const { exit, signals, messages } = harness({
      MAIL_SMTP_HOST: 'smtp.example.org',
      ORG_NAME: 'Example Mission',
      DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
    });

    await expect(exit).resolves.toBe(1);
    expect(messages()).toMatchObject([
      { level: 'error', service: 'worker', msg: 'invalid settings', settings: 'MAIL_FROM' },
    ]);
    expect(JSON.stringify(messages())).not.toContain('pw-placeholder');
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  test('applies the configured log level', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'error' });

    signals.emit('SIGINT');

    await expect(exit).resolves.toBe(0);
    expect(messages()).toEqual([]);
  });

  test('returns 1 and names the setting, not its value, when a setting cannot be used', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'secret-looking-value' });

    await expect(exit).resolves.toBe(1);
    expect(messages()).toMatchObject([
      { level: 'error', service: 'worker', msg: 'invalid settings', settings: 'LOG_LEVEL' },
    ]);
    expect(JSON.stringify(messages())).not.toContain('secret-looking-value');
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  // An address in form: createPool opens no connection until one is asked for, and the queue below asks
  // for none.
  const ADDRESS = 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none';

  test("starts the queue with the resolver that reads a person's actor from the database", async () => {
    let given: Parameters<typeof startQueue>[0] | undefined;
    const start: typeof startQueue = (options) => {
      given = options;
      return {
        stop: () => Promise.resolve(),
        idle: () => Promise.resolve(),
        overrun: new Promise<void>(() => undefined),
      };
    };
    const { exit, signals } = harness({ DATABASE_WORKER_URL: ADDRESS }, start);

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    // Without it the worker would claim no job of a kind that runs as a person.
    expect(given?.resolveActor).toBe(resolveActor);
    expect(given?.pollSeconds).toBe(5);
    // Without FILES_PRIVATE_DIR no image is processed: the season-advance job is all the queue runs, on its
    // schedule (docs/slices/P1-01.md, decision 8).
    expect(given?.handlers.map((handler) => handler.kind.kind)).toEqual([SEASON_ADVANCE_JOB.kind]);
    expect(given?.schedules.map((schedule) => [schedule.name, schedule.kind.kind])).toEqual([
      ['season-advance', SEASON_ADVANCE_JOB.kind],
    ]);
  });

  /**
   * A queue whose `overrun` resolves when the test says, whose `stop()` never ends, and whose pool's `end()`
   * never ends either: `run` returns only if it awaits neither.
   */
  function overrunningQueue(): {
    start: typeof startQueue;
    overrun(): void;
    stop: () => Promise<void>;
    ended: () => void;
  } {
    let overrun: () => void = () => undefined;
    const overran = new Promise<void>((resolve) => {
      overrun = resolve;
    });
    const stop = vi.fn(() => new Promise<void>(() => undefined));
    const ended = vi.fn();
    const start: typeof startQueue = (options) => {
      // The form of `end` that `run` calls: the one with no callback, which gives a promise.
      const pool: { end(): Promise<void> } = options.pool;
      vi.spyOn(pool, 'end').mockImplementation(() => {
        ended();
        return new Promise<void>(() => undefined);
      });
      return { stop, idle: () => Promise.resolve(), overrun: overran };
    };
    return {
      start,
      overrun: () => {
        overrun();
      },
      stop,
      ended,
    };
  }

  test('after a job overrun, logs stopped at level error with the reason and returns 1, awaiting neither stop nor the end of the pool', async () => {
    const queue = overrunningQueue();
    const { exit, signals, messages } = harness({ DATABASE_WORKER_URL: ADDRESS }, queue.start);

    queue.overrun();

    await expect(exit).resolves.toBe(1);
    expect(messages()).toMatchObject([
      { level: 'info', msg: 'started' },
      { level: 'info', msg: 'media processing off' },
      { level: 'warn', msg: 'mail lane off' },
      { level: 'error', msg: 'stopped', reason: 'job overrun' },
    ]);
    expect(queue.stop).not.toHaveBeenCalled();
    expect(queue.ended).not.toHaveBeenCalled();
    // Releases the timer that holds the process open until a signal.
    signals.emit('SIGTERM');
  });

  test('after a stop signal, returns 1 at a job overrun while stop is awaited, without the end of the pool', async () => {
    const queue = overrunningQueue();
    const { exit, signals, messages } = harness({ DATABASE_WORKER_URL: ADDRESS }, queue.start);

    signals.emit('SIGTERM');
    await vi.waitFor(() => {
      expect(queue.stop).toHaveBeenCalledTimes(1);
    });
    queue.overrun();

    await expect(exit).resolves.toBe(1);
    expect(messages().at(-1)).toMatchObject({
      level: 'error',
      msg: 'stopped',
      reason: 'job overrun',
    });
    expect(queue.ended).not.toHaveBeenCalled();
  });
});
