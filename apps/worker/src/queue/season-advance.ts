/**
 * The handler of the `season-advance` job (docs/slices/P1-01.md, decision 8 and "The job"): each job runs
 * one round of the auto-advance. The kind runs in transactions of its own, since `advanceSeasons` opens one
 * per season step on the connection it is given (the lead's ruling L1).
 */
import { SEASON_ADVANCE_JOB } from '@platform/db/queue';
import { advanceSeasons } from '@platform/season/advance';

import type { JobHandler } from './kinds.ts';

/**
 * Hands the job's connection, which is in no transaction, and the job's logger to `advanceSeasons`, then
 * logs one `season advance round` line with how many steps were taken and how many seasons were held, when
 * either is above zero: a round that moved and held nothing writes no line, so that the log does not carry
 * one every five minutes.
 */
export function seasonAdvanceHandler(): JobHandler<Record<string, never>> {
  return {
    kind: SEASON_ADVANCE_JOB,
    async handle(_job, { client, log }) {
      const { advanced, held } = await advanceSeasons({ client, log });
      if (advanced.length + held.length > 0) {
        log.info('season advance round', { advanced: advanced.length, held: held.length });
      }
    },
  };
}
