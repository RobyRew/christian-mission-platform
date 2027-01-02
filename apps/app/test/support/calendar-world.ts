/**
 * The calendar of an invented season as `loadOfficeCalendar` gives it, looked at on Tuesday 6 July 2027: its events, its own
 * days, a cancelled one, one of no season, the programme of two days of the camp, and what stands beside it.
 */
import type { SeasonDate, SeasonDateKey } from '@platform/season/events/dates';
import type { EventRecord, EventRow } from '@platform/season/events/events';
import type { TeamHour } from '@platform/season/events/programme';
import type { ListedTask } from '@platform/season/tasks/tasks';

import type { OfficeCalendar } from '../../src/components/events/load.ts';
import type { SeasonTasksPage } from '../../src/components/tasks/load.ts';

import { LAST_YEAR, NEXT_YEAR, THIS_YEAR } from './shell-world.ts';
import { DARIA, LIVADA, LUCIA, MOARA, PODUL, READER, SOFIA, taskOf, TEAMS } from './tasks-world.ts';

export const CAL_TODAY = '2027-07-06';
export const CAL_SEASONS = [
  { ...THIS_YEAR, state: 'preparation', today: CAL_TODAY },
  { ...NEXT_YEAR, today: CAL_TODAY },
  { ...LAST_YEAR, today: CAL_TODAY },
];
const ZONE = 'Europe/Bucharest';

const idOf = (number: number): string =>
  `5eed0007-0000-4000-8000-${String(number).padStart(12, '0')}`;
/** An hour of the summer in the season's zone. */
const at = (day: string, hour: string): Date => new Date(`${day}T${hour}:00+03:00`);
const nextDay = (day: string): string =>
  new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** An event of the season for all who come, on `day` between two hours, but for what `given` says. */
export function eventOf(
  number: number,
  en: string,
  day: string,
  [from, to]: readonly [string, string],
  given: Partial<EventRow> = {},
): EventRow {
  return {
    id: idOf(number),
    kind: 'meeting',
    visibility: 'season',
    title: { en },
    startsAt: at(day, from),
    endsAt: at(day, to),
    allDay: false,
    timeZone: ZONE,
    cancelled: false,
    seasonName: THIS_YEAR.name,
    regionName: null,
    teamName: null,
    role: null,
    season: THIS_YEAR.id,
    team: null,
    teams: [],
    place: null,
    version: 4,
    replaces: null,
    ...given,
  };
}

const ofTeam = (team: { id: string; name: string }): Partial<EventRow> => ({
  visibility: 'team',
  team: team.id,
  teamName: team.name,
});

export const MEETING = eventOf(1, 'Team meeting', '2027-07-18', ['18:00', '19:30'], {
  title: { en: 'Team meeting', ro: 'Întâlnirea echipei', es: 'Reunión del equipo' },
  place: 'Online',
});
export const CALL = eventOf(2, 'Leaders’ call', '2027-07-14', ['19:00', '20:00'], {
  title: { en: 'Leaders’ call', ro: 'Apelul liderilor', es: 'Llamada de líderes' },
  place: 'Online',
  visibility: 'role',
  role: 'team_leader',
});
export const OFF = eventOf(3, 'Visit to the hall', '2027-07-22', ['20:00', '21:00'], {
  title: { en: 'Visit to the hall', ro: 'Vizită la sală', es: 'Visita a la sala' },
  place: 'Community Hall',
  cancelled: true,
});
export const BOARD = eventOf(4, 'Board', '2027-07-12', ['20:00', '21:30'], {
  title: { en: 'Board', ro: 'Consiliu', es: 'Consejo' },
  place: 'Office',
  visibility: 'public',
  season: null,
  seasonName: null,
});
export const LIVADA_MEETS = eventOf(5, 'Livada Veche meets', '2027-07-08', ['19:00', '20:30'], {
  ...ofTeam(LIVADA),
  title: { en: 'First evening', ro: 'Prima seară', es: 'Primera tarde' },
  place: 'At Radu’s',
});
export const PODUL_MEETS = eventOf(6, 'First evening', '2027-07-21', ['19:00', '20:00'], {
  ...ofTeam(PODUL),
  title: { en: 'First evening', ro: 'Prima seară', es: 'Primera tarde' },
  place: 'Online',
});
export const BOXES = eventOf(7, 'Pack the boxes', '2027-07-24', ['10:00', '14:00'], {
  title: { en: 'Pack the boxes', ro: 'Împachetăm cutiile', es: 'Preparar las cajas' },
  place: 'Office',
});
export const RETREAT = eventOf(8, 'Prayer weekend', '2027-07-30', ['18:00', '18:00'], {
  title: { en: 'Prayer weekend', ro: 'Weekend de rugăciune', es: 'Fin de semana de oración' },
  endsAt: at('2027-07-31', '15:00'),
  place: 'Community Hall',
});

