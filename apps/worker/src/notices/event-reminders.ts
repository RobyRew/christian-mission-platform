/**
 * The `event-reminders` job (docs/slices/P4-07.md, choices 1 to 3; COM-09): every 900 seconds, the events that
 * start the next day tell the people whose portal calendar shows them, once per start, in the job's
 * transaction under the system context `reminders` (`tellEventsTomorrow` of `@platform/season/events/reminders`).
 */
import { defineSchedule, EVENT_REMINDERS_JOB, type Schedule } from '@platform/db/queue';
import { tellEventsTomorrow } from '@platform/season/events/reminders';

import type { JobHandler } from '../queue/kinds.ts';

export const EVENT_REMINDERS_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'event-reminders',
  kind: EVENT_REMINDERS_JOB,
  everySeconds: 900,
});

/** Tells who is due; logs one `events reminded` line when an event was, a quiet round writes none. */
export function eventRemindersHandler(): JobHandler<Record<string, never>> {
  return {
    kind: EVENT_REMINDERS_JOB,
    async handle(_job, { client, log }) {
      const events = await tellEventsTomorrow(client);
      if (events > 0) log.info('events reminded', { events });
    },
  };
}
