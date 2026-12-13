/**
 * The `campaign-delivery` job (docs/slices/P2-08.md): every 60 seconds, under the system context of that name
 * and in the job's transaction, the campaigns and newsletter notices whose moment has come are started and a
 * batch of their messages is queued into the outbox (`deliverCampaigns`). The messages, the readers' states
 * and the job's `done` commit together: an attempt that fails has queued nothing, and the next slot is its
 * retry.
 */
import { CAMPAIGN_DELIVERY_JOB, defineSchedule, type Schedule } from '@platform/db/queue';
import { deliverCampaigns } from '@platform/email/campaigns/delivery';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

export const CAMPAIGN_DELIVERY_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'campaign-delivery',
  kind: CAMPAIGN_DELIVERY_JOB,
  everySeconds: 60,
});

/** Takes turns: two runs at the same moment would each start and queue the same readers. */
const DELIVERY_LOCK = `select pg_advisory_xact_lock(hashtextextended('campaign_delivery', 0))`;

/**
 * Starts what is due and queues one batch. Logs one line with what it did when it did anything; a run with
 * nothing due logs nothing.
 */
export function campaignDeliveryHandler(
  settings: TemplateSettings,
): JobHandler<Record<string, never>> {
  return {
    kind: CAMPAIGN_DELIVERY_JOB,
    async handle(_job, { client, log }) {
      await client.query(DELIVERY_LOCK);
      const run = await deliverCampaigns(client, settings);
      if (run.started + run.queued + run.skipped + run.finished > 0) {
        log.info('campaigns delivered', {
          started: run.started,
          queued: run.queued,
          skipped: run.skipped,
          finished: run.finished,
        });
      }
    },
  };
}
