/**
 * The invented tasks of the featured season's teams (docs/slices/P3-05.md, choice 11): five tasks of the north
 * team, one of each state and mark (overdue, due today, due later, done, without a date), and one of the
 * riverside team; their assignees, all members of the team; and the checklists of two of them. Nadia, the
 * north team's leader with the account `user-nadia`, has three; Iris, its assistant leader, made most of them.
 *
 * The due dates are counted from the day the seed is loaded (UTC), so that the boards always show an overdue
 * task and one due today; every other moment is fixed, as the rows of teams.ts are. The ids of the teams and
 * the people are the ones teams.ts gives them, repeated as text so that this module imports nothing of it.
 */
import { organisationDay } from '@platform/core/season/time';

import type { task, taskAssignee, taskCheckItem } from '../schema.ts';

export type SeedTask = typeof task.$inferInsert & { id: string };
export type SeedTaskAssignee = typeof taskAssignee.$inferInsert;
export type SeedTaskCheckItem = typeof taskCheckItem.$inferInsert & { id: string };

/** What the tasks of the seed add, in the order `seed.ts` writes it. */
export interface SeedTasks {
  tasks: readonly SeedTask[];
  assignees: readonly SeedTaskAssignee[];
  items: readonly SeedTaskCheckItem[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const TEAM_RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
const SAM = '5eed0001-0000-4000-8000-000000000004';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const IRIS = '5eed0203-0001-4000-8000-000000000002';
const TOMAS = '5eed0203-0001-4000-8000-000000000003';
const VERA = '5eed0203-0001-4000-8000-000000000004';
const RADU = '5eed0203-0001-4000-8000-000000000006';
const SARA = '5eed0203-0001-4000-8000-000000000007';

/** An id of this module: `5eed0305` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0305-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const MADE_AT = new Date('2026-12-06T09:00:00.000Z');
const TICKED_AT = new Date('2026-12-08T17:30:00.000Z');
const DONE_AT = new Date('2026-12-07T12:00:00.000Z');

/** The day `days` from today where the seed's seasons are, written `YYYY-MM-DD`. */
function dayFromToday(days: number): string {
  const day = new Date(`${organisationDay(new Date())}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

const PRINT = id('0001', 1);
const CRAFTS = id('0001', 2);
const GAMES = id('0001', 3);
const HALL = id('0001', 4);
const SONGS = id('0001', 5);
const FORMS = id('0001', 6);

export const SEED_TASK_ROWS: readonly SeedTask[] = [
  {
    id: PRINT,
    teamId: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    title: 'Print the lesson sheets for week one',
    description:
      'Three lessons, forty copies each, on the church office printer. Ask the host church for paper.',
    dueOn: dayFromToday(0),
    state: 'doing',
    createdBy: IRIS,
    createdAt: MADE_AT,
    updatedAt: TICKED_AT,
  },
  {
    id: CRAFTS,
    teamId: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    title: 'Buy the craft materials',
    description:
      'Glue, coloured paper and scissors for sixty, from the list in the planning resource.',
    dueOn: dayFromToday(-3),
    state: 'todo',
    createdBy: IRIS,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
  },
  {
    id: GAMES,
    teamId: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    title: 'Plan the games of the first day',
    dueOn: dayFromToday(5),
    state: 'todo',
    createdBy: IRIS,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
  },
  {
    id: HALL,
    teamId: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    title: 'Confirm the hall with the host church',
    dueOn: dayFromToday(-7),
    state: 'done',
    createdBy: SAM,
    createdAt: MADE_AT,
    updatedAt: DONE_AT,
    doneAt: DONE_AT,
  },
  {
    id: SONGS,
    teamId: TEAM_NORTH,
    seasonId: SUMMER_CAMPS,
    title: 'Choose the songs for the opening',
    state: 'todo',
    createdBy: IRIS,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
  },
  {
    id: FORMS,
    teamId: TEAM_RIVERSIDE,
    seasonId: SUMMER_CAMPS,
    title: 'Collect the signed registration forms',
    dueOn: dayFromToday(2),
    state: 'doing',
    createdBy: RADU,
    createdAt: MADE_AT,
    updatedAt: MADE_AT,
  },
];

export const SEED_TASK_ASSIGNEES: readonly SeedTaskAssignee[] = [
  { taskId: PRINT, teamId: TEAM_NORTH, personId: NADIA, assignedBy: IRIS, createdAt: MADE_AT },
  { taskId: PRINT, teamId: TEAM_NORTH, personId: TOMAS, assignedBy: IRIS, createdAt: MADE_AT },
  { taskId: CRAFTS, teamId: TEAM_NORTH, personId: IRIS, assignedBy: SAM, createdAt: MADE_AT },
  { taskId: GAMES, teamId: TEAM_NORTH, personId: NADIA, assignedBy: IRIS, createdAt: MADE_AT },
  { taskId: GAMES, teamId: TEAM_NORTH, personId: VERA, assignedBy: IRIS, createdAt: MADE_AT },
  { taskId: HALL, teamId: TEAM_NORTH, personId: NADIA, assignedBy: SAM, createdAt: MADE_AT },
  { taskId: FORMS, teamId: TEAM_RIVERSIDE, personId: SARA, assignedBy: RADU, createdAt: MADE_AT },
];

export const SEED_TASK_ITEMS: readonly SeedTaskCheckItem[] = [
  {
    id: id('0003', 1),
    taskId: PRINT,
    teamId: TEAM_NORTH,
    label: 'Lesson one: the lost sheep',
    done: true,
    doneBy: NADIA,
    doneAt: TICKED_AT,
    createdAt: new Date('2026-12-06T09:00:01.000Z'),
  },
  {
    id: id('0003', 2),
    taskId: PRINT,
    teamId: TEAM_NORTH,
    label: 'Lesson two: the good Samaritan',
    done: true,
    doneBy: TOMAS,
    doneAt: TICKED_AT,
    createdAt: new Date('2026-12-06T09:00:02.000Z'),
  },
  {
    id: id('0003', 3),
    taskId: PRINT,
    teamId: TEAM_NORTH,
    label: 'Lesson three: the prodigal son',
    createdAt: new Date('2026-12-06T09:00:03.000Z'),
  },
  {
    id: id('0003', 4),
    taskId: GAMES,
    teamId: TEAM_NORTH,
    label: 'List the games by age group',
    createdAt: new Date('2026-12-06T09:00:04.000Z'),
  },
  {
    id: id('0003', 5),
    taskId: GAMES,
    teamId: TEAM_NORTH,
    label: 'Find the balls and the ropes',
    createdAt: new Date('2026-12-06T09:00:05.000Z'),
  },
];

export const SEED_TASKS: SeedTasks = {
  tasks: SEED_TASK_ROWS,
  assignees: SEED_TASK_ASSIGNEES,
  items: SEED_TASK_ITEMS,
};

/** No task: for a seed of other data. */
export const NO_TASKS: SeedTasks = { tasks: [], assignees: [], items: [] };
