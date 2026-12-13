/**
 * The refusals of the tasks of a team (docs/slices/P3-05.md). A message names its code and fields, never a
 * value a person typed.
 *
 * - `not_found`: no such task, team, item or person within reach of the context.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the task changed since the caller read it.
 * - `not_member`: a task is given to a member of its team only.
 * - `assignee_only`: an assignee changes the state of their task and ticks its items, nothing else.
 * - `archived`: the tasks of an archived season do not change.
 */

export type TaskErrorCode =
  'not_found' | 'invalid' | 'stale' | 'not_member' | 'assignee_only' | 'archived';

const MESSAGES: Readonly<Record<TaskErrorCode, string>> = {
  not_found: 'There is no such task, team or person within reach',
  invalid: 'The input does not pass',
  stale: 'The task has changed since it was read',
  not_member: 'A task is given to a member of its team',
  assignee_only: 'An assignee changes the state of a task and nothing else',
  archived: 'The tasks of an archived season do not change',
};

export class TaskError extends Error {
  readonly code: TaskErrorCode;
  readonly fields?: string[];

  constructor(code: TaskErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'TaskError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The refusal each named guard of 0045_tasks.sql stands for. */
const GUARDS: Readonly<Record<string, TaskErrorCode>> = {
  task_assignee_member: 'not_member',
  task_assignee_only: 'assignee_only',
  task_archived: 'archived',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard of
 * 0045 (`not_member`, `assignee_only`, `archived`), another check (`invalid`), a foreign key or row security
 * (`not_found`: what the context does not reach is not there for it), and a value the database cannot read
 * (`invalid`). The driver's message is never passed on.
 */
export function taskRefusalOf(error: unknown): TaskError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514':
      return new TaskError(GUARDS[name] ?? 'invalid');
    case '23503':
    case '42501':
      return new TaskError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new TaskError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `TaskError`; anything else is thrown on as it came.
 * The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw taskRefusalOf(error) ?? error;
  }
}
