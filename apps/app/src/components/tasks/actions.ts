/**
 * The posts of the task pages (docs/slices/P3-05.md), each a form with `action`, run inside the page's
 * transaction through `@platform/season/tasks/*`, which refuses with a `TaskError`: an assignee's in their
 * own context, a manager's under `tasks.manage`. Each gives the word of the line `?done=` shows after it, the
 * task it made, and the file it let go, which the page deletes once the transaction is over. A post that
 * names no action of its page is `UnknownAction` (400).
 */
import type { Queryable } from '@platform/db/context';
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

/** A manager's post: make a task, change it, give it, its checklist, its file, remove it. */
export async function performManageAction(client: Queryable, form: URLSearchParams): Promise<Done> {
  const action = form.get('action');
  if (action === 'task.add') {
    const task = await createTask(client, {
      team: readId(form.get('team'), 'team'),
      values: valuesOf(form),
      assignees: readIds(form.getAll('assignee'), 'assignees'),
    });
    return { done: 'task.add', task };
  }
  const task = readId(form.get('task'), 'task');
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
    default:
      throw new UnknownAction();
  }
}
