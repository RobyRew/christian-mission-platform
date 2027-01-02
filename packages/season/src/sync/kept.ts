/**
 * The tasks a device keeps for writing without a connection (docs/slices/P3-06.md, choice 7): the person's own
 * tasks of seasons that are not archived, with their checklists, read in the person's own context. Nothing
 * that may name another person is read: no description, no assignee, no file.
 */
import type { Queryable } from '@platform/db/context';

import type { TaskState } from '../tasks/input.ts';
import { listTaskTeams } from '../tasks/tasks.ts';

/** One task as the copy kept for writing draws it. */
export interface KeptTask {
  id: string;
  team: string;
  teamName: string;
  title: string;
  /** `YYYY-MM-DD`, or null. */
  dueOn: string | null;
  state: TaskState;
  version: number;
  overdue: boolean;
  dueToday: boolean;
  items: { id: string; label: string; done: boolean }[];
}

/** The most tasks the copy holds. */
export const KEPT_TASKS_MOST = 100;

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/**
 * The tasks given to `person`: those not done before the done, the overdue first, then by due date (none
 * last), then by title.
 */
export async function listKeptTasks(client: Queryable, person: string): Promise<KeptTask[]> {
  const rows = rowsOf<{
    id: string;
    team: string;
    title: string;
    due_on: string | null;
    state: TaskState;
    version: number;
    overdue: boolean;
    due_today: boolean;
  }>(
    await client.query(
      `select t.id::text as id, t.team_id::text as team, t.title, t.due_on::text as due_on, t.state,
              t.version,
              (t.state <> 'done' and t.due_on < (now() at time zone s.time_zone)::date) as overdue,
              (t.state <> 'done' and t.due_on = (now() at time zone s.time_zone)::date) as due_today
         from task t
         join season s on s.id = t.season_id
        where s.state <> 'archived'
          and exists (select from task_assignee a where a.task_id = t.id and a.person_id = $1::uuid)
        order by t.state = 'done', (t.due_on < (now() at time zone s.time_zone)::date) desc, t.due_on nulls last, t.title, t.id
        limit $2`,
      [person, KEPT_TASKS_MOST],
    ),
  );
  if (rows.length === 0) return [];
  const teams = new Map<string, string>();
  for (const team of await listTaskTeams(client, null)) teams.set(team.id, team.name);
  const items = rowsOf<{ id: string; task: string; label: string; done: boolean }>(
    await client.query(
      `select id::text as id, task_id::text as task, label, done from task_check_item
        where task_id = any($1::uuid[]) order by created_at, id`,
      [rows.map((row) => row.id)],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    team: row.team,
    teamName: teams.get(row.team) ?? '',
    title: row.title,
    dueOn: row.due_on,
    state: row.state,
    version: row.version,
    overdue: row.overdue,
    dueToday: row.due_today,
    items: items
      .filter((item) => item.task === row.id)
      .map((item) => ({ id: item.id, label: item.label, done: item.done })),
  }));
}
