/**
 * What the task pages read (docs/slices/P3-05.md), each in one transaction: in the person's own context for
 * the portal's pages of a member (their teams' tasks, their own tasks, one task), under `tasks.manage` for a
 * leader's pages and the control panel's. The rules are `@platform/season/tasks/*`; nothing here decides
 * access beyond saying whether the reader may also change what they read, which only decides whether a link
 * or a form is drawn: every post is guarded on its own.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { TaskError } from '@platform/season/tasks/errors';
import {
  attachmentOf,
  type ListedTask,
  listTaskPeople,
  listTasks,
  listTaskTeams,
  readTask,
  type TaskDetail,
  type TaskPerson,
  type TaskSeason,
  type TaskTeam,
  taskSeason,
} from '@platform/season/tasks/tasks';
import { teamsInOrder } from '@platform/season/teams/order';
import type { AstroGlobal } from 'astro';
import type pg from 'pg';

import { type ApplicantRequest, applicantRequest, asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';
import { type TeamColour, teamColour } from '../panel/faces.ts';
import { loadMore } from '../portal/load.ts';

import { type DueChoice, dueChoices } from './lists.ts';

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
  tasks: ListedTask[];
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
): Promise<{ tasks: ListedTask[]; actor: Actor | undefined }> {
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

/** What a new task is given from: the teams the actor makes tasks for, their members, and the days offered. */
export interface NewTaskPage {
  teams: TaskTeam[];
  people: ReadonlyMap<string, TaskPerson[]>;
  days: DueChoice[];
}

/** The teams the actor makes tasks for, of seasons that are not archived, for the page of a leader's new task. */
export async function loadNewTask(pool: pg.Pool, actor: Actor): Promise<NewTaskPage> {
  return asStaff(pool, actor, 'tasks.manage', async (client) => {
    const teams = (await listTaskTeams(client, null)).filter(
      (team) => team.season.state !== 'archived',
    );
    const people = await listTaskPeople(
      client,
      teams.map((team) => team.id),
    );
    // The days of a season are offered where every team is of that one; else the next Friday alone.
    const seasons = await Promise.all(
      [...new Set(teams.map((team) => team.season.id))]
        .slice(0, 1)
        .map((season) => taskSeason(client, season)),
    );
    const [season] = seasons;
    const one = teams.every((team) => team.season.id === season?.id);
    return {
      teams,
      people,
      days: season === undefined ? [] : dueChoices(season.today, one ? season : undefined),
    };
  });
}

/** The colour of each team of a season, for whoever may read its teams; none for whoever may not. */
export async function loadTeamColours(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<ReadonlyMap<string, TeamColour>> {
  if (!isPlain(authorize(actor, 'teams.read', { season }))) return new Map();
  return asStaff(pool, actor, 'teams.read', async (client) => {
    const teams = await teamsInOrder(client, [season]);
    return new Map(teams.map(({ id, order }) => [id, teamColour(order)]));
  });
}

/** Whether the actor gives the tasks of a season: they hold `tasks.manage` for it, and not for a team of it alone. */
export function givesTasksOf(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'tasks.manage', { season }));
}

/** A season's tasks across its teams, as whoever gives them reads them. */
export interface SeasonTasksPage {
  season: TaskSeason;
  teams: TaskTeam[];
  colours: ReadonlyMap<string, TeamColour>;
  /** The team the list is narrowed to. */
  team: TaskTeam | undefined;
  tasks: ListedTask[];
  /** The members of each team, for the sheet of a new task; none in an archived season. */
  people: ReadonlyMap<string, TaskPerson[]>;
}

/** The tasks of a season under `tasks.manage`, of one team when `team` names one of its own. */
export async function loadSeasonTasks(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  team?: string,
): Promise<SeasonTasksPage> {
  const page = await asStaff(pool, actor, 'tasks.manage', async (client) => {
    const found = await taskSeason(client, season);
    const teams = await listTaskTeams(client, season);
    const chosen = teams.find((each) => each.id === team);
    const tasks = await listTasks(client, { season, team: chosen?.id }, actor.person);
    const people =
      found.state === 'archived'
        ? new Map<string, TaskPerson[]>()
        : await listTaskPeople(
            client,
            teams.map((each) => each.id),
          );
    return { season: found, teams, team: chosen, tasks, people };
  });
  return { ...page, colours: await loadTeamColours(pool, actor, season) };
}

/** The file of a task the context reads, under the name the task gives it, or null. */
export async function taskFile(client: pg.PoolClient, task: string): Promise<MediaAsset | null> {
  const file = await attachmentOf(client, task);
  const asset = file === null ? null : await getAsset(client, file.id);
  return asset === null ? null : { ...asset, name: file?.name ?? null };
}

/** The file of a task the person reads in their own context, or null. */
export function loadOwnAttachment(
  pool: pg.Pool,
  person: string,
  task: string,
): Promise<MediaAsset | null> {
  return asOwn(pool, person, (client) => taskFile(client, task));
}
