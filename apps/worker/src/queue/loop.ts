/**
 * The queue's loop (docs/slices/P0-09.md, decisions 3, 4, 9 to 12, 18, 19, 21, 22, 24 to 27, and the
 * rulings of its section "After the review"): one job at a time, by polling the `job` table.
 *
 * Each turn queues the jobs of the schedules whose slot has come, purges old finished jobs at most once an
 * hour, ends as dead the running jobs past their lease whose attempts are spent, then claims one due job of
 * a kind this worker has a handler for and runs it under the job's context. Each of those steps is tried
 * apart: one that throws is one `queue error` line naming it, and the turn goes on to the next. With no job
 * due it waits `pollSeconds`. No line it writes holds a job's payload or an error's message: a job's fields
 * are its kind, id and attempt, and an error is its summary (`errorSummary`).
 */
import { type Actor, ownContext, plainContext } from '@platform/core/access/authorize';
import type { LogFields, Logger } from '@platform/core/log';
import type { createPool, PoolClient } from '@platform/db/client';
import { type ActorContext, type Context, withContext } from '@platform/db/context';
import {
  type ClaimedJob,
  claimJob,
  completeJob,
  errorSummary,
  expireJobs,
  failJob,
  fireSchedule,
  type JobKind,
  purgeJobs,
  type Schedule,
} from '@platform/db/queue';

import type { JobHandler } from './kinds.ts';

/** The pool the queue takes its connections from: the driver's, as `createPool` makes it. */
export type QueuePool = ReturnType<typeof createPool>;

/**
 * Builds the `Actor` of the person a job acts for, at the start of each attempt, so that a role revoked
 * while the job waited is not carried into it (decision 3). `undefined` means the person has no actor any
 * more (suspended or erased). The worker's is `resolveActor` of `resolver.ts`. The connection it is given
 * is closed after it, never given back to the pool, so a transaction it leaves open ends with it.
 */
export type ResolveActor = (person: string, client: PoolClient) => Promise<Actor | undefined>;

export interface QueueOptions {
  pool: QueuePool;
  handlers: readonly JobHandler<unknown>[];
  schedules: readonly Schedule<unknown>[];
  /** Without it, jobs that run as a person are not claimed and wait. */
  resolveActor?: ResolveActor;
  /** Seconds to wait, when no job is due, before the next turn. */
  pollSeconds: number;
  log: Logger;
  /**
   * The clock that slots, and the hour between purges, are reckoned by. Defaults to the worker's
   * (decision 26).
   */
  now?: () => Date;
}

export interface Queue {
  /** Claims nothing more, ends the wait, and resolves when the job in progress, if any, has ended. */
  stop(): Promise<void>;
  /**
   * Ends the loop's wait and resolves at the end of the first turn that began after the call and ran no
   * job: by then every job that was due at the call, and that this worker claims, has run. A test queues its
   * jobs, awaits it and reads what they did. Once the loop has stopped it resolves at once.
   */
  idle(): Promise<void>;
  /**
   * Resolves when an attempt has run for the length of its job's lease. The loop cannot stop a handler, and
   * one left running beside the next attempt could undo that attempt's work, so the worker ends itself
   * when it resolves; the job then comes back through its lease. The loop claims nothing after it.
   */
  overrun: Promise<void>;
}

/** How often the loop deletes old finished jobs, in milliseconds. */
const PURGE_EVERY_MS = 60 * 60 * 1000;

/** The person a job acts for has no actor: the job ends dead without running (decision 3). */
class ActorGone extends Error {
  constructor() {
    super('The person the job acts for has no actor');
    this.name = 'ActorGone';
  }
}

/**
 * The actor recorded on the job is not the one its kind runs as: a person's kind queued under a system
 * context, a system's kind under a person or under another system. The job ends dead without running
 * ("After the review" 1).
 */
class ActorMisfit extends Error {
  constructor() {
    super('The actor of the job is not the one its kind runs as');
    this.name = 'ActorMisfit';
  }
}

