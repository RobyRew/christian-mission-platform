/**
 * Everybody over four years for the tests of All people (docs/slices/P1-23.md, section 7), as the loader gives them
 * (src/components/people/directory/load.ts): twelve rows with every place somebody may stand in now, whoever only left an
 * email among them. Every name is invented.
 */
import {
  DEFAULT_EVERYONE_VIEW,
  type EveryoneEntry,
  type EveryoneView,
  type PersonEntry,
} from '@platform/apply/people/everyone';
import type { AskedInvitation } from '@platform/apply/people/invite';
import type { LastTeam } from '@platform/season/teams/last';

import type { EveryoneScreen } from '../../src/components/people/directory/load.ts';
import type { FrameSeason } from '../../src/panel/season.ts';
import { yearColours } from '../../src/shell/course.ts';
import { actorNamed } from './shell-world.ts';

const idOf = (kind: string, number: number): string =>
  `5eed0d2${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const someoneOf = (number: number): string => idOf('a', number);

export const YEARS = [2024, 2025, 2026, 2027] as const;
type Year = (typeof YEARS)[number];

const seasonId = (year: Year): string => idOf('5', year);

/** The colours as the frame gives them out, the oldest season first (src/shell/course.ts). */
const COLOURS = yearColours(
  YEARS.map((year) => ({ id: seasonId(year), days: { starts_on: `${String(year)}-08-02` } })),
);

/** The season of a year: the last one stands, takes applications and is not told its teams yet. */
export function yearSeason(year: Year, more: Partial<FrameSeason> = {}): FrameSeason {
  const y = String(year);
  return {
    id: seasonId(year),
    slug: `summer-${y}`,
    name: { en: `Summer Camps ${y}`, ro: `Tabere de vară ${y}`, es: `Campamentos ${y}` },
    state: year === 2027 ? 'registration_open' : 'archived',
    featured: year === 2027,
    today: '2027-05-07',
    colour: COLOURS.get(seasonId(year)) ?? 'orange',
    days: {
      registration_opens_on: `${y}-02-01`,
      registration_closes_on: `${y}-05-15`,
      training_day: `${y}-07-10`,
      starts_on: `${y}-08-02`,
      ends_on: `${y}-08-13`,
      evaluation_day: null,
    },
    ...more,
  };
}

/** The seasons as the frame reads them of its database: their days beside the rest. */
export const ROWS_OF_SEASONS = [...YEARS].reverse().map((year) => {
  const { days, id, slug, name, state, featured, today } = yearSeason(year);
  return { id, slug, name, state, featured, today, ...days };
});

interface Example {
  given: string;
  family: string;
  place?: string;
  came?: readonly Year[];
  status?: PersonEntry['status'];
  roles?: readonly string[];
  languages: readonly string[];
  groups: PersonEntry['groups'];
  /** The last team and its year; `placed` for one that is still a secret. */
  team?: readonly [name: string, order: number, year: Year] | 'placed';
  suspended?: true;
}

const PEOPLE: readonly (Example | { address: string; since: string; languages: string[] })[] = [
  {
    given: 'Adela',
    family: 'Crâng',
    place: 'Brădet',
    came: [2024, 2025, 2026],
    languages: ['ro'],
    groups: ['before'],
    team: ['Podul Vechi', 5, 2026],
  },
  { address: 'a…@example.com', since: '2027-04-09T09:00:00Z', languages: ['ro'] },
  {
    given: 'Ana',
    family: 'Dragu',
    place: 'Brădet',
    came: [2024, 2025, 2026, 2027],
    status: 'accepted',
    languages: ['ro', 'en'],
    groups: ['coming', 'before'],
    team: ['Livada Veche', 2, 2026],
  },
  {
    given: 'Mircea',
    family: 'Exemplu',
    place: 'Fagul Mic',
    came: [2024, 2025],
    roles: ['director'],
    languages: ['ro', 'en'],
    groups: ['before', 'role'],
    team: ['Trei Fântâni', 7, 2025],
  },
  {
    given: 'Andrei',
    family: 'Lazăr',
    place: 'Fagul Mic',
    came: [2027],
    status: 'accepted',
    languages: ['ro'],
    groups: ['new', 'coming'],
    team: 'placed',
  },
  {
    given: 'Anton',
    family: 'Popov',
    place: 'Satu Lung',
    came: [2025, 2026],
    languages: ['ro', 'ru'],
    groups: ['before'],
    team: ['Lunca Mare', 3, 2026],
  },
  {
    given: 'Berta',
    family: 'Olmo',
    place: 'Valle Claro',
    came: [2025, 2026],
    roles: ['regional_coordinator'],
    languages: ['es', 'en'],
    groups: ['before', 'role'],
    team: ['Podul Vechi', 5, 2026],
  },
  {
    given: 'Beth',
    family: 'Rowan',
    place: 'Kestrel Bay',
    came: [2024],
    status: 'submitted',
    languages: ['en'],
    groups: ['before'],
    team: ['Moara de Jos', 4, 2024],
  },
  {
    given: 'Bianca',
    family: 'Luz',
    place: 'Satu Lung',
    came: [2026, 2027],
    status: 'accepted',
    languages: ['ro', 'en'],
    groups: ['coming', 'before'],
    team: ['Livada Veche', 2, 2026],
  },
  {
    given: 'Blanca',
    family: 'Arce',
    place: 'Valle Claro',
    came: [2024, 2026],
    languages: ['es'],
    groups: ['before'],
    team: ['Livada Veche', 2, 2026],
  },
  {
    given: 'Carla',
    family: 'Roca',
    place: 'Valle Claro',
    came: [2026],
    status: 'declined',
    languages: ['es', 'en'],
    groups: ['before'],
    team: ['Izvorul Rece', 1, 2026],
  },
  {
    given: 'Carmen',
    family: 'Encinal',
    place: 'Puerto Sereno',
    languages: ['es', 'en', 'it'],
    groups: ['interested'],
    suspended: true,
  },
];

export const ENTRIES: readonly EveryoneEntry[] = PEOPLE.map((each, index): EveryoneEntry => {
  const id = someoneOf(index + 1);
  if ('address' in each) {
    const { address, since, languages } = each;
    return { kind: 'address', id, address, since: new Date(since), languages };
  }
  return {
    kind: 'person',
    // The reader is among the people they read.
    id: each.given === 'Mircea' ? actorNamed('director').person : id,
    givenName: each.given,
    familyName: each.family,
    place: each.place ?? null,
    source: 'self',
    account: true,
    suspended: each.suspended === true,
    came: (each.came ?? []).map(seasonId),
    status: each.status ?? null,
    roles: each.roles ?? [],
    languages: each.languages,
    groups: each.groups,
  };
});

/** The row of a name, or of the one address. */
export function entryNamed(name: string): EveryoneEntry {
  const found = ENTRIES.find((entry) =>
    entry.kind === 'person' ? entry.givenName === name : name === 'address',
  );
  if (found === undefined) throw new Error(`Nobody is called ${name}`);
  return found;
}

const TEAMS: ReadonlyMap<string, LastTeam> = new Map(
  PEOPLE.flatMap((each, index) => {
    const entry = ENTRIES[index];
    if ('address' in each || each.team === undefined || entry === undefined) return [];
    const { team } = each;
    const last: LastTeam = {
      person: entry.id,
      in:
        team === 'placed'
          ? undefined
          : { name: team[0], order: team[1], season: seasonId(team[2]) },
    };
    return [[entry.id, last] as const];
  }),
);

/** What the list is drawn from, for a Director. */
export function everyoneScreen(
  more: Partial<EveryoneScreen> = {},
  view: Partial<EveryoneView> = {},
): EveryoneScreen {
  const now = yearSeason(2027);
  return {
    asked: { view: { ...DEFAULT_EVERYONE_VIEW, ...view }, find: undefined },
    search: '',
    page: {
      rows: [...ENTRIES],
      counts: { everyone: 203, interested: 64, new: 21, coming: 43, before: 118, role: 12 },
      total: 203,
      pages: 5,
    },
    teams: TEAMS,
    roles: new Map(),
    now,
    seasons: [now, yearSeason(2026), yearSeason(2025), yearSeason(2024)],
    invites: now,
    rights: { invite: true, write: true, export: true, teams: true, roles: true },
    actor: actorNamed('director').person,
    ...more,
  };
}

/** What the question of an invitation reads of rows by name: why each is left out, or null; and whose parent it is to. */
export function askedFor(
  left: Readonly<Record<string, AskedInvitation['left']>>,
  parents: readonly string[] = [],
): AskedInvitation[] {
  return Object.entries(left).map(([name, why]) => {
    const entry = entryNamed(name);
    return {
      kind: entry.kind,
      id: entry.id,
      name: entry.kind === 'person' ? `${entry.givenName} ${entry.familyName}` : entry.address,
      givenName: entry.kind === 'person' ? entry.givenName : '',
      parent: parents.includes(name),
      left: why,
    };
  });
}
