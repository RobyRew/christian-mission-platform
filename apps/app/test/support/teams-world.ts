/**
 * The teams of a season for the tests of their pages (docs/slices/P1-23.md, sections 4 and 8): six of them with their
 * people and five who have no team yet, as the loader gives them (src/components/teams/load.ts). Every name is invented.
 */
import { PLACES } from '@platform/core/access/harness';
import type { Board, BoardTeam, Candidate } from '@platform/season/teams/board';
import { statsOf } from '@platform/season/teams/board';
import { FUNCTIONS, type TeamFunction } from '@platform/season/teams/input';
import type { MovedPerson, TeamMove } from '@platform/season/teams/move';
import type { TeamOpening } from '@platform/season/teams/opening';
import type { OpeningDays } from '@platform/season/teams/when';

import type { After } from '../../src/components/teams/after.ts';
import type { TeamsPage } from '../../src/components/teams/load.ts';

const idOf = (kind: string, number: number): string =>
  `5eed0b4${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const personAt = (number: number): string => idOf('a', number);
export const applicationAt = (number: number): string => idOf('b', number);
export const memberAt = (number: number): string => idOf('c', number);
export const teamId = (number: number): string => idOf('d', number);
export const placeAt = (number: number): string => idOf('e', number);
export const ACT = idOf('f', 1);

export const NOW = new Date('2027-05-07T09:00:00Z');

type Line = [name: string, languages: string, age?: number, over?: Partial<Candidate>];

/** The people of each team, its leader and its assistant first. */
const TEAMS: readonly [name: string, places: number | null, led: boolean, people: Line[]][] = [
  [
    'Trei Izvoare',
    8,
    true,
    [
      ['Iris Padurean', 'ro,en', 41],
      ['Miriam Sandu', 'fr,ro', 27],
      ['Andrei Lazar', 'ro', 33],
      ['Olga Stanciu', 'ro,en', 29],
      ['Paul Verdes', 'en', 36],
      ['Clara Nistor', 'ro', 18],
      ['Sara Meadowes', 'en', 31],
    ],
  ],
  [
    'Livada Mare',
    8,
    true,
    [
      ['Radu Campeanu', 'ro,en', 22],
      ['Lina Harrowe', 'en', 24],
      ['Emil Rothe', 'ro', 27],
      ['Ana Dragulin', 'ro', 35],
      ['Bianca Luzan', 'ro', 21],
      ['Denis Enescu', 'ro,en', 26],
      ['Greta Holmes', 'en', 30],
      ['Ion Vladu', 'ro', 17, { minor: true }],
    ],
  ],
  [
    'Podul Nou',
    8,
    true,
    [
      ['Sofia Riscales', 'es', 38],
      ['Vera Arroyo', 'es,en', 42],
      ['Pavel Dinulescu', 'es', 24],
      ['Ruth Marshe', 'en', 51],
      ['Horia Albescu', 'es', 28],
      ['Lucia Prados', 'es', 23],
    ],
  ],
  [
    'Lunca Mica',
    8,
    true,
    [
      ['Tomas Veredas', 'es,ro', 29],
      ['Delia Popescu', 'ro', 24],
      ['Ema Voiculescu', 'ro', 22],
      ['Filip Rusescu', 'es', 31],
      ['Zoe Hartley', 'es', 26],
    ],
  ],
  [
    'Moara Noua',
    7,
    false,
    [
      ['Lucian Ferrero', 'ro', 45],
      ['Petru Molidan', 'ro', 17, { minor: true }],
      ['Silvia Neagoe', 'ro', 39],
      ['Maia Codreanu', 'ro', 20],
      ['Simon Becker', 'ro', 25],
      ['Oana Lupescu', 'ro', 28],
    ],
  ],
  [
    'Izvorul Bun',
    null,
    true,
    [
      ['Daria Zadar', 'ro,ru', 26],
      ['Matei Florescu', 'ro', 34],
      ['Rares Popa', 'ru', 22],
      ['Inga Solomon', 'ru', 40],
      ['Luca Brenner', 'ro', 21],
      ['Teodor Naumescu', 'ro', 30],
    ],
  ],
];

const WAITING: readonly Line[] = [
  ['Carmen Encina', 'es,en', 42, { serveWith: 'Vera Arroyo', preferredLocation: 'Dealul Verde' }],
  ['Ilinca Bradu', 'ro,fr', 27, { serveWith: 'Miriam' }],
  ['Mihai Dobrin', 'ro', 17, { minor: true }],
  ['Victor Carpin', 'ru,ro', 34, { returning: true, level: 2 }],
  ['Noah Lindquist', 'en', 31],
];

let made = 0;
function candidateOf([name, languages, age, over]: Line, member: Candidate['member']): Candidate {
  made += 1;
  const [givenName = '', familyName = ''] = name.split(' ');
  return {
    person: personAt(made),
    application: applicationAt(made),
    givenName,
    familyName,
    age: age ?? null,
    minor: false,
    consentMissing: false,
    languages: languages.split(','),
    otherLanguage: null,
    region: null,
    level: null,
    serveWith: null,
    preferredLocation: null,
    returning: false,
    member: member === null ? null : { ...member, id: memberAt(made) },
    ...over,
  };
}

const LEADS: readonly TeamFunction[] = ['leader', 'assistant_leader'];

function teamOf(index: number): BoardTeam {
  const [name, places, led, people] = TEAMS[index] ?? ['', null, false, []];
  const id = teamId(index + 1);
  const members = people.map((line, at) =>
    candidateOf(line, {
      id: '',
      team: id,
      function: LEADS[led ? at : at + 1] ?? 'helper',
      told: false,
    }),
  );
  return {
    id,
    name,
    location: placeAt(index + 1),
    locationName: name,
    locationPlace: null,
    expectedChildren: null,
    ageGroups: [],
    albumUrl: null,
    places,
    order: index,
    version: 2,
    counts: Object.fromEntries(
      FUNCTIONS.map((each) => [
        each,
        members.filter((person) => person.member?.function === each).length,
      ]),
    ) as Record<TeamFunction, number>,
    members,
    stats: statsOf(members),
  };
}

export const SEASON_TEAMS_OF: Board['season'] = {
  id: PLACES.seasonA,
  slug: 'example-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027', es: 'Campamentos ejemplo 2027' },
  state: 'preparation',
  startsOn: '2027-08-02',
};

/** The season's teams and whoever waits; `over` changes what the case is about. */
export function boardOf(over: Partial<Board> = {}): Board {
  made = 0;
  return {
    season: SEASON_TEAMS_OF,
    teams: TEAMS.map((_team, index) => teamOf(index)),
    unassigned: WAITING.map((line) => candidateOf(line, null)),
    untold: 38,
    regions: [],
    ...over,
  };
}

/** The person called `givenName`, of `board`. */
export function someone(board: Board, givenName: string): Candidate {
  const found = [...board.teams.flatMap((team) => team.members), ...board.unassigned].find(
    (person) => person.givenName === givenName,
  );
  if (found === undefined) throw new Error(`Nobody is called ${givenName}`);
  return found;
}

/** The opening while nothing of it is planned. */
export function openingOf(over: Partial<TeamOpening> = {}): TeamOpening {
  return {
    participants: 'secret',
    leaders: 'with_all',
    way: null,
    opensAt: null,
    countdown: false,
    leadersAt: null,
    endedAt: null,
    evening: false,
    version: 4,
    now: NOW,
    undoUntil: null,
    closable: false,
    waiting: 5,
    people: 38,
    opened: 0,
    told: 0,
    teams: 6,
    teamsOut: 0,
    leaderless: [teamId(5)],
    unreachable: [],
    ...over,
  };
}

/** The season's clock on 7 May: the training day is two months ahead, and the season starts on 2 August. */
export function daysOf(over: Partial<OpeningDays> = {}): OpeningDays {
  return {
    timeZone: 'Europe/Bucharest',
    today: '2027-05-07',
    trainingDay: '2027-07-10',
    trainingHour: '10:00',
    startsOn: '2027-08-02',
    ...over,
  };
}

/** The teams once they are open: the first `opened` people of `board` have pressed, and `reached` of the others. */
export function afterOf(board: Board, opened: number, reached = 0): After {
  const members = board.teams.flatMap((team) =>
    team.members.map((person) => ({ person, team: team.id })),
  );
  const rest = members.slice(opened);
  return {
    unopened: rest.map(({ person, team }, index) => ({
      person,
      team,
      call: index % 5 === 4 ? undefined : `tel:+4070000${String(1000 + index)}`,
    })),
    opened: new Map(
      board.teams.map((team) => [
        team.id,
        members.slice(0, opened).filter((each) => each.team === team.id).length,
      ]),
    ),
    remind: rest.slice(0, reached).map(({ person }) => person.application),
  };
}

/** The page of the teams as `loadTeamsPage` gives it to whoever manages them. */
export function teamsPageOf(over: Partial<TeamsPage> = {}): TeamsPage {
  return {
    board: boardOf(),
    opening: openingOf(),
    days: daysOf(),
    locations: [
      ...TEAMS.map(([name], index) => ({
        id: placeAt(index + 1),
        name,
        place: null,
        note: null,
        archived: false,
        version: 1,
        teams: 1,
      })),
      ...['Dealul Verde', 'Valea Lunga'].map((name, index) => ({
        id: placeAt(index + 21),
        name,
        place: null,
        note: null,
        archived: false,
        version: 1,
        teams: 0,
      })),
    ],
    manage: true,
    ...over,
  };
}

/** What became of one person of a move. */
export function movedOf(person: Candidate, over: Partial<MovedPerson> = {}): MovedPerson {
  return {
    person: person.person,
    application: person.application,
    givenName: person.givenName,
    familyName: person.familyName,
    outcome: 'moved',
    told: false,
    knew: false,
    cash: false,
    from: null,
    function: 'helper',
    ...over,
  };
}

/** A move into the first team, a moment ago. */
export function moveOf(people: MovedPerson[], over: Partial<TeamMove> = {}): TeamMove {
  return {
    act: ACT,
    season: PLACES.seasonA,
    team: teamId(1),
    until: new Date(NOW.getTime() + 28_000),
    left: 28,
    undone: false,
    people,
    ...over,
  };
}
