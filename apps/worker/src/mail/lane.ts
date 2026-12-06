/**
 * The mail lane (docs/slices/P0-08.md, decisions 7 to 9, 12 to 14, 19 and 21): it sends the messages of
 * `email_outbox`, in order of priority, at a bounded rate, with retries, never to a suppressed address.
 *
 * A step first tries the lane's lock (ruling 2 of the review), a session lock of the database on a
 * connection the step keeps for itself and gives back at its end; a step that does not get it claims and
 * sends nothing and says so in its result (`busy`). So one step runs at a time on a database, whichever
 * lane or job starts it, and the daily budget and the per-recipient limit count every send.
 *
 * A step claims due rows in one short transaction under `mail-delivery`, then takes them one at a time:
 * the checks of the suppression list and of the per-recipient limit run in a transaction of their own,
 * the send runs outside any transaction, and the row's outcome is written in another. The lane keeps its
 * own loop: the next step begins 5 seconds after a step ends, or at once after a step that claimed a full
 * batch. Steps of one lane never overlap, whether the loop or a caller starts them.
 *
 * A message to a C3 address (a guardian's; docs/slices/P1-12.md, decision 21) carries the key of its
 * address, and the database empties its address at its final state. The limit per address counts the rows
 * of the address or of its key: a C3 row's own key, or for a C2 row the key made with `MAIL_ADDRESS_SECRET`
 * when the worker has it. A C3 recipient found on the suppression list is skipped and nothing is written
 * to the list; a hard bounce of a C3 row marks it `bounced` and writes no address to the list.
 *
 * No line it writes holds a recipient, a subject or a body: a message is its id, kind, priority and
 * attempts, and an error is its short form or its name and SQLSTATE.
 */
import type { LogFields, Logger } from '@platform/core/log';
import { type Pool, type Queryable, withContext } from '@platform/db/context';
import { applyMailEvent } from '@platform/email/events';
import type { Mailer, SendResult } from '@platform/email/mailer';
import {
  addressKey,
  BATCH,
  budgetLeft,
  type ClaimedRow,
  claimDue,
  isSuppressed,
  LEASE_SECONDS,
  markFinal,
  markRetry,
  markSent,
  nextAttemptAt,
  RECIPIENT_DAILY_LIMIT,
  release,
  sentSince,
  sentToRecipient,
  tryLaneLock,
  unlockLane,
} from '@platform/email/outbox';

import type { MailConfig } from './config.ts';

/**
 * A connection of the lane's pool. `release(true)` ends the connection instead of giving it back: the
 * session, and the lane's lock with it, ends on the server.
 */
export type LaneConnection = Queryable & { release(destroy?: boolean): void };

export interface LaneDeps {
  /**
   * The lane's pool (start.ts opens it with `createPool`, two connections, and listens to its `error`
   * event): a step holds one connection for the lane's lock and runs its other statements on the second.
   */
  pool: Pool<LaneConnection>;
  mailer: Mailer;
  config: MailConfig;
  log: Logger;
  /** The lane's clock: the claim, the lease, the day of the budget, the rate's gap. Defaults to the system's. */
  now?: () => Date;
  /** Waits the rate's gap between two sends, and the loop's pause between two steps. Defaults to a timer. */
  sleep?: (ms: number) => Promise<void>;
}

/** What one step did: the rows it claimed, and how many of them ended in each outcome. */
export interface StepResult {
  /** True when another step held the lane's lock: this one claimed and sent nothing. */
  busy: boolean;
  claimed: number;
  sent: number;
  retry: number;
  failed: number;
  bounced: number;
  suppressed: number;
  limited: number;
  /** Claimed rows the step did not reach, given back to `queued` with their attempt not counted. */
  released: number;
}

export interface Lane {
  /**
   * Runs one step now, after the step in progress if there is one; `busy` in its result when another
   * lane's step held the lock. A job of P0-09 may call it later.
   */
  step(): Promise<StepResult>;
  /**
   * Claims nothing more, lets the message in flight finish (up to 8 seconds), gives back the rows claimed
   * and not reached, then resolves. The lane's lock is not held once it has resolved: the step gives it
   * back at its end, and after the 8 seconds its connection is ended.
   */
  stop(): Promise<void>;
}

