/**
 * The addresses of the task pages (docs/slices/P3-05.md, "Routes and guards"). An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/**
 * The tasks of a person's own team, a page of Team (docs/slices/P1-23.md, section 4): their own across teams, or all of
 * the team's, by `?show=`.
 */
export const TEAM_TASKS_PATH = '/team/tasks';

/** What the page shows: "Mine", the tasks given to the person, or "All", those of the team. */
export const SHOW_PARAMETER = 'show';
export const SHOWS = ['mine', 'all'] as const;
export type Show = (typeof SHOWS)[number];

/** One task of the person's teams. */
export function portalTaskPath(task: string): string {
  return `${TEAM_TASKS_PATH}/${encodeURIComponent(task)}`;
}

/** One task's page of changes, for its team's leaders. */
export function portalEditPath(task: string): string {
  return `${portalTaskPath(task)}/edit`;
}

/** Where the posts of the person's own tasks go, which a device may keep, and the address "My tasks" had. */
export const MY_TASKS_POST = '/portal/tasks';

/** The same of a team's tasks. */
export const TEAM_TASKS_POST = '/portal/team/tasks';

/** Where a leader's new task is posted, and the address its page had, which leads on to the sheet. */
export const NEW_TASK_POST = '/portal/team/tasks/new';

/** Where the posts of one task go. */
export function taskPostPath(task: string): string {
  return `${TEAM_TASKS_POST}/${encodeURIComponent(task)}`;
}

/** Where the changes of one task are posted. */
export function editPostPath(task: string): string {
  return `${taskPostPath(task)}/edit`;
}

/** The file of one task: read there, and posted there by a leader. */
export function portalAttachmentPath(task: string): string {
  return `${taskPostPath(task)}/attachment`;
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
