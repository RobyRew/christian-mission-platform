/**
 * What the pages of a team are drawn from in the tests (docs/slices/P1-24.md, section 3): a season's door in each of its
 * states, and a team that is open. Every name is invented.
 */
import type { OwnDoor, TeamPage } from '../src/components/reveal/load.ts';
import type { OwnTeam, RosterEntry } from '@platform/season/teams/portal';

export const SEASON_ID = '5ca1e000-0000-4000-8000-00000000000a';
export const TEAM_ID = '7ea10000-0000-4000-8000-00000000000a';
export const NOW = new Date('2027-07-09T17:00:00Z');

export function door(over: Partial<OwnDoor> = {}): OwnDoor {
  return {
    id: SEASON_ID,
    slug: 'example-summer',
    name: { en: 'Example Summer 2027' },
    timeZone: 'Europe/Bucharest',
    startsOn: '2027-08-02',
    endsOn: '2027-08-13',
    over: false,
    colour: 'orange',
    state: 'closed',
    opensAt: null,
    now: NOW,
    ...over,
  };
}

let count = 0;
function goes(name: string, part: RosterEntry['function'] = 'helper', own = false): RosterEntry {
  const [givenName = '', familyName = ''] = name.split(' ');
  const reached = part === 'leader' || part === 'assistant_leader';
  count += 1;
  return {
    person: `be000000-0000-4000-8000-${String(count).padStart(12, '0')}`,
    givenName,
    familyName,
    function: part,
    email: reached ? `${givenName.toLowerCase()}@example.org` : null,
    phone: reached ? '+40700000000' : null,
    own,
  };
}

export const ROSTER: RosterEntry[] = [
  goes('Iris Pădure', 'leader'),
  goes('Miriam Sand', 'assistant_leader'),
  goes('Sara Meadowe', 'teacher', true),
  goes('Andrei Lark'),
  goes('Olga Stone'),
  goes('Paul Vale'),
  goes('Clara North'),
  goes('Ilinca Brad'),
];

export function team(over: Partial<OwnTeam> = {}): OwnTeam {
  return {
    team: TEAM_ID,
    season: {
      id: SEASON_ID,
      slug: 'example-summer',
      name: { en: 'Example Summer 2027' },
      state: 'preparation',
    },
    name: 'Trei Fântâni',
    order: 0,
    location: { name: 'Trei Fântâni', place: 'Example County' },
    albumUrl: null,
    expectedChildren: 60,
    ageGroups: [
      { from: 6, to: 8 },
      { from: 9, to: 12 },
    ],
    function: 'teacher',
    leaderWaits: false,
    secret: false,
    numbers: null,
    roster: ROSTER,
    ...over,
  };
}

export function teamPage(own: OwnDoor | undefined, over: Partial<TeamPage> = {}): TeamPage {
  return {
    doors: own === undefined ? [] : [own],
    door: own,
    teams: own?.state === 'open' ? [team()] : [],
    actor: undefined,
    travel: new Map(),
    meeting: undefined,
    ...over,
  };
}

export const MEETING: NonNullable<TeamPage['meeting']> = {
  id: 'ee000000-0000-4000-8000-000000000001',
  place: 'online',
  startsAt: new Date('2027-07-13T16:00:00Z'),
  timeZone: 'Europe/Bucharest',
  allDay: false,
  first: true,
};
