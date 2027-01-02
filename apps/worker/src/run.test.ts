import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  APPLICATION_DIGEST_JOB,
  CONTACT_ALERTS_JOB,
  ERASURE_JOB,
  PAGE_SCHEDULE_JOB,
  RETENTION_JOB,
  SEASON_ADVANCE_JOB,
  SEASON_PICTURES_JOB,
  TASK_DUE_JOB,
  EVENT_REMINDERS_JOB,
} from '@platform/db/queue';
import { afterAll, describe, expect, test, vi } from 'vitest';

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
    // processes no image and writes no staff notice; without the mail host it says that the mail lane is
    // off, at level warn.
    expect(messages()).toMatchObject([
      { level: 'info', service: 'worker', msg: 'started' },
      { level: 'info', service: 'worker', msg: 'queue off' },
      { level: 'info', service: 'worker', msg: 'media processing off' },
      { level: 'info', service: 'worker', msg: 'notices off' },
      { level: 'info', service: 'worker', msg: 'season pictures off' },
      { level: 'warn', service: 'worker', msg: 'mail lane off' },
    ]);

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(messages()).toMatchObject([
      { msg: 'started' },
      { msg: 'queue off' },
      { msg: 'media processing off' },
      { msg: 'notices off' },
      { msg: 'season pictures off' },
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
      'notices off',
      'season pictures off',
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
    // Without FILES_PRIVATE_DIR no image is processed: the season-advance job, the scheduled publications
    // of pages, the tasks due and the two lanes of the data lifecycle are all the queue runs, on their
    // schedules (docs/slices/P1-01.md, decision 8; P2-10.md; P4-02.md).
    expect(given?.handlers.map((handler) => handler.kind.kind)).toEqual([
      SEASON_ADVANCE_JOB.kind,
      PAGE_SCHEDULE_JOB.kind,
      TASK_DUE_JOB.kind,
      EVENT_REMINDERS_JOB.kind,
      RETENTION_JOB.kind,
      ERASURE_JOB.kind,
    ]);
    expect(given?.schedules.map((schedule) => [schedule.name, schedule.kind.kind])).toEqual([
      ['season-advance', SEASON_ADVANCE_JOB.kind],
      ['page-schedule', PAGE_SCHEDULE_JOB.kind],
      ['task-due', TASK_DUE_JOB.kind],
      ['event-reminders', EVENT_REMINDERS_JOB.kind],
      ['retention', RETENTION_JOB.kind],
      ['erasure', ERASURE_JOB.kind],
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
      { level: 'info', msg: 'notices off' },
      { level: 'info', msg: 'season pictures off' },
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

// docs/slices/P1-14.md, decision 24 and ruling 16: the digest and the alerts run when the queue is on, the
// settings their messages are written from are set and the mail lane that sends them runs; otherwise the
// worker says so once and runs as before.
describe('the staff notices', () => {
  const DATABASE = 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none';
  const NOTICES = {
    ORG_NAME: 'Example Mission',
    APP_ORIGIN: 'https://app.example.org',
    WEB_ORIGIN: 'https://www.example.org',
  };
  // The lane looks for its rows on the address above, which takes no connection, so it sends nothing.
  const MAIL = { MAIL_SMTP_HOST: '127.0.0.1', MAIL_FROM: 'missions@example.org' };

  /** Runs the worker with `env` up to a stop signal; gives what the queue was started with, and the log. */
  async function started(env: Record<string, string>): Promise<{
    kinds: string[];
    schedules: string[];
    off: unknown[];
  }> {
    const given: Parameters<typeof startQueue>[0][] = [];
    const start: typeof startQueue = (options) => {
      given.push(options);
      return {
        stop: () => Promise.resolve(),
        idle: () => Promise.resolve(),
        overrun: new Promise<void>(() => undefined),
      };
    };
    const { exit, signals, messages } = harness(env, start);
    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);
    return {
      kinds: given.flatMap((options) => options.handlers.map((handler) => handler.kind.kind)),
      schedules: given.flatMap((options) => options.schedules.map((schedule) => schedule.name)),
      off: messages().filter((line) => (line as { msg: string }).msg === 'notices off'),
    };
  }

  test('both run on their schedules with the database, the three settings and the mail lane', async () => {
    const { kinds, schedules, off } = await started({
      DATABASE_WORKER_URL: DATABASE,
      ...NOTICES,
      ...MAIL,
    });

    expect(kinds).toContain(APPLICATION_DIGEST_JOB.kind);
    expect(kinds).toContain(CONTACT_ALERTS_JOB.kind);
    expect(schedules).toContain('application-digest');
    expect(schedules).toContain('contact-alerts');
    // What ran before runs beside them.
    expect(kinds).toContain(SEASON_ADVANCE_JOB.kind);
    expect(off).toEqual([]);
  });

  test.each([
    ['APP_ORIGIN', { ORG_NAME: NOTICES.ORG_NAME, WEB_ORIGIN: NOTICES.WEB_ORIGIN, ...MAIL }],
    // What they would queue without the lane would all go out, out of date, the day the lane starts.
    ['MAIL_SMTP_HOST', { ...NOTICES, MAIL_FROM: MAIL.MAIL_FROM }],
  ])('neither runs without %s, and the worker says notices off once', async (_name, env) => {
    const { kinds, schedules, off } = await started({ DATABASE_WORKER_URL: DATABASE, ...env });

    expect(kinds).toEqual([
      SEASON_ADVANCE_JOB.kind,
      PAGE_SCHEDULE_JOB.kind,
      TASK_DUE_JOB.kind,
      EVENT_REMINDERS_JOB.kind,
      RETENTION_JOB.kind,
      ERASURE_JOB.kind,
    ]);
    expect(schedules).toEqual([
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
    ]);
    expect(off).toHaveLength(1);
    expect(off[0]).toMatchObject({ level: 'info', service: 'worker' });
  });

  test('without a database the worker says notices off once, whatever the other settings are', async () => {
    const { kinds, off } = await started({ ...NOTICES, MAIL_FROM: MAIL.MAIL_FROM });

    expect(kinds).toEqual([]);
    expect(off).toHaveLength(1);
  });

  test('a setting of theirs out of form is named, and the worker does not start', async () => {
    const { exit, messages } = harness({
      DATABASE_WORKER_URL: DATABASE,
      ...NOTICES,
      APP_ORIGIN: 'secret-looking-value',
    });

    await expect(exit).resolves.toBe(1);
    expect(messages()).toMatchObject([
      { level: 'error', msg: 'invalid settings', settings: 'APP_ORIGIN' },
    ]);
    expect(JSON.stringify(messages())).not.toContain('secret-looking-value');
  });
});

// docs/slices/P1-21.md, "The worker's store": the pictures are drawn when the queue is on, both stores are there and
// the worker is told whose they are and where their codes lead.
describe('the pictures people share', () => {
  const directory = mkdtempSync(join(tmpdir(), 'worker-pictures-'));
  afterAll(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  const SETTINGS = {
    DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
    FILES_PRIVATE_DIR: directory,
    FILES_PUBLIC_DIR: directory,
    ORG_NAME: 'Example Mission',
    WEB_ORIGIN: 'https://www.example.org',
  };

  async function started(env: Record<string, string>): Promise<{
    lanes: { kinds: string[]; schedules: string[] }[];
    messages: string[];
  }> {
    const lanes: { kinds: string[]; schedules: string[] }[] = [];
    const { exit, signals, messages } = harness(env, ({ handlers, schedules }) => {
      lanes.push({
        kinds: handlers.map((handler) => handler.kind.kind),
        schedules: schedules.map((schedule) => schedule.name),
      });
      return {
        stop: () => Promise.resolve(),
        idle: () => Promise.resolve(),
        overrun: new Promise<void>(() => undefined),
      };
    });
    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);
    return { lanes, messages: messages().map((line) => (line as { msg: string }).msg) };
  }

  test('are drawn on their schedule in the lane of the uploads, never beside it', async () => {
    const { lanes, messages } = await started({
      ...SETTINGS,
      RECEIPT_READER: 'cloudflare',
      RECEIPT_READER_CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
      RECEIPT_READER_CLOUDFLARE_TOKEN: 'example-token-of-the-tests-0123456789',
    });

    expect(lanes).toHaveLength(2);
    expect(lanes[0]?.kinds).toEqual(
      expect.arrayContaining([SEASON_PICTURES_JOB.kind, 'media-processing']),
    );
    expect(lanes[0]?.schedules).toContain('season-pictures');
    expect(lanes[1]?.kinds).not.toContain(SEASON_PICTURES_JOB.kind);
    expect(messages).not.toContain('season pictures off');
  });

  test.each(['FILES_PRIVATE_DIR', 'FILES_PUBLIC_DIR', 'ORG_NAME', 'WEB_ORIGIN'] as const)(
    'are not drawn without %s, and the worker says so once',
    async (name) => {
      const env = Object.fromEntries(Object.entries(SETTINGS).filter(([key]) => key !== name));
      const { lanes, messages } = await started(env);

      expect(lanes[0]?.kinds).not.toContain(SEASON_PICTURES_JOB.kind);
      expect(lanes[0]?.schedules).not.toContain('season-pictures');
      expect(messages.filter((message) => message === 'season pictures off')).toHaveLength(1);
    },
  );

  // Without the settings of the pictures too: the erasures delete from it (docs/hardening.md, H7).
  test.each([SETTINGS, { DATABASE_WORKER_URL: SETTINGS.DATABASE_WORKER_URL }])(
    'a public directory that is not there is named, and the worker does not start',
    async (settings) => {
      const { exit, messages } = harness({ ...settings, FILES_PUBLIC_DIR: `${directory}/none` });

      await expect(exit).resolves.toBe(1);
      expect(messages()).toMatchObject([
        { level: 'error', msg: 'invalid settings', settings: 'FILES_PUBLIC_DIR' },
      ]);
    },
  );
});
