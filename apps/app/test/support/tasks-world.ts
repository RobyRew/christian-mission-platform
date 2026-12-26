/**
 * The tasks of an invented season, as @platform/season/tasks reads them on Friday 7 May 2027: late ones, one of them
 * begun, what is due within the week, what comes later, one that is done, and one given to seven teams.
 */
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import type { ListedTask, TaskDetail, TaskPerson, TaskTeam } from '@platform/season/tasks/tasks';

import type { TeamColour } from '../../src/components/panel/faces.ts';
import type { SeasonTasksPage } from '../../src/components/tasks/load.ts';
import { THIS_YEAR } from './shell-world.ts';

export const TODAY = '2027-05-07';

const idOf = (kind: string, number: number): string =>
  `${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;

const director = PERSONAS.find((each) => each.name === 'director');
const directing = director === undefined ? undefined : actorOf(director);
if (directing === undefined) throw new Error('The harness has no director');

const person = (number: number, givenName: string, familyName: string): TaskPerson => ({
  person: idOf('5ca1e002', number),
  givenName,
  familyName,
  function: number % 2 === 0 ? 'leader' : 'member',
});

/** Who reads the season's tasks, and has one of them. */
export const READER: TaskPerson = {
  person: directing.person,
  givenName: 'Mircea',
  familyName: 'Exemplu',
  function: 'member',
};
export const SOFIA = person(1, 'Sofía', 'Vega');
export const DARIA = person(2, 'Daria', 'Moraru');
export const LUCIA = person(3, 'Lucía', 'Campos');
export const PAVEL = person(4, 'Pavel', 'Corn');

const NAMES = [
  'Livada Veche',
  'Podul Vechi',
  'Izvorul Rece',
  'Moara de Jos',
  'Lunca Mare',
  'Valea Lungă',
  'Dealul Verde',
];

export const TEAMS: TaskTeam[] = NAMES.map((name, index) => ({
  id: index === 0 ? PLACES.teamA : idOf('5ca1e003', index),
  name,
  season: {
    id: THIS_YEAR.id,
    slug: THIS_YEAR.slug,
    name: THIS_YEAR.name,
    state: THIS_YEAR.state,
  },
  namesPeople: true,
}));
export const [LIVADA, PODUL, IZVORUL, MOARA] = TEAMS as [TaskTeam, TaskTeam, TaskTeam, TaskTeam];

const COLOURS: readonly TeamColour[] = ['aqua', 'pink', 'red', 'violet', 'green', 'blue', 'yellow'];
export const TEAM_COLOURS: ReadonlyMap<string, TeamColour> = new Map(
  TEAMS.map((team, index) => [team.id, COLOURS[index] ?? 'aqua']),
);

/** The day `days` from today. */
const dayAfter = (days: number): string => {
  const day = new Date(`${TODAY}T12:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

/** A task of `team`, due in `days`: the group is the one the database's date gives it on that Friday. */
export function taskOf(
  number: number,
  title: string,
  team: TaskTeam,
  days: number | null,
  given: Partial<ListedTask> = {},
): ListedTask {
  const state = given.state ?? 'todo';
  const group =
    state === 'done' ? 'done' : days === null || days > 2 ? 'later' : days < 0 ? 'late' : 'week';
  return {
    id: idOf('7a5c0000', number),
    team: team.id,
    teamName: team.name,
    season: team.season.id,
    title,
    state,
    version: 3,
    dueOn: days === null ? null : dayAfter(days),
    overdue: state !== 'done' && days !== null && days < 0,
    dueToday: state !== 'done' && days === 0,
    attachment: false,
    checks: { done: 0, all: 0 },
    assignees: [],
    namesPeople: true,
    mine: false,
    group,
    days,
    shared: null,
    ...given,
  };
}

export const BUS = taskOf(1, 'Bus to Podul Vechi', PODUL, -3, { assignees: [SOFIA] });
export const LETTER = taskOf(2, 'Letter to the parents', LIVADA, -1, {
  assignees: [READER],
  mine: true,
  state: 'doing',
});
export const SIZES = taskOf(3, 'Shirt sizes from Izvorul Rece', IZVORUL, 1, {
  assignees: [DARIA],
});
export const BEDS = taskOf(4, 'Beds in Moara de Jos', MOARA, 2, { assignees: [LUCIA, PAVEL] });
export const PRINT = taskOf(5, 'Print the songbook', LIVADA, 5);
export const PAY = taskOf(6, 'Pay the buses', PODUL, 24, { assignees: [SOFIA, DARIA, PAVEL] });
export const KEYS = taskOf(7, 'Find who keeps the keys', MOARA, null, { assignees: [LUCIA] });
export const TENT = taskOf(8, 'Borrow the big tent', LIVADA, -9, {
  state: 'done',
  assignees: [PAVEL],
});

/** One task given to all seven teams: five have done it, and of the two that have not, one is late. */
export const INSURED: ListedTask[] = TEAMS.map((team, index) =>
  taskOf(20 + index, 'Names for the insurance', team, -3, {
    state: index < 5 ? 'done' : 'todo',
    assignees: index === 6 ? [] : [[SOFIA, DARIA, LUCIA, PAVEL][index % 4] ?? SOFIA],
    shared: { id: idOf('5a4ed000', 1), done: 5, all: 7 },
  }),
);

export const TASKS: ListedTask[] = [BUS, ...INSURED, LETTER, SIZES, BEDS, PRINT, PAY, KEYS, TENT];

export const PEOPLE: ReadonlyMap<string, TaskPerson[]> = new Map(
  TEAMS.map((team, index) => [
    team.id,
    index === 0
      ? [READER, PAVEL]
      : index === 1
        ? [SOFIA]
        : index === 2
          ? [DARIA]
          : index === 3
            ? [LUCIA]
            : [],
  ]),
);

/** The season's page as its loader gives it. */
export function seasonPage(given: Partial<SeasonTasksPage> = {}): SeasonTasksPage {
  const { team } = given;
  return {
    season: {
      id: THIS_YEAR.id,
      slug: THIS_YEAR.slug,
      name: THIS_YEAR.name,
      state: THIS_YEAR.state,
      trainingDay: '2027-07-10',
      startsOn: '2027-08-02',
      today: TODAY,
    },
    teams: TEAMS,
    colours: TEAM_COLOURS,
    team: undefined,
    tasks: team === undefined ? TASKS : TASKS.filter((task) => task.team === team.id),
    people: PEOPLE,
    ...given,
  };
}

/** A task with what its page adds. */
export function detailOf(task: ListedTask, given: Partial<TaskDetail> = {}): TaskDetail {
  return {
    ...task,
    description: 'Twelve boxes, with the names on the lid.',
    attachmentFile: { id: idOf('f11e0000', 1), name: 'route.pdf', contentType: 'application/pdf' },
    items: [
      { id: idOf('17e30000', 1), label: 'Ask the driver', done: true },
      { id: idOf('17e30000', 2), label: 'Send him the address', done: false },
    ],
    checks: { done: 1, all: 2 },
    people: [...(PEOPLE.get(task.team) ?? []), LUCIA, PAVEL],
    seasonName: THIS_YEAR.name,
    seasonState: THIS_YEAR.state,
    doneAt: null,
    teams: task.shared === null ? [] : INSURED,
    alike: task.shared === null ? 1 : INSURED.length,
    ...given,
  };
}
