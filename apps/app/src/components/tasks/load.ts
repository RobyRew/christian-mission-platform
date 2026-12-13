/**
 * What the task pages read (docs/slices/P3-05.md), each in one transaction: in the person's own context for
 * the portal's pages of a member (their teams' tasks, their own tasks, one task), under `tasks.manage` for a
 * leader's pages and the control panel's. The rules are `@platform/season/tasks/*`; nothing here decides
 * access beyond saying whether the reader may also change what they read, which only decides whether a link
 * or a form is drawn: every post is guarded on its own.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { TaskError } from '@platform/season/tasks/errors';
import type { TaskState } from '@platform/season/tasks/input';
import {
  attachmentOf,
  listTasks,
  listTaskTeams,
  readTask,
  type TaskCard,
  type TaskDetail,
  type TaskFile,
  type TaskTeam,
  taskSeason,
} from '@platform/season/tasks/tasks';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest, asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { loadMore } from '../portal/load.ts';

/**
 * The request of a leader's page of the portal, which the guard passed with `tasks.manage` and so with an
 * actor: the session, the person's language and the actor. A page reached without one is a fault of the
 * manifest, and is thrown as one.
 */
export async function leaderRequest(
  astro: Pick<AstroGlobal, 'locals' | 'url' | 'cookies' | 'request' | 'response'>,
): Promise<ApplicantRequest & { actor: Actor }> {
  const request = await applicantRequest(astro);
  const { actor } = astro.locals.access;
  if (actor === undefined) throw new Error("A leader's task page was reached without an actor");
  return { ...request, actor };
}

/** Whether the actor holds `tasks.manage` plainly for the team (a leader) or its season (a Coordinator). */
export function managesTeam(
  actor: Actor | undefined,
  team: { id: string; season: string },
): boolean {
  return (
    actor !== undefined &&
    isPlain(authorize(actor, 'tasks.manage', { season: team.season, team: team.id }))
  );
}

/** The tasks of one of the person's teams, the teams to choose from, and the person's actor for the frame. */
export interface TeamTasksPage {
  teams: TaskTeam[];
  team: TaskTeam | undefined;
  tasks: TaskCard[];
  actor: Actor | undefined;
  /** The person leads the team: the page draws the way to a new task. */
  manages: boolean;
}

/** The person's own teams' tasks, the team `team` names or the newest one, in their own context. */
export async function loadTeamTasks(
  pool: pg.Pool,
  person: string,
  team: string | undefined,
): Promise<TeamTasksPage> {
  return asOwn(pool, person, async (client) => {
    const teams = await listTaskTeams(client, null);
    const chosen = teams.find((each) => each.id === team) ?? teams[0];
    const tasks = chosen === undefined ? [] : await listTasks(client, { team: chosen.id }, person);
    const { actor } = await loadMore(client, person);
    return {
      teams,
      team: chosen,
      tasks,
      actor,
      manages:
        chosen !== undefined && managesTeam(actor, { id: chosen.id, season: chosen.season.id }),
    };
  });
}

/** The tasks given to the person across their teams, and their actor for the frame. */
export async function loadMyTasks(
  pool: pg.Pool,
  person: string,
): Promise<{ tasks: TaskCard[]; actor: Actor | undefined }> {
  return asOwn(pool, person, async (client) => {
    const tasks = await listTasks(client, { assignee: person }, person);
    const { actor } = await loadMore(client, person);
    return { tasks, actor };
  });
}

/** One task of the person's teams, in their own context, and whether they lead its team. */
export async function loadOwnTask(
  pool: pg.Pool,
  person: string,
  task: string,
): Promise<{ task: TaskDetail; actor: Actor | undefined; manages: boolean }> {
  return asOwn(pool, person, async (client) => {
    const found = await readTask(client, task, person);
    const { actor } = await loadMore(client, person);
    return {
      task: found,
      actor,
      manages: managesTeam(actor, { id: found.team, season: found.season }),
    };
  });
}

/**
 * One task under `tasks.manage`; with `season`, `not_found` for a task of another season, as the address of
 * the control panel names one.
 */
export async function loadManagedTask(
  pool: pg.Pool,
  actor: Actor,
  task: string,
  season?: string,
): Promise<TaskDetail> {
  return asStaff(pool, actor, 'tasks.manage', async (client) => {
    const found = await readTask(client, task, actor.person);
    if (season !== undefined && found.season !== season) throw new TaskError('not_found');
    return found;
  });
}

/** The teams the actor makes tasks for, of seasons that are not archived. */
export async function loadManagedTeams(pool: pg.Pool, actor: Actor): Promise<TaskTeam[]> {
  return asStaff(pool, actor, 'tasks.manage', async (client) =>
    (await listTaskTeams(client, null)).filter((team) => team.season.state !== 'archived'),
  );
}

/** A season's tasks across its teams, as the control panel draws them. */
export interface SeasonTasksPage {
  season: { id: string; slug: string; name: Record<string, string>; state: string };
  teams: TaskTeam[];
  tasks: TaskCard[];
}

/** The tasks of a season under `tasks.manage`, of one team and one state when the filters name them. */
export async function loadSeasonTasks(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  filter: { team?: string | undefined; state?: TaskState | undefined },
): Promise<SeasonTasksPage> {
  return asStaff(pool, actor, 'tasks.manage', async (client) => {
    const found = await taskSeason(client, season);
    const teams = await listTaskTeams(client, season);
    const team = teams.some((each) => each.id === filter.team) ? filter.team : undefined;
    const tasks = await listTasks(client, { season, team, state: filter.state }, actor.person);
    return { season: found, teams, tasks };
  });
}

/** The file of a task the person reads in their own context, or null. */
export function loadOwnAttachment(
  pool: pg.Pool,
  person: string,
  task: string,
): Promise<TaskFile | null> {
  return asOwn(pool, person, (client) => attachmentOf(client, task));
}

/** The file of a task under `tasks.manage`, or null. */
export function loadManagedAttachment(
  pool: pg.Pool,
  actor: Actor,
  task: string,
): Promise<TaskFile | null> {
  return asStaff(pool, actor, 'tasks.manage', (client) => attachmentOf(client, task));
}
