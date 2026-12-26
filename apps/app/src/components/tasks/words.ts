/**
 * The words of the task pages (docs/slices/P3-05.md): a state, a due date and its mark, a refusal, the fields
 * it names, and the line `?done=` shows. Each is a message key of packages/i18n.
 */
import { siteDateLocale } from '@platform/content/dates';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import type { TaskErrorCode } from '@platform/season/tasks/errors';
import { isTeamFunction } from '@platform/season/teams/input';
import type { TaskState } from '@platform/season/tasks/input';
import type { ListedTask, TaskCard, TaskGroup, TaskPerson } from '@platform/season/tasks/tasks';

import { countText } from '../applications/words.ts';
import { functionText } from '../teams/words.ts';

import type { DueChoice } from './lists.ts';

/** The headings a list of tasks is parted by (TSK-03). */
const GROUPS: Readonly<Record<TaskGroup, MessageKey>> = {
  late: 'tasks.group.late',
  week: 'tasks.group.week',
  later: 'tasks.group.later',
};

export function groupText(t: Translate, group: TaskGroup): string {
  return t(GROUPS[group]);
}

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

/**
 * The due line of a task and the tone of its mark: overdue, due today, a date, or none. It is the line of a page a
 * device keeps, whose date stays true; a list that is read once says by how many days a task is late (`whenText`).
 */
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

/** "3 days late". */
function lateText(t: Translate, days: number, locale: Locale): string {
  return t(plural(locale, 'panel.today.late', days), { count: countText(locale, days) });
}

const inUtc = (day: string): Date => new Date(`${day}T12:00:00.000Z`);

/** A day of the calendar as a list says it: its weekday within a week from today, else the day and the month. */
function dayWords(day: string, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), { ...options, timeZone: 'UTC' }).format(
    inUtc(day),
  );
}

/**
 * When a task is due, as a line of a list says it: "3 days late", "today", "by tomorrow", "by Friday" within the
 * week that comes, "by 28 June" after it, with its year when it is not this one. Nothing for a task without a day, nor
 * for one that is done.
 */
export function whenText(
  t: Translate,
  task: Pick<ListedTask, 'dueOn' | 'days' | 'group'>,
  locale: Locale,
): string | undefined {
  const { dueOn, days, group } = task;
  if (dueOn === null || days === null || group === 'done') return undefined;
  if (days < 0) return lateText(t, -days, locale);
  if (days === 0) return t('tasks.by.today');
  if (days === 1) return t('tasks.by.tomorrow');
  if (days < 7) return t('tasks.by.weekday', { day: dayWords(dueOn, locale, { weekday: 'long' }) });
  const today = inUtc(dueOn);
  today.setUTCDate(today.getUTCDate() - days);
  const sameYear = dueOn.startsWith(`${String(today.getUTCFullYear())}-`);
  return t('tasks.by.date', {
    day: dayWords(dueOn, locale, {
      day: 'numeric',
      month: 'long',
      ...(sameYear ? {} : { year: 'numeric' }),
    }),
  });
}

/** The people of a task with the reader first, who is told of their own before anybody else's. */
const readerFirst = (
  people: readonly TaskPerson[],
  reader: string | undefined,
): readonly TaskPerson[] =>
  people.toSorted((one, other) => Number(other.person === reader) - Number(one.person === reader));

/** Whose face stands beside a task: the reader's when it is theirs, else that of the first who has it. */
export function firstOf(
  people: readonly TaskPerson[],
  reader: string | undefined,
): TaskPerson | undefined {
  return readerFirst(people, reader)[0];
}

/** "Sofía", "Sofía and Ana", or the first and how many more; the reader is "You", and first. */
export function whoText(
  t: Translate,
  people: readonly TaskPerson[],
  locale: Locale,
  reader: string | undefined,
): string {
  if (people.length === 0) return t('tasks.nobody');
  const names = readerFirst(people, reader).map((person) =>
    person.person === reader ? t('tasks.you') : person.givenName,
  );
  const [first = ''] = names;
  const more = names.length - 1;
  return more < 2
    ? new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(names)
    : t(plural(locale, 'history.names', more), { names: first, count: countText(locale, more) });
}

/** "5 of 7 teams have done it". */
export function teamsText(
  t: Translate,
  shared: { done: number; all: number },
  locale: Locale,
): string {
  return t(plural(locale, 'tasks.teams.done', shared.all), {
    done: countText(locale, shared.done),
    all: countText(locale, shared.all),
  });
}

const DUE: Readonly<Record<DueChoice['kind'], MessageKey | undefined>> = {
  weekday: undefined,
  training: 'tasks.by.training',
  mission: 'tasks.by.mission',
};

/** A day offered for a new task: "Friday", on a Friday "Friday 14 May", "Training, 10 July". */
export function choiceText(t: Translate, { kind, day, dated }: DueChoice, locale: Locale): string {
  const key = DUE[kind];
  if (key !== undefined)
    return t(key, { day: dayWords(day, locale, { day: 'numeric', month: 'long' }) });
  const weekday = dayWords(day, locale, {
    weekday: 'long',
    ...(dated === true ? { day: 'numeric', month: 'long' } : {}),
  });
  return `${weekday.slice(0, 1).toLocaleUpperCase(siteDateLocale(locale))}${weekday.slice(1)}`;
}

/** What is asked again of each field of a task that was refused. */
const FAULTS: Readonly<Record<string, MessageKey>> = {
  title: 'tasks.fault.title',
  team: 'tasks.fault.team',
  person: 'tasks.fault.team',
  dueOn: 'tasks.fault.dueOn',
};

export function faultText(t: Translate, field: string): string {
  return t((Object.hasOwn(FAULTS, field) ? FAULTS[field] : undefined) ?? 'tasks.fault.invalid');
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

/** What a person does in the team, or nothing for a function the list does not hold. */
export function roleText(t: Translate, person: TaskPerson): string | undefined {
  return isTeamFunction(person.function) ? functionText(t, person.function) : undefined;
}
