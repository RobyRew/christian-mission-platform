/**
 * The posts of the task pages (docs/slices/P3-05.md), each a form with `action`, run inside the page's
 * transaction through `@platform/season/tasks/*`, which refuses with a `TaskError`: an assignee's in their
 * own context, a manager's under `tasks.manage`. Each gives the word of the line `?done=` shows after it, the
 * task it made, and the file it let go, which the page deletes once the transaction is over. A post that
 * names no action of its page is `UnknownAction` (400).
 *
 * docs/hardening.md, review H4, P3-05.2 and P3-05.4: a manager's page passed every post to the manager's
 * actions, so the season's tab (which draws a card's move and a new task) took a removal or a detachment and
 * left the task's file with nothing naming it, and a post to one season's page could act on a task of another
 * season in the actor's reach. A page now names the actions it draws (`ManageScope.actions`) and the season
 * of its address (`ManageScope.season`): another action is `UnknownAction`, and a task or a team of another
 * season is `not_found`, inside the page's transaction.
 */
import type { Queryable } from '@platform/db/context';
import { TaskError } from '@platform/season/tasks/errors';
import {
  readId,
  readIds,
  readLabel,
  readState,
  readTaskValues,
  readVersion,
} from '@platform/season/tasks/input';
import {
  addItem,
  assignTask,
  createTask,
  listTaskTeams,
  moveTask,
  removeItem,
  removeTask,
  saveTask,
  setAttachment,
  tickItem,
  unassignTask,
} from '@platform/season/tasks/tasks';

import { UnknownAction } from '../staff/form.ts';

/** What a post did. */
export interface Done {
  /** The word of `?done=`. */
  done: string;
  /** The task it made or acted on. */
  task?: string;
  /** A file no task names any more, to delete after the commit. */
  discard?: string | null;
}

function valuesOf(form: URLSearchParams) {
  return readTaskValues({
    title: form.get('title'),
    description: form.get('description'),
    dueOn: form.get('dueOn'),
  });
}

/** An assignee's post: move their task to a state, or tick an item of it. */
export async function performOwnTaskAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<Done> {
  const task = readId(form.get('task'), 'task');
  switch (form.get('action')) {
    case 'task.state':
      await moveTask(client, {
        id: task,
        expected: readVersion(form.get('expected')),
        state: readState(form.get('state')),
      });
      return { done: 'task.state', task };
    case 'task.item':
      await tickItem(client, {
        task,
        item: readId(form.get('item'), 'item'),
        done: form.get('done') === 'yes',
      });
      return { done: 'task.item', task };
    default:
      throw new UnknownAction();
  }
}

/** The actions of a manager's post. */
export const MANAGE_ACTIONS = [
  'task.add',
  'task.save',
  'task.state',
  'task.assign',
  'task.unassign',
  'task.item.add',
  'task.item',
  'task.item.remove',
  'task.detach',
  'task.remove',
] as const;

export type ManageAction = (typeof MANAGE_ACTIONS)[number];

/** What a page holds a manager's post to. */
export interface ManageScope {
  /** The actions the page draws; another is `UnknownAction`. Every manager's action when absent. */
  actions?: readonly ManageAction[];
  /** The season the page's address names: a task or a team of another season is `not_found`. */
  season?: string;
}

/** `not_found` unless `task` is a task of `season` that the context reads. */
export async function requireTaskOfSeason(
  client: Queryable,
  task: string,
  season: string,
): Promise<void> {
  const result = (await client.query(`select season_id::text as season from task where id = $1`, [
    task,
  ])) as { rows: { season: string }[] };
  const [row] = result.rows;
  if (row?.season !== season) throw new TaskError('not_found');
}

function isManageAction(action: string | null): action is ManageAction {
  return MANAGE_ACTIONS.some((each) => each === action);
}

/**
 * A manager's post: make a task, change it, give it, its checklist, its file, remove it; held to the actions
 * and the season of `scope`.
 */
export async function performManageAction(
  client: Queryable,
  form: URLSearchParams,
  scope: ManageScope = {},
): Promise<Done> {
  const action = form.get('action');
  if (!isManageAction(action)) throw new UnknownAction();
  if (scope.actions !== undefined && !scope.actions.includes(action)) throw new UnknownAction();
  if (action === 'task.add') {
    const team = readId(form.get('team'), 'team');
    if (scope.season !== undefined) {
      const teams = await listTaskTeams(client, scope.season);
      if (!teams.some((each) => each.id === team)) throw new TaskError('not_found', ['team']);
    }
    const task = await createTask(client, {
      team,
      values: valuesOf(form),
      assignees: readIds(form.getAll('assignee'), 'assignees'),
    });
    return { done: 'task.add', task };
  }
  const task = readId(form.get('task'), 'task');
  if (scope.season !== undefined) await requireTaskOfSeason(client, task, scope.season);
  switch (action) {
    case 'task.save':
      await saveTask(client, {
        id: task,
        expected: readVersion(form.get('expected')),
        values: valuesOf(form),
      });
      return { done: 'task.save', task };
    case 'task.state':
      await moveTask(client, {
        id: task,
        expected: readVersion(form.get('expected')),
        state: readState(form.get('state')),
      });
      return { done: 'task.state', task };
    case 'task.assign':
      await assignTask(client, { id: task, person: readId(form.get('person'), 'person') });
      return { done: 'task.assign', task };
    case 'task.unassign':
      await unassignTask(client, { id: task, person: readId(form.get('person'), 'person') });
      return { done: 'task.unassign', task };
    case 'task.item.add':
      await addItem(client, { task, label: readLabel(form.get('label')) });
      return { done: 'task.item.add', task };
    case 'task.item':
      await tickItem(client, {
        task,
        item: readId(form.get('item'), 'item'),
        done: form.get('done') === 'yes',
      });
      return { done: 'task.item', task };
    case 'task.item.remove':
      await removeItem(client, { task, item: readId(form.get('item'), 'item') });
      return { done: 'task.item.remove', task };
    case 'task.detach': {
      const discard = await setAttachment(client, { id: task, asset: null, name: null });
      return { done: 'task.detach', task, discard };
    }
    case 'task.remove': {
      const discard = await removeTask(client, {
        id: task,
        expected: readVersion(form.get('expected')),
      });
      return { done: 'task.remove', discard };
    }
  }
}
