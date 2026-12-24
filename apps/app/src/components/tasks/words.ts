/**
 * The words of the task pages (docs/slices/P3-05.md): a state, a due date and its mark, a refusal, the fields
 * it names, and the line `?done=` shows. Each is a message key of packages/i18n.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { Locale, MessageKey, Translate } from '@platform/i18n';
import type { TaskErrorCode } from '@platform/season/tasks/errors';
import { isTeamFunction } from '@platform/season/teams/input';
import type { TaskState } from '@platform/season/tasks/input';
import type { TaskCard, TaskPerson } from '@platform/season/tasks/tasks';

import { functionText } from '../teams/words.ts';

const STATES: Readonly<Record<TaskState, MessageKey>> = {
  todo: 'tasks.state.todo',
  doing: 'tasks.state.doing',
  done: 'tasks.state.done',
};

export function stateText(t: Translate, state: TaskState): string {
  return t(STATES[state]);
}

/** The words of the button that moves a task to `state`. */
const MOVES: Readonly<Record<TaskState, MessageKey>> = {
  todo: 'tasks.move.todo',
  doing: 'tasks.move.doing',
  done: 'tasks.move.done',
};

export function moveText(t: Translate, state: TaskState): string {
  return t(MOVES[state]);
}

/** A date of the calendar `YYYY-MM-DD` in the page's language, read as a day of no time zone. */
export function dayText(day: string, locale: Locale): string {
  const date = new Date(`${day}T12:00:00.000Z`);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** A date as a due line writes it: the year only when it is not this one. */
function shortDayText(day: string, locale: Locale, now: Date): string {
  if (!day.startsWith(`${String(now.getUTCFullYear())}-`)) return dayText(day, locale);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T12:00:00.000Z`));
}

/** The due line of a task and the tone of its mark: overdue, due today, a date, or none. */
export function dueOf(
  t: Translate,
  task: Pick<TaskCard, 'dueOn' | 'overdue' | 'dueToday'>,
  locale: Locale,
  now: Date = new Date(),
): { text: string; tone: 'danger' | 'warn' | 'neutral' } | undefined {
  if (task.dueOn === null) return undefined;
  const date = shortDayText(task.dueOn, locale, now);
  if (task.overdue) return { text: t('tasks.due.overdue', { date }), tone: 'danger' };
  if (task.dueToday) return { text: t('tasks.due.today'), tone: 'warn' };
  return { text: t('tasks.due.on', { date }), tone: 'neutral' };
}

const REFUSALS: Readonly<Record<TaskErrorCode | 'form' | 'failed', MessageKey>> = {
  not_found: 'tasks.refused.not_found',
  invalid: 'tasks.refused.invalid',
  stale: 'tasks.refused.stale',
  not_member: 'tasks.refused.not_member',
  assignee_only: 'tasks.refused.assignee_only',
  archived: 'tasks.refused.archived',
  form: 'tasks.refused.form',
  failed: 'error.server.text',
};

export function refusalText(t: Translate, code: TaskErrorCode | 'form' | 'failed'): string {
  return t(REFUSALS[code]);
}

/** The name of each field a refusal may name. */
const FIELDS: Readonly<Record<string, MessageKey>> = {
  title: 'tasks.field.title',
  description: 'tasks.field.description',
  dueOn: 'tasks.field.dueOn',
  team: 'tasks.field.team',
  state: 'tasks.field.state',
  label: 'tasks.field.label',
  person: 'tasks.field.assignees',
  assignees: 'tasks.field.assignees',
  item: 'tasks.field.items',
  expected: 'teams.field.expected',
};

/** The fields of a refusal in words, the unknown ones left out. */
export function fieldsText(t: Translate, fields: readonly string[]): string {
  return fields
    .map((field) => FIELDS[field])
    .filter((key): key is MessageKey => key !== undefined)
    .map((key) => t(key))
    .join(', ');
}

/** What each action did, as the line `?done=` shows. */
const DONE: Readonly<Record<string, MessageKey>> = {
  'task.add': 'tasks.done.add',
  'task.save': 'tasks.done.save',
  'task.state': 'tasks.done.state',
  'task.assign': 'tasks.done.assign',
  'task.unassign': 'tasks.done.unassign',
  'task.item.add': 'tasks.done.itemAdd',
  'task.item': 'tasks.done.item',
  'task.item.remove': 'tasks.done.itemRemove',
  'task.remove': 'tasks.done.remove',
  'task.attach': 'tasks.done.attach',
  'task.detach': 'tasks.done.detach',
};

/** The line of `?done=`, or nothing for a value that names no action. */
export function doneText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(DONE, value)) return undefined;
  const key = DONE[value];
  return key === undefined ? undefined : t(key);
}

/** What each failed upload says, as the line `?error=` shows. */
const UPLOAD_ERRORS: Readonly<Record<string, MessageKey>> = {
  'upload.type': 'tasks.upload.type',
  'upload.empty': 'tasks.upload.empty',
  'upload.not_found': 'tasks.refused.not_found',
  'upload.failed': 'error.server.text',
};

/** The line of `?error=` an upload left, or nothing. */
export function uploadErrorText(t: Translate, value: string | null): string | undefined {
  if (value === null || !Object.hasOwn(UPLOAD_ERRORS, value)) return undefined;
  const key = UPLOAD_ERRORS[value];
  return key === undefined ? undefined : t(key);
}

/** A person's full name. */
export function nameOf(person: { givenName: string; familyName: string }): string {
  return `${person.givenName} ${person.familyName}`;
}

/** A member of a team with their function, as the choice of whom to give a task to names them. */
export function memberText(t: Translate, person: TaskPerson): string {
  return isTeamFunction(person.function)
    ? `${nameOf(person)} · ${functionText(t, person.function)}`
    : nameOf(person);
}