/** The loop's wait after a step that did not claim a full batch, or after one that threw. */
const PAUSE_MS = 5_000;
/** The longest `stop()` waits for the message in flight. */
const STOP_WAIT_MS = 8_000;
/** A step sends nothing once this much of the lease has passed since its claim (decision 9). */
const SENDING_WINDOW_MS = (LEASE_SECONDS * 1000) / 2;
const DAY_MS = 24 * 60 * 60 * 1000;
/** An SQLSTATE: five digits or capital letters. */
const SQLSTATE = /^[0-9A-Z]{5}$/;
/** An error's name, as far as a log line takes it. */
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

const DELIVERY = { system: 'mail-delivery' } as const;

function emptyResult(): StepResult {
  return {
    busy: false,
    claimed: 0,
    sent: 0,
    retry: 0,
    failed: 0,
    bounced: 0,
    suppressed: 0,
    limited: 0,
    released: 0,
  };
}

/** 00:00 UTC of the day of `at`: the start of the day the budget counts. */
function startOfUtcDay(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
}

/** The UTC day of `at`, as `YYYY-MM-DD`. */
function utcDay(at: Date): string {
  return startOfUtcDay(at).toISOString().slice(0, 10);
}

/** An error as a log line takes it: its name and, for an answer of the database, its SQLSTATE in `code`. */
export function failureFields(error: unknown): LogFields {
  if (!(error instanceof Error)) return { error: 'Error' };
  const name = ERROR_NAME.test(error.name) ? error.name : 'Error';
  const { code } = error as { code?: unknown };
  return typeof code === 'string' && SQLSTATE.test(code) ? { error: name, code } : { error: name };
}

function fieldsOf(row: ClaimedRow): LogFields {
  return { id: row.id, kind: row.kind, priority: row.priority, attempts: row.attempts };
}

/**
 * The default wait. Unreferenced: a wait cut short by `stop()` leaves its timer behind, which must not keep
 * the process open.
 */