/**
 * The person no longer holds the kind's permission plainly anywhere: its plain context names neither the
 * permission nor a place. The job ends dead without running ("After the review" 2).
 */
class PermissionGone extends Error {
  constructor() {
    super('The person the job acts for no longer holds its permission');
    this.name = 'PermissionGone';
  }
}

/** A stored payload its kind refuses: the job ends dead without running (decision 27). */
class PayloadInvalid extends Error {
  constructor() {
    super("The job's payload does not match its kind");
    this.name = 'PayloadInvalid';
  }
}

/** The attempt is no longer the job's: another attempt holds the row (decision 22). */
class LeaseLost extends Error {
  constructor() {
    super('The job was claimed again before this attempt ended');
    this.name = 'LeaseLost';
  }
}

/** Whether the actor recorded on a claimed job is the one its kind runs as. */
function actorFits(kind: JobKind<unknown>, actor: ClaimedJob['actor']): boolean {
  if (kind.runsAs === 'person') return 'person' in actor;
  return 'system' in actor && actor.system === kind.runsAs;
}

/** Whether a context opens anything: the permission for the organisation, or a place. */
function opensSomething(context: ActorContext): boolean {
  return (
    context.permissions.length > 0 ||
    context.regions.length > 0 ||
    context.seasons.length > 0 ||
    context.teams.length > 0
  );
}

/** The value `set_config` takes for a limit of `seconds`, in milliseconds. */
function millisecondsText(seconds: number): string {
  return String(seconds * 1000);
}

/**
 * Starts the loop and returns at once; the first turn begins straight away. The pool's `error` event (an
 * idle connection the server closed, or one out of the pool, which `createPool` passes on) is logged as
 * `queue error` rather than ending the process; the listener stays for as long as the pool lives, since an
 * unheard `error` event would end the process.
 */
