/**
 * The `health-report` job (docs/slices/P2-13.md, SYS-02): once a day at 06:30 UTC, the health email to each
 * System Admin who takes it daily, and on Mondays to those who take it weekly, each with the figures of their
 * window. Everything runs in the job's transaction under the context `digest`: the messages and the job's
 * `done` commit together or not at all.
 */
import { defineSchedule, HEALTH_REPORT_JOB, type Schedule } from '@platform/db/queue';
import { type HealthFigures, healthMessage, readHealth } from '@platform/email/reports/health';
import { reportRecipients } from '@platform/email/reports/recipients';
import { enqueue } from '@platform/email/outbox';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';
import { isMonday, slotOf } from './slot.ts';

export const HEALTH_REPORT_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'health-report',
  kind: HEALTH_REPORT_JOB,
  everySeconds: 86_400,
  atUtc: '06:30',
});

export function healthHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: HEALTH_REPORT_JOB,
    async handle(job, { client, log }) {
      const slot = await slotOf(client, job.id, HEALTH_REPORT_SCHEDULE);
      const weekly = isMonday(slot);
      const recipients = (await reportRecipients(client, 'health')).filter(
        (recipient) => recipient.cadence === 'daily' || weekly,
      );
      const figures = new Map<string, HealthFigures>();
      for (const recipient of recipients) {
        const window = recipient.cadence === 'daily' ? 'day' : 'week';
        const known = figures.get(window) ?? (await readHealth(client, slot, window));
        figures.set(window, known);
        await enqueue(client, healthMessage(recipient, known, settings));
      }
      log.info('health report', { recipients: recipients.length });
    },
  };
}
