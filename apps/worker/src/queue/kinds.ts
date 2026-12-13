/**
 * What this worker runs on the queue (docs/slices/P0-09.md): a handler for each job kind it knows, and the
 * schedules that queue jobs of those kinds. The kinds themselves are declared in `@platform/db/queue`, so
 * that `app` and `worker` share one definition of each; a slice that adds a kind adds its handler to
 * `handlersFor` and, for work on a schedule, an entry to `SCHEDULES`.
 */
import type { Logger } from '@platform/core/log';
import type { PoolClient } from '@platform/db/client';
import type { Context } from '@platform/db/context';
import {
  defineSchedule,
  type JobKind,
  MEDIA_PROCESSING_JOB,
  type Schedule,
  SEASON_ADVANCE_JOB,
} from '@platform/db/queue';
import type { TemplateSettings } from '@platform/email/settings';

import { CAMPAIGN_DELIVERY_SCHEDULE, campaignDeliveryHandler } from '../campaigns/delivery.ts';
import { mediaHandler } from '../media.ts';
import { alertsHandler, CONTACT_ALERTS_SCHEDULE } from '../notices/alerts.ts';
import { APPLICATION_DIGEST_SCHEDULE, digestHandler } from '../notices/digest.ts';
import { seasonAdvanceHandler } from './season-advance.ts';

export interface JobHandler<P> {
  kind: JobKind<P>;
  /**
   * Does the job's work. For a kind whose `transaction` is `'job'`, `client` is inside the job's
   * transaction, which carries `context` and in which the loop marks the job done; for an `'own'` kind it
   * is in no transaction, and the handler opens `withContext` with `context` where it needs one.
   */
  handle(
    job: { id: string; payload: P; attempt: number },
    tools: { client: PoolClient; context: Context; log: Logger },
  ): Promise<void>;
}

/**
 * The handlers of this worker. Image processing needs the private file store, so without its directory
 * the `media-processing` kind has no handler, and its jobs are neither queued by a schedule nor claimed.
 * The `season-advance` handler needs the database alone, and this is called only when the worker runs the
 * queue, which it does only with a database, so it is always given. The two staff notices
 * (docs/slices/P1-14.md, decision 24) need the settings their messages are written from, and have no handler
 * without them.
 */
export function handlersFor(options: {
  privateDir: string | undefined;
  notices?: TemplateSettings | undefined;
}): readonly JobHandler<unknown>[] {
  const handlers: JobHandler<unknown>[] = [];
  if (options.privateDir !== undefined) handlers.push(mediaHandler(options.privateDir));
  handlers.push(seasonAdvanceHandler());
  if (options.notices !== undefined) {
    handlers.push(digestHandler(options.notices), alertsHandler(options.notices));
    // Campaigns and newsletter notices are written from the same settings (docs/slices/P2-08.md).
    handlers.push(campaignDeliveryHandler(options.notices));
  }
  return handlers;
}

/**
 * Every schedule this build knows. Each falls at the instants `offset + k × everySeconds` since the Unix
 * epoch, in UTC (decision 7). The `media-processing` schedule falls every 30 seconds, the interval of the
 * timer it replaces; `season-advance` every 300 seconds (docs/slices/P1-01.md, decision 8);
 * `application-digest` once a day at its hour, and `contact-alerts` every 60 seconds (docs/slices/P1-14.md,
 * decisions 17 and 20); `campaign-delivery` every 60 seconds (docs/slices/P2-08.md).
 */
export const SCHEDULES: readonly Schedule<unknown>[] = [
  defineSchedule({ name: 'media-processing', kind: MEDIA_PROCESSING_JOB, everySeconds: 30 }),
  defineSchedule({ name: 'season-advance', kind: SEASON_ADVANCE_JOB, everySeconds: 300 }),
  APPLICATION_DIGEST_SCHEDULE,
  CONTACT_ALERTS_SCHEDULE,
  CAMPAIGN_DELIVERY_SCHEDULE,
];

/** The schedules whose kind has a handler among `handlers`: a schedule queues only work this worker runs. */
export function schedulesFor(
  handlers: readonly JobHandler<unknown>[],
): readonly Schedule<unknown>[] {
  const kinds = new Set(handlers.map((handler) => handler.kind.kind));
  return SCHEDULES.filter((schedule) => kinds.has(schedule.kind.kind));
}