export function startQueue(options: QueueOptions): Queue {
  const { pool, handlers, schedules, resolveActor, log } = options;
  const now = options.now ?? (() => new Date());
  const pollMs = options.pollSeconds * 1000;

  const byKind = new Map<string, JobHandler<unknown>>();
  for (const handler of handlers) byKind.set(handler.kind.kind, handler);
  const handledKinds = [...byKind.keys()];
  // A job that runs as a person needs a resolver to build its context; without one, its kind is not
  // claimed and its jobs wait for a worker that has one.
  const claimableKinds = handlers
    .filter((handler) => handler.kind.runsAs !== 'person' || resolveActor !== undefined)
    .map((handler) => handler.kind.kind);

  pool.on('error', (error: unknown) => {
    log.error('queue error', { error: errorSummary(error) });
  });

  let stopping = false;
  let ended = false;
  let lastPurge: number | undefined;
  let wake: (() => void) | undefined;
  let turnsBegun = 0;
  let idleWaiters: { after: number; resolve: () => void }[] = [];
  let resolveOverrun: () => void = () => undefined;
  const overrun = new Promise<void>((resolve) => {
    resolveOverrun = resolve;
  });

  function fieldsOf(job: { kind: string; id: string; attempt: number }): LogFields {
    return { kind: job.kind, id: job.id, attempt: job.attempt };
  }

  /** Waits `pollMs`, or less when `stop()` or `idle()` is called meanwhile. */
  function pause(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        wake = undefined;
        resolve();
      }, pollMs);
      wake = () => {
        clearTimeout(timer);
        wake = undefined;
        resolve();
      };
    });
  }

  /** Records a failed attempt and writes its one line. */
  async function fail(job: ClaimedJob, error: unknown, final: boolean): Promise<void> {
    const outcome = await failJob(pool, job, error, { final });
    const fields = fieldsOf(job);
    if (outcome === 'lost') {
      log.warn('job lease lost', fields);
      return;
    }
    const summary = errorSummary(error);
    if (outcome === 'retry') log.warn('job retry', { ...fields, error: summary });
    else log.error('job dead', { ...fields, error: summary });
  }

  /** The person's actor, from the resolver, on a connection that is closed after it. */
  async function resolvedActor(person: string, resolve: ResolveActor): Promise<Actor | undefined> {
    const client = await pool.connect();
    try {
      return await resolve(person, client);
    } finally {
      // Closed rather than given back: the resolver may have left a transaction open, and a rollback sent
      // outside one is a warning in the server's log at every job ("After the review" 4).
      client.release(true);
    }
  }

  /**
   * The context a claimed job runs under, or the error that ends it dead without running: `ActorGone` when
   * its person has no actor, `PermissionGone` when the person no longer holds the kind's permission.
   */
  async function contextOf(
    job: ClaimedJob,
    handler: JobHandler<unknown>,
  ): Promise<Context | ActorGone | PermissionGone> {
    const { actor } = job;
    if ('system' in actor) return { system: actor.system };
    if (resolveActor === undefined) {
      // Not reached: a person's kind is claimed only with a resolver.
      throw new Error('A job that runs as a person was claimed without a resolver');
    }
    const resolved = await resolvedActor(actor.person, resolveActor);
    if (resolved === undefined) return new ActorGone();
    const { permission } = handler.kind;
    if (permission === undefined) return { actor: ownContext(resolved) };
    const context = plainContext(resolved, permission);
    return opensSomething(context) ? { actor: context } : new PermissionGone();
  }

  /** Runs a `'job'` kind's handler in the job's transaction, in which the job is marked done. */
  async function inJobTransaction(
    job: ClaimedJob,
    handler: JobHandler<unknown>,
    view: { id: string; payload: unknown; attempt: number },
    context: Context,
  ): Promise<void> {
    await withContext(pool, context, async (client: PoolClient) => {
      // The handler may sit idle inside the transaction for the length of the lease, not the pool's
      // 60 seconds; the setting ends with the transaction.
      await client.query("select set_config('idle_in_transaction_session_timeout', $1, true)", [
        millisecondsText(job.leaseSeconds),
      ]);
      await handler.handle(view, { client, context, log });
      if (!(await completeJob(client, job))) throw new LeaseLost();
    });
  }

  /** Runs an `'own'` kind's handler on a connection in no transaction, then marks the job done. */
  async function inOwnTransactions(
    job: ClaimedJob,
    handler: JobHandler<unknown>,
    view: { id: string; payload: unknown; attempt: number },
    context: Context,
  ): Promise<void> {
    const client = await pool.connect();
    try {
      // The handler's transactions may sit idle for the length of the lease. Set on the session, which
      // ends when the connection is closed below.
      await client.query("select set_config('idle_in_transaction_session_timeout', $1, false)", [
        millisecondsText(job.leaseSeconds),
      ]);
      await handler.handle(view, { client, context, log });
    } finally {
      // Closed rather than given back, whatever the handler did: it begins and ends transactions of its
      // own and may have left one open ("After the review" 4).
      client.release(true);
    }
    if (!(await completeJob(pool, job))) throw new LeaseLost();
  }

  /** Runs one claimed job and writes the line of its outcome. Throws only for an error of the database. */
  async function runJob(job: ClaimedJob): Promise<void> {
    const handler = byKind.get(job.kind);
    if (handler === undefined) {
      // Not reached: the claim names only kinds with a handler.
      throw new Error('A job of a kind without a handler was claimed');
    }
    try {
      if (!actorFits(handler.kind, job.actor)) {
        await fail(job, new ActorMisfit(), true);
        return;
      }
      const parsed = handler.kind.payload.safeParse(job.payload);
      if (!parsed.success) {
        await fail(job, new PayloadInvalid(), true);
        return;
      }
      const context = await contextOf(job, handler);
      if (context instanceof Error) {
        await fail(job, context, true);
        return;
      }
      const view = { id: job.id, payload: parsed.data, attempt: job.attempt };
      if (handler.kind.transaction === 'job') await inJobTransaction(job, handler, view, context);
      else await inOwnTransactions(job, handler, view, context);
      log.debug('job done', fieldsOf(job));
    } catch (error) {
      if (error instanceof LeaseLost) {
        log.warn('job lease lost', fieldsOf(job));
        return;
      }
      await fail(job, error, false);
    }
  }

  /**
   * Runs a step of a turn; one that throws is one `queue error` line naming it, and the turn goes on.
   * Gives back what the step gave, or `undefined` when it threw.
   */
  async function step<T>(fields: LogFields, work: () => Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      log.error('queue error', { ...fields, error: errorSummary(error) });
      return undefined;
    }
  }

  /** Claims one job and runs it. True when a job was claimed, so that the next turn comes without a pause. */
  async function claimAndRun(): Promise<boolean> {
    if (stopping || claimableKinds.length === 0) return false;
    // Taken before the claim is sent: the lease runs from the claim's statement on the server, so an
    // attempt counted from the answer would outlive its lease by the round trip before the overrun.
    // Measured on the clock that never steps back or forth, not on the time of day.
    const sentAt = performance.now();
    const job = await step({ step: 'claim' }, () => claimJob(pool, claimableKinds));
    if (job === undefined) return false;
    // The attempt may last as long as its lease; past it another attempt may begin beside it.
    const left = Math.max(0, sentAt + job.leaseSeconds * 1000 - performance.now());
    const timer = setTimeout(() => {
      log.error('job overrun', fieldsOf(job));
      stopping = true;
      resolveOverrun();
    }, left);
    try {
      await step({ step: 'job', ...fieldsOf(job) }, () => runJob(job));
    } finally {
      clearTimeout(timer);
    }
    return true;
  }

  /** One turn. True when a job was run. */
  async function turn(): Promise<boolean> {
    const at = now();
    for (const schedule of schedules) {
      await step({ step: 'schedule', schedule: schedule.name }, () =>
        fireSchedule(pool, schedule, at),
      );
    }
    if (lastPurge === undefined || at.getTime() - lastPurge >= PURGE_EVERY_MS) {
      // Counted before the purge runs, so that one that fails waits its hour too. The age of a finished
      // job is reckoned by the database's clock, which stamped its `finished_at`; the worker's clock only
      // spaces the purges.
      lastPurge = at.getTime();
      await step({ step: 'purge' }, () => purgeJobs(pool));
    }
    if (handledKinds.length > 0) {
      const expired = await step({ step: 'expire' }, () => expireJobs(pool, handledKinds));
      for (const job of expired ?? []) {
        log.error('job dead', { ...fieldsOf(job), error: 'LeaseExpired' });
      }
    }
    return claimAndRun();
  }

  /** Resolves the `idle()` calls made before the turn numbered `number` began. */
  function turnWasIdle(number: number): void {
    const due = idleWaiters.filter((waiter) => waiter.after < number);
    idleWaiters = idleWaiters.filter((waiter) => waiter.after >= number);
    for (const waiter of due) waiter.resolve();
  }

  // Read through a function: `stop()` changes the flag while a turn is awaited.
  const isStopping = (): boolean => stopping;

  async function loop(): Promise<void> {
    while (!isStopping()) {
      turnsBegun += 1;
      const number = turnsBegun;
      const ran = await turn();
      if (!ran) turnWasIdle(number);
      // An `idle()` called during this turn is answered by the next one, which begins at once.
      if (!ran && !isStopping() && idleWaiters.length === 0) await pause();
    }
  }

  const running = loop().finally(() => {
    ended = true;
    for (const waiter of idleWaiters) waiter.resolve();
    idleWaiters = [];
  });

  return {
    stop: async () => {
      stopping = true;
      wake?.();
      await running;
    },
    idle: () =>
      new Promise<void>((resolve) => {
        if (ended) {
          resolve();
          return;
        }
        idleWaiters.push({ after: turnsBegun, resolve });
        wake?.();
      }),
    overrun,
  };
}
