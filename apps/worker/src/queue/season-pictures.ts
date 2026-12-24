/**
 * The handler of the `season-pictures` job (docs/slices/P1-21.md, "The job"): each job runs one round of the
 * pictures people share. The kind runs in transactions of its own, since a round opens one per step of a drawing on
 * the connection it is given.
 */
import { defineSchedule, type Schedule, SEASON_PICTURES_JOB } from '@platform/db/queue';
import { directoryStore } from '@platform/media/store';
import { sweepMemory, sweepPictures } from '@platform/season/pictures/sweep';

import type { JobHandler } from './kinds.ts';

/** What the pictures are drawn from and where they are put. */
export interface PicturesConfig {
  privateDir: string;
  publicDir: string;
  /** `ORG_NAME`. */
  organisation: string;
  /** `WEB_ORIGIN`, as `URL.origin` gives it. */
  origin: string;
}

/**
 * Every 30 seconds: a schedule and not a request, because staff may queue no system job and `season-advance` changes
 * the words of a picture too. A round that finds nothing to do is a few short queries.
 */
export const SEASON_PICTURES_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'season-pictures',
  kind: SEASON_PICTURES_JOB,
  everySeconds: 30,
});

/**
 * Hands the job's connection, which is in no transaction, to `sweepPictures`, then logs one `season pictures round`
 * line with what it did; a round that did nothing writes none. What failed is remembered for the life of the
 * process, so that it is not tried in every round.
 */
export function seasonPicturesHandler(config: PicturesConfig): JobHandler<Record<string, never>> {
  const stores = {
    private: directoryStore(config.privateDir),
    public: directoryStore(config.publicDir),
  };
  const memory = sweepMemory();
  return {
    kind: SEASON_PICTURES_JOB,
    async handle(_job, { client, log }) {
      const { organisation, origin } = config;
      const result = await sweepPictures({ client, stores, organisation, origin, log, memory });
      const { drawn, failed, left, removed } = result;
      if (drawn + failed + left + removed > 0) {
        log.info('season pictures round', { drawn, failed, left, removed });
      }
    },
  };
}
