/**
 * The `page-schedule` job (docs/slices/P2-10.md, choices 2 to 4): every 60 seconds, the drafts of pages whose
 * scheduled moment has come are published, each in a transaction of its own under the system context
 * `page-schedule` (`publishDueSchedules` of `@platform/content/schedule`). Each publication writes the audit
 * entry the editor's publication writes (`page.publish` on the revision); a schedule dropped because its
 * draft changed or no longer passes writes `page.schedule.drop` on the page. The kind runs in transactions
 * of its own, so a schedule that fails leaves the others published.
 */
import { publishDueSchedules } from '@platform/content/schedule';
import { withContext } from '@platform/db/context';
import { defineSchedule, PAGE_SCHEDULE_JOB, type Schedule } from '@platform/db/queue';
import { recordChange } from '@platform/db/records';

import type { JobHandler } from './kinds.ts';

export const PAGE_SCHEDULE_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'page-schedule',
  kind: PAGE_SCHEDULE_JOB,
  everySeconds: 60,
});

/** Publishes what is due; logs one line when it published or dropped anything. */
export function pageScheduleHandler(): JobHandler<Record<string, never>> {
  return {
    kind: PAGE_SCHEDULE_JOB,
    async handle(_job, { client, log }) {
      const outcomes = await publishDueSchedules({
        run: (work) => withContext(client, { system: 'page-schedule' }, work),
        record: async (marking, outcome) => {
          await recordChange(
            marking,
            outcome.result === 'published'
              ? {
                  action: 'page.publish',
                  entity: 'page_revision',
                  entityId: outcome.revisionId,
                  fields: ['status', 'published_at'],
                }
              : {
                  action: 'page.schedule.drop',
                  entity: 'page',
                  entityId: outcome.pageId,
                  fields: ['page_schedule'],
                },
          );
        },
      });
      if (outcomes.length > 0) {
        log.info('page schedules handled', {
          published: outcomes.filter((outcome) => outcome.result === 'published').length,
          dropped: outcomes.filter((outcome) => outcome.result === 'dropped').length,
        });
      }
    },
  };
}
