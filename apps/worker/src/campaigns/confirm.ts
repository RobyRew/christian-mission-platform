/**
 * The `newsletter-confirm` job (docs/slices/P1-S3.md, decisions 9, 10 and 16): every 30 seconds, under the
 * system context of that name and in the job's transaction, the waiting requests of the newsletter box become
 * pending subscriptions and their confirmation emails are queued (`confirmRequests`). The messages, the
 * subscriptions and the job's `done` commit together; the next slot is the retry of a run that failed.
 *
 * It needs the settings the messages are written from, and has no handler without them: the requests then
 * wait in their table.
 */
import { defineSchedule, NEWSLETTER_CONFIRM_JOB, type Schedule } from '@platform/db/queue';
import { confirmRequests } from '@platform/email/campaigns/confirm';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

export const NEWSLETTER_CONFIRM_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'newsletter-confirm',
  kind: NEWSLETTER_CONFIRM_JOB,
  everySeconds: 30,
});

/**
 * Takes one batch of requests. Logs one line with what it did when it took any, and each failed request by its
 * id and the error's name, never an address.
 */
export function newsletterConfirmHandler(
  settings: TemplateSettings,
): JobHandler<Record<string, never>> {
  return {
    kind: NEWSLETTER_CONFIRM_JOB,
    async handle(_job, { client, log }) {
      const run = await confirmRequests(client, settings, {
        onFailure: (request, error) => {
          log.error('newsletter request failed', {
            request,
            error: error instanceof Error ? error.name : typeof error,
          });
        },
      });
      if (run.taken > 0) {
        log.info('newsletter requests taken', {
          taken: run.taken,
          sent: run.sent,
          quiet: run.quiet,
          failed: run.failed,
        });
      }
    },
  };
}
