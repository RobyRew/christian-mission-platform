/**
 * The `task-due` job (docs/slices/P3-05.md, choice 6): every 900 seconds, the assignees of the tasks that are
 * not done and fall due tomorrow, today or earlier are told once per due date, in the job's transaction under
 * the system context `reminders` (`tellTasksDue` of `@platform/season/tasks/due`).
 */
import { defineSchedule, type Schedule, TASK_DUE_JOB } from '@platform/db/queue';
import { tellTasksDue } from '@platform/season/tasks/due';

import type { JobHandler } from '../queue/kinds.ts';

export const TASK_DUE_SCHEDULE: Schedule<Record<string, never>> = defineSchedule({
  name: 'task-due',
  kind: TASK_DUE_JOB,
  everySeconds: 900,
});

/** Tells who is due; logs one `tasks due` line when someone was told, a quiet round writes none. */
export function taskDueHandler(): JobHandler<Record<string, never>> {
  return {
    kind: TASK_DUE_JOB,
    async handle(_job, { client, log }) {
      const told = await tellTasksDue(client);
      if (told > 0) log.info('tasks due', { told });
    },
  };
}
