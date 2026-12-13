/**
 * The notices of tasks falling due (docs/slices/P3-05.md, choice 6): under the system context `reminders`,
 * each assignee of a task that is not done and falls due tomorrow, today or earlier is told once per due date
 * through `notification_add` (`task_due_notices` of 0045_tasks.sql). Runs in the caller's transaction.
 */
import type { Queryable } from '@platform/db/context';

/** Tells the assignees of the tasks falling due, and gives how many were told. */
export async function tellTasksDue(client: Queryable): Promise<number> {
  const result = (await client.query(`select task_due_notices() as told`)) as {
    rows: { told: number }[];
  };
  return result.rows[0]?.told ?? 0;
}
