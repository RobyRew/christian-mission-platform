/**
 * The addresses of the task pages (docs/slices/P3-05.md, "Routes and guards"). An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** A person's tasks across teams ("My tasks"). */
export const MY_TASKS_PATH = '/portal/tasks';

/** The tasks of the person's teams. */
export const TEAM_TASKS_PATH = '/portal/team/tasks';

/** A new task, made by a leader of the team. */
export const NEW_TASK_PATH = '/portal/team/tasks/new';

/** One task in the portal. */
export function portalTaskPath(task: string): string {
  return `${TEAM_TASKS_PATH}/${encodeURIComponent(task)}`;
}

/** One task's page of changes in the portal, for its team's leaders. */
export function portalEditPath(task: string): string {
  return `${portalTaskPath(task)}/edit`;
}

/** One task's file in the portal. */
export function portalAttachmentPath(task: string): string {
  return `${portalTaskPath(task)}/attachment`;
}

/** The tasks of a season in the control panel. */
export function seasonTasksPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/tasks`;
}

/** One task of a season in the control panel. */
export function panelTaskPath(season: string, task: string): string {
  return `${seasonTasksPath(season)}/${encodeURIComponent(task)}`;
}

/** One task's file in the control panel. */
export function panelAttachmentPath(season: string, task: string): string {
  return `${panelTaskPath(season, task)}/attachment`;
}