/** A thing of the programme of a day, for the whole season. */
export const hourOf = (
  number: number,
  title: EventRow['title'],
  day: string,
  hours: readonly [string, string],
  given: Partial<EventRow> = {},
): EventRow => eventOf(number, title.en, day, hours, { kind: 'programme', title, ...given });

export const CAMP_DAY = '2027-08-03';
export const PROGRAMME: EventRow[] = [
  hourOf(20, { en: 'Breakfast', ro: 'Micul dejun', es: 'Desayuno' }, CAMP_DAY, ['08:00', '08:45']),
  hourOf(
    21,
    { en: 'Morning prayer', ro: 'Rugăciunea', es: 'Oración' },
    CAMP_DAY,
    ['09:00', '09:30'],
    {
      place: 'The yard',
    },
  ),
  hourOf(22, { en: 'Workshops', ro: 'Ateliere', es: 'Talleres' }, CAMP_DAY, ['10:00', '12:00'], {
    visibility: 'team',
    teams: [LIVADA.id, MOARA.id],
  }),
  hourOf(23, { en: 'Football', ro: 'Fotbal', es: 'Fútbol' }, CAMP_DAY, ['16:00', '18:00'], {
    ...ofTeam(PODUL),
  }),
];

const EARLY = new Date('2027-06-01T08:00:00Z');

/** A day of the season itself. */
export function dateOf(
  date: SeasonDateKey,
  title: SeasonDate['title'],
  first: string,
  last = first,
  given: Partial<SeasonDate> = {},
): SeasonDate {
  return {
    id: `season-${THIS_YEAR.id}-${date}`,
    date,
    kind: 'other',
    title,
    description: null,
    place: null,
    startsAt: at(first, '00:00'),
    endsAt: at(nextDay(last), '00:00'),
    allDay: true,
    timeZone: ZONE,
    cancelled: false,
    seasonName: THIS_YEAR.name,
    regionName: null,
    version: 1,
    updatedAt: EARLY,
    ...given,
  };
}

export const TRAINING = dateOf(
  'training',
  { en: 'Training day', ro: 'Ziua de instruire', es: 'Día de formación' },
  '2027-07-10',
  '2027-07-10',
  {
    kind: 'training',
    allDay: false,
    startsAt: at('2027-07-10', '10:00'),
    endsAt: at('2027-07-10', '10:00'),
    place: 'Community Hall',
  },
);
export const TRAVEL = dateOf(
  'travel',
  { en: 'Travel details by', ro: 'Detaliile călătoriei', es: 'Datos del viaje' },
  '2027-07-16',
);
export const MISSION = dateOf('mission', THIS_YEAR.name, '2027-08-02', '2027-08-13');

export const EVENTS: (EventRow | SeasonDate)[] = [
  LIVADA_MEETS,
  TRAINING,
  BOARD,
  CALL,
  TRAVEL,
  MEETING,
  PODUL_MEETS,
  OFF,
  BOXES,
  RETREAT,
  MISSION,
  ...PROGRAMME,
];

