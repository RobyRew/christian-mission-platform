/**
 * Image processing on a timer (docs/slices/P1-03.md, decision 10). There is no queue before P0-09, so the
 * worker looks for pending images every few seconds; when the queue exists, a job calls `processPending`
 * and this module goes.
 */
import type { LogFields, Logger } from '@platform/core/log';
import { withClient } from '@platform/db/client';
import { PendingError } from '@platform/media/errors';
import { type ProcessOutcome, processPending } from '@platform/media/process';
import { directoryStore } from '@platform/media/store';

/** How many pending images one round takes, one after another. */
const ROUND_LIMIT = 10;

export interface MediaTimerOptions {
  intervalSeconds: number;
  tick: () => Promise<ProcessOutcome[]>;
  log: Logger;
}

export interface MediaTimer {
  /** Cancels the next round and resolves when the round in progress, if any, has ended. */
  stop(): Promise<void>;
}

/** A line per outcome: the asset's id and its state, never a file name. */
function outcomeFields(outcome: ProcessOutcome): LogFields {
  return outcome.state === 'failed'
    ? { asset: outcome.id, state: outcome.state, failure: outcome.failure }
    : { asset: outcome.id, state: outcome.state };
}

/**
 * A SQLSTATE: five digits or capitals. Its classes are digits, F0, HV, P0 and XX, never a leading E, which
 * tells it apart from the code of an error of Node's (`EPERM`, `ERR_...`). The driver's `DatabaseError`
 * carries one; its `name` is the kind of message the server sent (`error`), not the class's name, so the
 * code is what marks an answer of the database.
 */
const SQLSTATE = /^[0-9A-DF-Z][0-9A-Z]{4}$/;

/**
 * What a failed round says about its error: the error's name and, for an error the database answered, its
 * SQLSTATE code. The message is left out, since a driver's message can quote a value it was given.
 */
function errorFields(error: unknown): LogFields {
  if (!(error instanceof Error)) return { error: 'unknown' };
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && SQLSTATE.test(code)) return { error: error.name, code };
  return { error: error.name };
}

/**
 * Runs `tick` at once, then `intervalSeconds` after each round has ended, so that two rounds never run at
 * the same time however long one takes. A round that throws is logged and the next one comes as usual.
 */
export function startMediaTimer(options: MediaTimerOptions): MediaTimer {
  const { log, tick } = options;
  const delay = options.intervalSeconds * 1000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: Promise<void> | undefined;

  async function round(): Promise<void> {
    try {
      const outcomes = await tick();
      for (const outcome of outcomes) log.info('media processed', outcomeFields(outcome));
    } catch (error) {
      // A round that met an error still says what it processed before it says what stopped it.
      if (error instanceof PendingError) {
        for (const outcome of error.outcomes as readonly ProcessOutcome[]) {
          log.info('media processed', outcomeFields(outcome));
        }
        log.error('media processing failed', errorFields(error.first));
      } else {
        log.error('media processing failed', errorFields(error));
      }
    }
  }

  function begin(): void {
    timer = undefined;
    current = round().finally(() => {
      current = undefined;
      if (!stopped) timer = setTimeout(begin, delay);
    });
  }

  begin();

  return {
    stop: async () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      await current;
    },
  };
}

/** The round the timer runs: one connection, the oldest pending images of the private store. */
export function mediaTick(config: {
  databaseUrl: string;
  privateDir: string;
}): () => Promise<ProcessOutcome[]> {
  return () =>
    withClient(config.databaseUrl, (client) =>
      processPending({ client, store: directoryStore(config.privateDir), limit: ROUND_LIMIT }),
    );
}
