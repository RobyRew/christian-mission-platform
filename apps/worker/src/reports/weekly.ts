/**
 * The `statistics-report` job (docs/slices/P2-13.md, COM-10): its schedule falls every day at 07:00 UTC and
 * the email goes out on Mondays, to whoever turned it on, with the figures each reaches. The messages and the
 * job's `done` commit together, under the context `digest`.
 */
import { defineSchedule, type Schedule, STATISTICS_REPORT_JOB } from '@platform/db/queue';
import { reportRecipients } from '@platform/email/reports/recipients';
import { readWeekly, weeklyMessage } from '@platform/email/reports/weekly';
import { enqueue } from '@platform/email/outbox';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';
import { isMonday, slotOf } from './slot.ts';

export const STATISTICS_REPORT_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'statistics-report',
  kind: STATISTICS_REPORT_JOB,
  everySeconds: 86_400,
  atUtc: '07:00',
});

export function weeklyHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: STATISTICS_REPORT_JOB,
    async handle(job, { client, log }) {
      const slot = await slotOf(client, job.id, STATISTICS_REPORT_SCHEDULE);
      if (!isMonday(slot)) return;
      const recipients = await reportRecipients(client, 'statistics');
      if (recipients.length === 0) return;
      const figures = await readWeekly(client, slot);
      let sent = 0;
      for (const recipient of recipients) {
        const message = weeklyMessage(recipient, figures, settings);
        if (message === undefined) continue;
        await enqueue(client, message);
        sent += 1;
      }
      log.info('statistics report', { recipients: sent });
    },
  };
}
