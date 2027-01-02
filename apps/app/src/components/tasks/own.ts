/**
 * What the tasks of a person's own team are drawn from (docs/slices/P1-23.md, section 4; docs/slices/P1-22.md, 3.13):
 * the page Tasks of Team at `/team/tasks`, one task and its page of changes, and the same again at the address of a post
 * that was refused, which stays where the posts are (`/portal/tasks`, `/portal/team/tasks`).
 *
 * The page shows "Mine", the tasks given to the person across their teams, or "All", those of one team. Without a word of
 * the address a leader reads all of them, for whom the late ones of others matter, and anybody else their own.
 */
import { normalId } from '@platform/core/access/scopes';
import type { ListedTask, TaskDetail, TaskTeam } from '@platform/season/tasks/tasks';
import type { Actor } from '@platform/core/access/authorize';
import type { AstroGlobal } from 'astro';

import { keptOf } from '../leader/paths.ts';

import {
  loadManagedTask,
  loadMyTasks,
  loadNewTask,
  loadOwnTask,
  loadTeamTasks,
  type NewTaskPage,
} from './load.ts';
import { SHOW_PARAMETER, SHOWS, type Show } from './paths.ts';
import { type Refusal, refusalOf } from './refusal.ts';

type Page = Pick<AstroGlobal, 'locals' | 'url'>;

/** The parameters that say what the list shows, which a press on it keeps. */
export const LIST_PARAMETERS = [SHOW_PARAMETER, 'team'] as const;

/** What an address of before keeps on its way: what the list shows, and what a post left to say. */
export const KEPT_PARAMETERS = [
  ...LIST_PARAMETERS,
  'done',
  'error',
  'task',
  'from',
  'new',
] as const;

/** What the address says of the list. */
export const listOf = (url: URL): Record<string, string> => keptOf(url, LIST_PARAMETERS);

/** The tasks of the person as they were read, or why they were not. */
export interface OwnTasks {
  show: Show;
  teams: readonly TaskTeam[];
  team: TaskTeam | undefined;
  mine: readonly ListedTask[];
  all: readonly ListedTask[];
  actor: Actor | undefined;
  /** What a new task is given from, for the leader of the team while its season is not archived. */
  give: NewTaskPage | undefined;
  refusal: Refusal | undefined;
  /** The tasks could not be read. */
  failed: boolean;
  status: number;
}

/** Reads the page after a post that was `refused`, or none; a post that failed has the list read again all the same. */
export async function readOwnTasks(
  { locals, url }: Page,
  person: string | undefined,
  refused?: Refusal,
): Promise<OwnTasks> {
  const asked = SHOWS.find((show) => show === url.searchParams.get(SHOW_PARAMETER));
  const read: OwnTasks = {
    show: asked ?? 'mine',
    teams: [],
    team: undefined,
    mine: [],
    all: [],
    actor: undefined,
    give: undefined,
    refusal: refused,
    failed: false,
    status: refused?.status ?? 200,
  };
  if (person === undefined) return read;
  const where = { requestId: locals.requestId, page: 'tasks.own' };
  const { pool } = locals.services();
  let of: Awaited<ReturnType<typeof loadTeamTasks>>;
  let mine: readonly ListedTask[];
  try {
    of = await loadTeamTasks(pool, person, normalId(url.searchParams.get('team') ?? ''));
    mine = (await loadMyTasks(pool, person)).tasks;
  } catch (error) {
    const refusal = refusalOf(error, where);
    return { ...read, refusal, failed: true, status: refusal.status };
  }
  const { teams, team, tasks, actor, manages } = of;
  const all = {
    ...read,
    show: asked ?? (manages ? 'all' : 'mine'),
    teams,
    team,
    mine,
    all: tasks,
    actor,
  };
  if (!manages || actor === undefined || team?.season.state === 'archived') return all;
  try {
    return { ...all, give: await loadNewTask(pool, actor) };
  } catch (error) {
    // The list stands without the sheet; a post of it that was refused is told over the list.
    refusalOf(error, where);
    return all;
  }
}

/** One task as it was read. */
export interface OwnTask {
  task: TaskDetail | undefined;
  actor: Actor | undefined;
  /** The person leads its team. */
  manages: boolean;
  missing: boolean;
  refusal: Refusal | undefined;
  status: number;
}

async function readOne(
  { locals }: Pick<Page, 'locals'>,
  page: string,
  refused: Refusal | undefined,
  load: (() => Promise<Pick<OwnTask, 'task' | 'actor' | 'manages'>>) | undefined,
): Promise<OwnTask> {
  const none = { task: undefined, actor: undefined, manages: false };
  const nothing: OwnTask = { ...none, missing: true, refusal: undefined, status: 404 };
  if (load === undefined) return nothing;
  try {
    return { ...(await load()), missing: false, refusal: refused, status: refused?.status ?? 200 };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page });
    if (refusal.kind === 'refused' && refusal.code === 'not_found') return nothing;
    return { ...none, missing: false, refusal, status: refusal.status };
  }
}

/** One task of the person's teams, in their own context; one they do not read is not there. */
export function readOwnTask(
  page: Pick<Page, 'locals'>,
  person: string | undefined,
  id: string | undefined,
  refused?: Refusal,
): Promise<OwnTask> {
  return readOne(
    page,
    'tasks.task',
    refused,
    person === undefined || id === undefined
      ? undefined
      : () => loadOwnTask(page.locals.services().pool, person, id),
  );
}

/** One task of a team the actor makes tasks for, for its page of changes. */
export function readTaskToChange(
  page: Pick<Page, 'locals'>,
  actor: Actor,
  id: string | undefined,
  refused?: Refusal,
): Promise<OwnTask> {
  return readOne(
    page,
    'tasks.edit',
    refused,
    id === undefined
      ? undefined
      : async () => ({
          task: await loadManagedTask(page.locals.services().pool, actor, id),
          actor,
          manages: true,
        }),
  );
}