function timer(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

/**
 * Starts the lane and its loop, whose first step begins at once; returns at once. A step of the loop that
 * throws is one line, `mail lane failed`, and the next step comes after 5 seconds.
 */
export function startLane(deps: LaneDeps): Lane {
  const { pool, mailer, config, log } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? timer;
  const gapMs = 60_000 / config.ratePerMinute;

  let stopping = false;
  /** When the lane's last send ended, on its clock; the rate's gap runs from it. */
  let lastSendAt: number | undefined;
  /** The UTC day on which `mail budget reached` was last logged. */
  let budgetLoggedOn: string | undefined;
  /** The claimed rows the step in progress has not reached yet. */
  let unreached = new Set<string>();
  /** The connection that holds the lane's lock for the step in progress, while it does. */
  let lockHolder: LaneConnection | undefined;
  /** The step in progress, or the last one: steps run one after another. */
  let current: Promise<unknown> = Promise.resolve();
  /** Resolves at `stop()`: it cuts short the loop's pause and the rate's gap. */
  let resolveStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => {
    resolveStopped = resolve;
  });

  function budgetReached(at: Date): void {
    const day = utcDay(at);
    if (budgetLoggedOn === day) return;
    budgetLoggedOn = day;
    log.warn('mail budget reached');
  }

  /** Waits the rate's gap since the last send, or less when `stop()` is called meanwhile. */
  async function waitForGap(): Promise<void> {
    if (lastSendAt === undefined) return;
    const wait = Math.min(gapMs, Math.max(0, lastSendAt + gapMs - now().getTime()));
    if (wait <= 0) return;
    await Promise.race([sleep(wait), stopped]);
  }

  /**
   * The key the limit per address counts by beside the address: a C3 row's own, written with it; for a
   * C2 row, the key of its address under `MAIL_ADDRESS_SECRET` when the worker has it, so that the
   * messages to that address whose address is gone count too; else none.
   */
  function keyOf(row: ClaimedRow): Uint8Array | undefined {
    if (row.recipientClass === 'C3') return row.recipientKey;
    return config.addressSecret === undefined
      ? undefined
      : addressKey(config.addressSecret, row.recipient);
  }

  /**
   * The checks of the suppression list and of decision 12: the final state the row takes instead of a
   * send, or `lost` when the row is no longer this step's (another lane claimed it after its lease). The
   * suppression list is only read here.
   */
  async function refusal(row: ClaimedRow): Promise<'suppressed' | 'limited' | 'lost' | undefined> {
    const since = new Date(now().getTime() - DAY_MS);
    return withContext(pool, DELIVERY, async (client) => {
      let state: 'suppressed' | 'limited' | undefined;
      if (await isSuppressed(client, row.recipient)) state = 'suppressed';
      else if (
        (await sentToRecipient(client, row.recipient, since, keyOf(row))) >= RECIPIENT_DAILY_LIMIT
      ) {
        state = 'limited';
      }
      if (state === undefined) return undefined;
      return (await markFinal(client, row.id, state)) ? state : 'lost';
    });
  }

  /** Writes the outcome of one send and its line. */
  async function record(row: ClaimedRow, result: SendResult, counts: StepResult): Promise<void> {
    const fields = fieldsOf(row);
    if (result.outcome === 'sent') {
      const at = now();
      await withContext(pool, DELIVERY, (client) =>
        markSent(client, row.id, result.providerId, at),
      );
      counts.sent += 1;
      log.info('mail sent', fields);
      return;
    }
    if (result.outcome === 'bounce') {
      // The suppression first: a worker that stops between the two leaves a row that is `suppressed` at
      // its next claim (decision 11). A C3 address never enters the list (P1-12, decision 21): its row is
      // only marked `bounced`, and a worker that stops before that sends it again at its next claim.
      if (row.recipientClass !== 'C3') {
        await applyMailEvent(pool, {
          kind: 'bounce',
          bounce: 'hard',
          address: row.recipient,
          source: 'smtp',
        });
      }
      await withContext(pool, DELIVERY, (client) =>
        markFinal(client, row.id, 'bounced', result.error),
      );
      counts.bounced += 1;
      log.warn('mail bounced', { ...fields, error: result.error });
      return;
    }
    // `failed`: no retry would change it; `transient` after the last attempt: none is left.
    const next = result.outcome === 'failed' ? undefined : nextAttemptAt(row.attempts, now());
    if (next === undefined) {
      await withContext(pool, DELIVERY, (client) =>
        markFinal(client, row.id, 'failed', result.error),
      );
      counts.failed += 1;
      log.error('mail failed', { ...fields, error: result.error });
      return;
    }
    await withContext(pool, DELIVERY, (client) => markRetry(client, row.id, result.error, next));
    counts.retry += 1;
    log.warn('mail retry', { ...fields, error: result.error });
  }

  /** Gives back the claimed rows not reached and empties the set, so that nothing gives them back twice. */
  async function giveBack(counts: StepResult): Promise<void> {
    const ids = [...unreached];
    unreached = new Set();
    if (ids.length === 0) return;
    await withContext(pool, DELIVERY, (client) => release(client, ids));
    counts.released += ids.length;
  }

  /**
   * Whether the step that claimed at `claimedAt` may send its next row: not after `stop()`, and not once
   * half the lease has passed (decision 9). Read through a function: `stop()` changes the flag while a
   * step is awaited.
   */
  function maySend(claimedAt: Date): boolean {
    return !stopping && now().getTime() - claimedAt.getTime() < SENDING_WINDOW_MS;
  }

  /**
   * Takes a connection of the pool and tries the lane's lock on it. The connection, holding the lock, when
   * the step got it; `undefined`, with the connection given back, when another session holds it. A try
   * that fails ends its connection, since it is not known whether the lock was taken.
   */
  async function takeLock(): Promise<LaneConnection | undefined> {
    const client = await pool.connect();
    let locked: boolean;
    try {
      locked = await tryLaneLock(client);
    } catch (error) {
      client.release(true);
      throw error;
    }
    if (!locked) {
      client.release();
      return undefined;
    }
    lockHolder = client;
    return client;
  }

  /**
   * Gives the lane's lock back and the connection to the pool. When the unlock fails, the connection is
   * ended instead, which ends the lock with the session, and the failure is thrown on. Nothing to do when
   * `stop()` already ended the connection.
   */
  async function giveLock(client: LaneConnection): Promise<void> {
    if (lockHolder !== client) return;
    lockHolder = undefined;
    try {
      await unlockLane(client);
    } catch (error) {
      client.release(true);
      throw error;
    }
    client.release();
  }

  async function runStep(): Promise<StepResult> {
    const counts = emptyResult();
    if (stopping) return counts;

    const lock = await takeLock();
    if (lock === undefined) return { ...counts, busy: true };
    let failure: { error: unknown } | undefined;
    try {
      await lockedStep(counts);
    } catch (error) {
      failure = { error };
    }
    try {
      await giveLock(lock);
    } catch (error) {
      failure ??= { error };
    }
    if (failure !== undefined) throw failure.error;
    return counts;
  }

  /** The body of a step, run while it holds the lane's lock; its statements use the pool's other connection. */
  async function lockedStep(counts: StepResult): Promise<void> {
    const claimedAt = now();
    const { rows, left, sentToday } = await withContext(pool, DELIVERY, async (client) => {
      const sent = await sentSince(client, startOfUtcDay(claimedAt));
      const room = budgetLeft(sent, config.dailyCap, config.signinReserve);
      // Called with no room too: the claim also ends the spent leases (`failed`).
      const claimed = await claimDue(client, Math.min(room, BATCH), claimedAt);
      return { rows: claimed, left: room, sentToday: sent };
    });
    if (left <= 0) budgetReached(claimedAt);
    counts.claimed = rows.length;
    unreached = new Set(rows.map((row) => row.id));

    let failure: { error: unknown } | undefined;
    try {
      for (const row of rows) {
        if (!maySend(claimedAt)) break;
        await waitForGap();
        if (!maySend(claimedAt)) break;
        unreached.delete(row.id);

        const refused = await refusal(row);
        if (refused === 'lost') continue;
        if (refused === 'suppressed') {
          counts.suppressed += 1;
          log.info('mail suppressed', fieldsOf(row));
          continue;
        }
        if (refused === 'limited') {
          counts.limited += 1;
          log.warn('mail limited', fieldsOf(row));
          continue;
        }

        // Outside any transaction: a send may take up to the SMTP timeouts.
        const result = await mailer.send({
          id: row.id,
          from: config.from,
          to: row.recipient,
          ...(row.replyTo === undefined ? {} : { replyTo: row.replyTo }),
          subject: row.subject,
          text: row.text,
          html: row.html,
          ...(row.listUnsubscribe === undefined ? {} : { listUnsubscribe: row.listUnsubscribe }),
        });
        lastSendAt = now().getTime();
        await record(row, result, counts);
      }
    } catch (error) {
      failure = { error };
    }

    try {
      await giveBack(counts);
    } catch (error) {
      // When the step failed already, its own error is the one thrown; the rows come back after their lease.
      failure ??= { error };
    }
    if (failure !== undefined) throw failure.error;

    // The sends of this step may have used the last of the budget.
    if (config.dailyCap !== undefined) {
      if (budgetLeft(sentToday + counts.sent, config.dailyCap, config.signinReserve) <= 0) {
        budgetReached(claimedAt);
      }
    }
  }

  function step(): Promise<StepResult> {
    const next = current.then(runStep, runStep);
    current = next.catch(() => undefined);
    return next;
  }

  /** Waits `PAUSE_MS`, or less when `stop()` is called meanwhile. */
  async function pause(): Promise<void> {
    await Promise.race([sleep(PAUSE_MS), stopped]);
  }

  // Read through a function: `stop()` changes the flag while a step is awaited.
  const isStopping = (): boolean => stopping;

  async function loop(): Promise<void> {
    while (!isStopping()) {
      let full = false;
      try {
        full = (await step()).claimed >= BATCH;
      } catch (error) {
        log.error('mail lane failed', failureFields(error));
      }
      if (!full && !isStopping()) await pause();
    }
  }

  const looping = loop();

  return {
    step,
    async stop(): Promise<void> {
      stopping = true;
      resolveStopped();
      let bound: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((resolve) => {
        bound = setTimeout(() => {
          resolve('late');
        }, STOP_WAIT_MS);
      });
      const ended = await Promise.race([Promise.all([looping, current]).then(() => 'ended'), late]);
      clearTimeout(bound);
      if (ended === 'ended') return;
      // The message in flight outlasted the wait: its row comes back through its lease. The rows the step
      // has not reached are given back here, since the step is still awaiting that send; and the lock's
      // connection is ended, so that the lock is not held after `stop()` (the step sends nothing more).
      try {
        await giveBack(emptyResult());
      } catch (error) {
        log.error('mail lane failed', failureFields(error));
      }
      const holder = lockHolder;
      lockHolder = undefined;
      holder?.release(true);
    },
  };
}
