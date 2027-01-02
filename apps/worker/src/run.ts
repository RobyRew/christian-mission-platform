import { statSync } from 'node:fs';

import { createLogger } from '@platform/core/log';
import { type Environment, SettingsError } from '@platform/core/settings';
import { createPool } from '@platform/db/client';

import { loadConfig, type WorkerConfig } from './config.ts';
import { startMail } from './mail/start.ts';
import { handlersFor, schedulesFor, slowHandlersFor } from './queue/kinds.ts';
import { type Queue, type QueueOptions, type QueuePool, startQueue } from './queue/loop.ts';
import { resolveActor } from './queue/resolver.ts';
import { type SignalSource, untilEnded, untilShutdownSignal } from './shutdown.ts';

export interface RunOptions {
  env: Environment;
  /** Receives each log line. Defaults to standard output. */
  write?: (line: string) => void;
  /** Where stop signals come from. Defaults to the process. */
  signals?: SignalSource;
  /** Starts the job queue. Defaults to `startQueue`; a test gives its own queue. */
  startQueue?: typeof startQueue;
}

/**
 * The most connections the queue's pool holds open (docs/slices/P0-09.md, decision 25). The loop runs one
 * job at a time and takes one connection at a time; the pool is its own even when another part of the
 * worker opens one on the same address.
 */
const QUEUE_POOL_SIZE = 2;

/** Whether `path` names a directory. Read synchronously, so that nothing is awaited before `started`. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}

/** A promise that never resolves: the overrun of a worker that runs no queue. */
const NEVER = new Promise<void>(() => undefined);

/**
 * Runs the worker until it receives a stop signal and returns the process exit code.
 *
 * Settings that cannot be used are reported as one log line naming them, and the worker does not start.
 * With the database address the job queue runs from the start (docs/slices/P0-09.md); with the private
 * directory too, so does its `media-processing` job, which processes pending images
 * (docs/slices/P1-03.md), and with the organisation's name, the two origins and the mail settings its two
 * staff notices, which the worker says once are off otherwise (docs/slices/P1-14.md, ruling 16). With both
 * directories, the organisation's name and the public site's origin it draws the pictures people share
 * (docs/slices/P1-21.md), and says once otherwise that they are off. Without the
 * address the worker says once that the queue is off. At a stop signal the job in progress ends before
 * `stopped` is logged, and the exit code is 0. With the mail settings the lane sends from the outbox from the
 * start (docs/slices/P0-08.md), and at a stop signal the message in flight ends before `stopped`. With a
 * reading service a second queue runs beside the first, on a pool of its own, for the readings of receipts
 * alone (`slowHandlersFor`), and is stopped with it.
 *
 * When a job's attempt outruns its lease (the queue's `overrun`), before a stop signal or while the job in
 * progress is awaited after one, `stopped` is logged at level `error` with the reason `job overrun` and the
 * exit code is 1, without waiting for the handler or the pool: the handler cannot be stopped and would keep
 * the process open, so the caller ends the process (main.ts), and the job comes back through its lease
 * once the worker is started again.
 */
export async function run(options: RunOptions): Promise<number> {
  const write = options.write === undefined ? {} : { write: options.write };

  let config: WorkerConfig;
  try {
    config = loadConfig(options.env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    createLogger({ service: 'worker', ...write }).error('invalid settings', {
      settings: error.settings.join(','),
    });
    return 1;
  }

  const log = createLogger({ service: 'worker', level: config.logLevel, ...write });
  const { media, pictures, publicDir } = config;
  if (media !== undefined && !isDirectory(media.privateDir)) {
    log.error('invalid settings', { settings: 'FILES_PRIVATE_DIR' });
    return 1;
  }
  if (publicDir !== undefined && !isDirectory(publicDir)) {
    log.error('invalid settings', { settings: 'FILES_PUBLIC_DIR' });
    return 1;
  }

  log.info('started');
  const pools: QueuePool[] = [];
  const queues: Queue[] = [];
  if (config.queue === undefined) {
    log.info('queue off');
  } else {
    const { databaseUrl, pollSeconds } = config.queue;
    const start = options.startQueue ?? startQueue;
    const startLane = (lane: Pick<QueueOptions, 'handlers' | 'schedules'>): void => {
      const pool = createPool(databaseUrl, QUEUE_POOL_SIZE);
      pools.push(pool);
      // A job that acts for a person runs as the actor the database gives for that person at each attempt.
      queues.push(start({ pool, ...lane, resolveActor, pollSeconds, log }));
    };
    const handlers = handlersFor({
      privateDir: media?.privateDir,
      publicDir,
      notices: config.notices,
      push: config.push,
      chat: config.chat,
      rates: config.rates,
      pictures,
    });
    startLane({ handlers, schedules: schedulesFor(handlers) });
    const slow = slowHandlersFor({ privateDir: media?.privateDir, reader: config.reader });
    if (slow.length > 0) startLane({ handlers: slow, schedules: [] });
  }
  if (media === undefined) log.info('media processing off');
  if (config.notices === undefined) log.info('notices off');
  if (pictures === undefined) log.info('season pictures off');
  const mail = config.mail === undefined ? undefined : startMail(config.mail, log);
  if (mail === undefined) log.warn('mail lane off');

  const ending = await untilEnded({
    signal: untilShutdownSignal(options.signals),
    overrun: queues.length === 0 ? NEVER : Promise.race(queues.map((queue) => queue.overrun)),
    stop: async () => {
      await Promise.all(queues.map((queue) => queue.stop()));
    },
  });
  if (ending === 'overrun') {
    log.error('stopped', { reason: 'job overrun' });
    return 1;
  }
  await mail?.stop();
  await Promise.all(pools.map((pool) => pool.end()));
  log.info('stopped', { signal: ending });
  return 0;
}
