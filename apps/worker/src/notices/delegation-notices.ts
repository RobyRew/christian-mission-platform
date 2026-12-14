/**
 * The `delegation-notices` job (docs/slices/P4-07.md, choice 7; ADM-01): every 60 seconds, the delegations
 * made, waiting for a second factor or ended since the last run are emailed to their delegate and their
 * delegator, in the job's transaction under the system context `reminders` (`tellDelegations` of
 * `@platform/email/notices/delegations`).
 */
import { defineSchedule, DELEGATION_NOTICES_JOB, type Schedule } from '@platform/db/queue';
import { tellDelegations } from '@platform/email/notices/delegations';
import type { TemplateSettings } from '@platform/email/settings';

import type { JobHandler } from '../queue/kinds.ts';

export const DELEGATION_NOTICES_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'delegation-notices',
  kind: DELEGATION_NOTICES_JOB,
  everySeconds: 60,
});

/** Emails what happened; logs one `delegations told` line when a notice was handled, a quiet round none. */
export function delegationNoticesHandler(
  settings: TemplateSettings,
): JobHandler<Record<string, never>> {
  return {
    kind: DELEGATION_NOTICES_JOB,
    async handle(_job, { client, log }) {
      const told = await tellDelegations(client, settings);
      if (told.notices > 0) log.info('delegations told', { ...told });
    },
  };
}
