/**
 * The `survey-reminders` job (docs/slices/P4-06.md, part 5; SUR-02): every hour, the open surveys that are due
 * a reminder are reminded, in the job's transaction under the system context `reminders`
 * (`remindDueSurveys` of `@platform/season/surveys/reminders`), beside the reminder staff press (P3-07).
 */
import { defineSchedule, type Schedule, SURVEY_REMINDERS_JOB } from '@platform/db/queue';
import type { TemplateSettings } from '@platform/email/settings';
import { remindDueSurveys } from '@platform/season/surveys/reminders';

import type { JobHandler } from '../queue/kinds.ts';

export const SURVEY_REMINDERS_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'survey-reminders',
  kind: SURVEY_REMINDERS_JOB,
  everySeconds: 3600,
});

/** Reminds who is due; logs one `surveys reminded` line when a survey was, a quiet round writes none. */
export function surveyRemindersHandler(
  settings: TemplateSettings,
): JobHandler<Record<string, never>> {
  return {
    kind: SURVEY_REMINDERS_JOB,
    async handle(_job, { client, log }) {
      const done = await remindDueSurveys(client, settings);
      if (done.surveys > 0) log.info('surveys reminded', { ...done });
    },
  };
}
