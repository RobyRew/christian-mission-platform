/**
 * The `delegation-notices` job (docs/slices/P4-07.md, choice 7; ADM-01): every 60 seconds, the delegations
 * made, waiting for a second factor or ended since the last run are emailed to their delegate and their
 * delegator, in the job's transaction under the system context `reminders` (`tellDelegations` of
 * `@platform/email/notices/delegations`).
 *
 * The same run tells the granter of each staff assignment, and the delegator of each delegation, that became
 * active since the last run (`role.activated`; docs/slices/P4-08.md, choice 1; `tellActivations` of
 * `@platform/email/notices/activations`). Those run in a savepoint: a failure there is rolled back to it and
 * logged by its name and code, never an address or an id, and the delegation emails of the run stand.
 */
import { defineSchedule, DELEGATION_NOTICES_JOB, type Schedule } from '@platform/db/queue';
import type { PoolClient } from '@platform/db/client';
import type { Logger } from '@platform/core/log';
import { tellActivations } from '@platform/email/notices/activations';
import { tellDelegations } from '@platform/email/notices/delegations';
import type { TemplateSettings } from '@platform/email/settings';

import { failureFields } from '../mail/lane.ts';
import type { JobHandler } from '../queue/kinds.ts';

export const DELEGATION_NOTICES_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'delegation-notices',
  kind: DELEGATION_NOTICES_JOB,
  everySeconds: 60,
});

/**
 * Queues `role.activated` for the activations since the last run, inside a savepoint of the job's
 * transaction; gives how many were queued, 0 after a failure, which it logs.
 */
export async function tellActivationsApart(
  client: PoolClient,
  settings: TemplateSettings,
  log: Logger,
): Promise<number> {
  await client.query('savepoint role_activations');
  try {
    const queued = await tellActivations(client, settings);
    await client.query('release savepoint role_activations');
    return queued;
  } catch (failure) {
    await client.query('rollback to savepoint role_activations');
    log.error('role.activated not queued', failureFields(failure));
    return 0;
  }
}

/**
 * Emails what happened; logs one `delegations told` line when a notice was handled and one
 * `activations told` line when a granter was emailed, a quiet round none.
 */
export function delegationNoticesHandler(
  settings: TemplateSettings,
): JobHandler<Record<string, never>> {
  return {
    kind: DELEGATION_NOTICES_JOB,
    async handle(_job, { client, log }) {
      const told = await tellDelegations(client, settings);
      if (told.notices > 0) log.info('delegations told', { ...told });
      const activated = await tellActivationsApart(client, settings, log);
      if (activated > 0) log.info('activations told', { emailed: activated });
    },
  };
}