export const CHOICES: OfficeCalendar['choices'] = {
  audiences: ['season', 'team', 'region', 'role', 'public'],
  seasons: [{ id: THIS_YEAR.id, name: THIS_YEAR.name, timeZone: ZONE }],
  regions: [{ id: idOf(900), name: { en: 'Coast', ro: 'Litoral', es: 'Costa' } }],
  teams: TEAMS.map((team) => ({
    id: team.id,
    name: team.name,
    season: team.season.id,
    seasonName: team.season.name,
  })),
};

export function calendarOf(
  events: (EventRow | SeasonDate)[] = EVENTS,
  given: Partial<OfficeCalendar> = {},
): OfficeCalendar {
  return {
    month: events,
    list: events,
    choices: CHOICES,
    programmes: [
      { day: '2027-08-02', count: 5 },
      { day: CAMP_DAY, count: 4 },
    ],
    ...given,
  };
}

/** An event as its sheet reads it. */
export function recordOf(event: EventRow, given: Partial<EventRecord> = {}): EventRecord {
  const local = (moment: Date): string =>
    new Date(moment.getTime() + 3 * 3_600_000).toISOString().slice(0, 16);
  const [startsOn = '', startTime = ''] = local(event.startsAt).split('T');
  const [endsOn = '', endTime = ''] = local(event.endsAt).split('T');
  return {
    ...event,
    region: null,
    description: null,
    startsOn,
    endsOn,
    startTime,
    endTime,
    archived: false,
    ...given,
  };
}

/** The tasks beside the month: two late, two of this week, and some with a day of July. */
export const CAL_TASKS: ListedTask[] = [
  taskOf(1, 'Bus to Podul Vechi', PODUL, -3, { assignees: [SOFIA], dueOn: '2027-07-03' }),
  taskOf(2, 'Letter to the parents', LIVADA, -1, {
    assignees: [READER],
    mine: true,
    dueOn: '2027-07-05',
  }),
  taskOf(3, 'Shirt sizes from Izvorul Rece', LIVADA, 1, {
    assignees: [DARIA],
    dueOn: '2027-07-07',
  }),
  taskOf(4, 'Beds in Moara de Jos', MOARA, 2, { assignees: [LUCIA], dueOn: '2027-07-08' }),
  taskOf(5, 'List to the insurer', LIVADA, 7, { dueOn: '2027-07-13' }),
  taskOf(6, 'All arrivals known', LIVADA, 14, { dueOn: '2027-07-20' }),
  taskOf(7, 'Pay the buses', PODUL, 17, { dueOn: '2027-07-23' }),
  taskOf(8, 'Print the songbook', LIVADA, -5, { state: 'done', dueOn: '2027-07-01' }),
];

export const ARRIVALS = [
  { day: '2027-07-31', hour: '09:00', count: 6 },
  { day: '2027-07-31', hour: '14:30', count: 4 },
  { day: '2027-08-01', hour: '12:00', count: 23 },
  { day: '2027-08-01', hour: null, count: 1 },
];

export const tasksPage = (page: SeasonTasksPage): SeasonTasksPage => ({
  ...page,
  season: { ...page.season, today: CAL_TODAY },
  tasks: CAL_TASKS,
});

/** A thing of the day of a leader's own team, as `readTeamDay` gives it. */
export function teamHour(
  number: number,
  title: TeamHour['title'],
  [startTime, endTime]: readonly [string, string],
  from: TeamHour['from'],
  given: Partial<TeamHour> = {},
): TeamHour {
  return {
    id: idOf(number),
    kind: 'programme',
    title,
    description: null,
    place: null,
    startsAt: at(CAMP_DAY, startTime),
    endsAt: at(CAMP_DAY, endTime),
    allDay: false,
    timeZone: ZONE,
    cancelled: false,
    seasonName: null,
    regionName: null,
    version: 2,
    startTime,
    endTime,
    from,
    instead: null,
    ...given,
  };
}
