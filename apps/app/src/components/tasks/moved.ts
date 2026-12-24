/**
 * What a page of tasks says after a task was moved with one tap (docs/slices/P3-05.md; TSK-02): the address a
 * post leads back to names the task and the state it came from, so that the line of `?done=` can name the task
 * and offer the way back. The way back is a move as any other, posted with the version the page has just read;
 * nothing of the address is trusted beyond naming a task the reader was given to see.
 */
import { isTaskState, type TaskState } from '@platform/season/tasks/input';

import type { Done } from './actions.ts';

/** The field a form that moves a task carries: the state it was drawn in. */
export const FROM_FIELD = 'from';

/** The parameters of the address after a post: what was done and, for a move, the task and its state before. */
export function doneParameters(form: URLSearchParams, done: Done): Record<string, string> {
  const from = form.get(FROM_FIELD);
  if (done.done !== 'task.state' || done.task === undefined || !isTaskState(from)) {
    return { done: done.done };
  }
  return { done: done.done, task: done.task, from };
}

/** A task just moved, as the page reads it now, and the state it came from. */
export interface Moved {
  id: string;
  title: string;
  version: number;
  state: TaskState;
  from: TaskState;
}

/** The task the address says was just moved, when it is one of `tasks` and is still where it was moved to. */
export function movedOf(
  url: URL,
  tasks: readonly { id: string; title: string; version: number; state: TaskState }[],
): Moved | undefined {
  if (url.searchParams.get('done') !== 'task.state') return undefined;
  const from = url.searchParams.get(FROM_FIELD);
  const task = tasks.find((each) => each.id === url.searchParams.get('task'));
  if (task === undefined || !isTaskState(from) || from === task.state) return undefined;
  const { id, title, version, state } = task;
  return { id, title, version, state, from };
}
