/**
 * The `team-openings` job (docs/slices/P1-24.md, section 5): every 60 seconds it tells the people whose team was
 * opened thirty seconds ago or more, and from the morning after the first day opens it to whoever has not pressed, in the job's
 * transaction under the system context `team-opening` (`tellOpenings` of `@platform/email/notices/openings`). Whether
 * a team is open is asked of the database at each reading and never waits for this job.
 */
import { defineSchedule, type Schedule, TEAM_OPENINGS_JOB } from '@platform/db/queue';
import { tellOpenings } from '@platform/email/notices/openings';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

export const TEAM_OPENINGS_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'team-openings',
  kind: TEAM_OPENINGS_JOB,
  everySeconds: 60,
});

/** Tells them; logs one line with the counts when somebody was told, a quiet round none. */
export function teamOpeningsHandler(settings: TemplateSettings): JobHandler<Record<string, never>> {
  return {
    kind: TEAM_OPENINGS_JOB,
    async handle(_job, { client, log }) {
      const told = await tellOpenings(client, settings);
      if (told.told > 0 || told.waited > 0) log.info('teams told', { ...told });
    },
  };
}
