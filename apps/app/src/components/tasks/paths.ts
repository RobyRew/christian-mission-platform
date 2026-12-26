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

/**
 * The tasks of a season for whoever gives them, the view Tasks of Calendar (docs/slices/P1-23.md, section 4); the
 * season in hand stands in `?season=`.
 */
export const TASKS_PATH = '/calendar/tasks';

/** One of them. */
export function taskPath(task: string): string {
  return `${TASKS_PATH}/${encodeURIComponent(task)}`;
}

/** Where the posts of a season's tasks go, and the address their page had, which leads on. */
export function seasonTasksPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/tasks`;
}

/** Where the posts of one task of a season go, and the address its page had, which leads on. */
export function panelTaskPath(season: string, task: string): string {
  return `${seasonTasksPath(season)}/${encodeURIComponent(task)}`;
}

/** The file of a task of a season. */
export function panelAttachmentPath(season: string, task: string): string {
  return `${panelTaskPath(season, task)}/attachment`;
}
