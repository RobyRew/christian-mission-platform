/**
 * The handler of the `media-processing` job (docs/slices/P0-09.md, decisions 17, 18 and 28): each job
 * processes a round of pending images of the private store, as the timer of docs/slices/P1-03.md did before
 * the queue existed. The kind runs in transactions of its own, since `processPending` begins and commits one
 * per image and refuses a connection that is already in one.
 */
import type { LogFields } from '@platform/core/log';
import { MEDIA_PROCESSING_JOB } from '@platform/db/queue';
import { PendingError } from '@platform/media/errors';
import { type ProcessOutcome, processPending } from '@platform/media/process';
import { directoryStore } from '@platform/media/store';

import type { JobHandler } from './queue/kinds.ts';

/** How many pending images one round takes, one after another. */
const ROUND_LIMIT = 10;

/** A line per outcome: the asset's id and its state, never a file name. */
function outcomeFields(outcome: ProcessOutcome): LogFields {
  return outcome.state === 'failed'
    ? { asset: outcome.id, state: outcome.state, failure: outcome.failure }
    : { asset: outcome.id, state: outcome.state };
}

/**
 * Processes up to `ROUND_LIMIT` pending images on the connection the loop gives, which is in no
 * transaction, and logs one `media processed` line per outcome. A round that met an error still says what
 * it processed, then throws the error that stopped it: the first one a `PendingError` carries, so that the
 * job's `last_error` and its `job dead` line name the store's or the database's error rather than the
 * wrapper.
 */
export function mediaHandler(privateDir: string): JobHandler<Record<string, never>> {
  const store = directoryStore(privateDir);
  return {
    kind: MEDIA_PROCESSING_JOB,
    async handle(_job, { client, log }) {
      let outcomes: ProcessOutcome[];
      try {
        outcomes = await processPending({ client, store, limit: ROUND_LIMIT });
      } catch (error) {
        if (!(error instanceof PendingError)) throw error;
        for (const outcome of error.outcomes as readonly ProcessOutcome[]) {
          log.info('media processed', outcomeFields(outcome));
        }
        throw error.first;
      }
      for (const outcome of outcomes) log.info('media processed', outcomeFields(outcome));
    },
  };
}
