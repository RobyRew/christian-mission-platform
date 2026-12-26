/**
 * How a list of tasks is parted (docs/plan/01-product.md, TSK-03; docs/slices/P1-22.md, 3.5): Late, This week and
 * Later, by the group the database's date gives each task, and what is done apart. A task given to several teams is
 * one line of the list of them all, and stands where its most pressing team stands.
 */
import { TASK_GROUPS, type ListedTask, type TaskGroup } from '@platform/season/tasks/tasks';

/** A line of a list: a task, and the teams it was given to when they are several. */
export interface TaskLine {
  /** The one the line is written by: the most pressing that is not done, else the first. */
  task: ListedTask;
  /** The same task in each team of the list, this one among them; empty for a task of one team. */
  teams: readonly ListedTask[];
}

const PLACE = [...TASK_GROUPS, 'done'] as const;
const pressing = (one: ListedTask, other: ListedTask): number =>
  PLACE.indexOf(one.group) - PLACE.indexOf(other.group);

/** The lines of `tasks`, in their order: the teams of one task gathered into the first line one of them has. */
export function linesOf(tasks: readonly ListedTask[]): TaskLine[] {
  const lines = new Map<string, ListedTask[]>();
  for (const task of tasks) {
    const key = task.shared?.id ?? task.id;
    lines.set(key, [...(lines.get(key) ?? []), task]);
  }
  return [...lines.values()].flatMap((teams) => {
    const [first] = [...teams].sort(pressing);
    return first === undefined ? [] : [{ task: first, teams: teams.length > 1 ? teams : [] }];
  });
}

/** The lines of a list by their groups, a group without any left out, and those that are done. */
export function partsOf(tasks: readonly ListedTask[]): {
  open: { group: TaskGroup; lines: TaskLine[] }[];
  done: TaskLine[];
} {
  const lines = linesOf(tasks);
  const of = (group: ListedTask['group']): TaskLine[] =>
    lines.filter((line) => line.task.group === group);
  return {
    open: TASK_GROUPS.map((group) => ({ group, lines: of(group) })).filter(
      (part) => part.lines.length > 0,
    ),
    done: of('done'),
  };
}

/** The post of a form that names every team instead of one. */
export const EVERY_TEAM = 'every';

/** The answers of "By when" that are no day: none, and one written in the field beside it. */
export const NO_DAY = '';
export const OTHER_DAY = 'other';

/** A day a new task is given by: a Friday, or one of the season's. */
export interface DueChoice {
  kind: 'weekday' | 'training' | 'mission';
  /** `YYYY-MM-DD`. */
  day: string;
  /** A weekday that is today's too: it is said with its day, for the bare name would be read as today. */
  dated?: true;
}

/** The days offered for a new task: the next Friday, then the season's training and its first day while they are ahead. */
export function dueChoices(
  today: string,
  season: { trainingDay: string | null; startsOn: string | null } | undefined,
): DueChoice[] {
  const friday = new Date(`${today}T12:00:00.000Z`);
  friday.setUTCDate(friday.getUTCDate() + ((5 - friday.getUTCDay() + 6) % 7) + 1);
  const isFriday = new Date(`${today}T12:00:00.000Z`).getUTCDay() === 5;
  const choices: DueChoice[] = [
    {
      kind: 'weekday',
      day: friday.toISOString().slice(0, 10),
      ...(isFriday ? { dated: true } : {}),
    },
  ];
  const add = (kind: DueChoice['kind'], day: string | null | undefined): void => {
    if (day === null || day === undefined || day <= today) return;
    if (!choices.some((choice) => choice.day === day)) choices.push({ kind, day });
  };
  add('training', season?.trainingDay);
  add('mission', season?.startsOn);
  return choices;
}
