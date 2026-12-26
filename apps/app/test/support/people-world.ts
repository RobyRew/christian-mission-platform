/**
 * The people of a season for the tests of the list (docs/slices/P1-23.md, sections 4 and 8): eleven of them, as the
 * loader gives them (src/components/applications/people.ts), with what each permission adds. Every name is invented.
 */
import type { PersonLine } from '@platform/apply/staff/groups';
import type { Row } from '@platform/apply/staff/list';
import { type View, viewOf } from '@platform/apply/staff/view';
import { PLACES } from '@platform/core/access/harness';
import type { Placed } from '@platform/season/teams/placed';

import type { Owed, PeoplePage } from '../../src/components/applications/people.ts';

const idOf = (kind: string, number: number): string =>
  `5eed0b2${kind}-0000-4000-8000-${String(number).padStart(12, '0')}`;
export const applicationOf = (number: number): string => idOf('a', number);
export const personIdOf = (number: number): string => idOf('b', number);

const TEAMS = {
  hill: { team: idOf('c', 1), name: 'Example Hill', order: 0 },
  bridge: { team: idOf('c', 2), name: 'Example Bridge', order: 1 },
  river: { team: idOf('c', 3), name: 'Example River', order: 2 },
  meadow: { team: idOf('c', 4), name: 'Example Meadow', order: 3 },
} as const;

interface Example {
  given: string;
  family: string;
  age: number;
  languages: string[];
  status?: Row['status'];
  wish?: string;
  came?: PersonLine['came'];
  team?: keyof typeof TEAMS;
  role?: NonNullable<Placed['in']>['function'];
  missing?: PersonLine['missing'];
  agreed?: boolean;
  church?: string;
}

const NEVER = { times: 0, last: null };

export const EXAMPLES: readonly Example[] = [
  {
    given: 'Carmen',
    family: 'Exemplu',
    age: 42,
    languages: ['es', 'en'],
    wish: 'Vera',
    church: 'Example Church of the Hill',
  },
  {
    given: 'Ilinca',
    family: 'Bradu',
    age: 27,
    languages: ['ro', 'fr'],
    wish: 'Miriam',
    came: { times: 1, last: 2026 },
  },
  { given: 'Mihai', family: 'Dobrin', age: 17, languages: ['ro'], agreed: true },
  {
    given: 'Victor',
    family: 'Carpin',
    age: 34,
    languages: ['ro', 'ru'],
    came: { times: 1, last: 2025 },
    missing: ['contribution'],
    church: 'Example Church',
  },
  {
    given: 'Lina',
    family: 'Harrowe',
    age: 24,
    languages: ['en', 'fr'],
    wish: 'Sara',
    came: { times: 2, last: 2026 },
    team: 'hill',
  },
  {
    given: 'Radu',
    family: 'Campeanu',
    age: 22,
    languages: ['ro', 'en'],
    team: 'hill',
    role: 'leader',
  },
  { given: 'Sara', family: 'Meadowes', age: 31, languages: ['en'], wish: 'Lina', team: 'bridge' },
  {
    given: 'Tomas',
    family: 'Veredas',
    age: 29,
    languages: ['es', 'ro'],
    team: 'river',
    role: 'leader',
    came: { times: 4, last: 2026 },
    missing: ['travel', 'rules'],
  },
  {
    given: 'Daria',
    family: 'Zadar',
    age: 26,
    languages: ['ro', 'ru'],
    team: 'meadow',
    role: 'assistant_leader',
    missing: ['contribution', 'travel'],
  },
  {
    given: 'Nadia',
    family: 'Popin',
    age: 19,
    languages: ['ro'],
    status: 'submitted',
    church: 'Example Church',
  },
  { given: 'Tudor', family: 'Molidan', age: 24, languages: ['ro', 'en'], status: 'waitlisted' },
];

function rowOf(one: Example, index: number): Row {
  return {
    id: applicationOf(index + 1),
    version: 3,
    status: one.status ?? 'accepted',
    season: PLACES.seasonA,
    region: null,
    submittedAt: new Date(Date.UTC(2027, 1, 24 - index, 9)),
    updatedAt: new Date(Date.UTC(2027, 2, 24 - index, 9)),
    givenName: one.given,
    familyName: one.family,
    country: 'RO',
    city: null,
    church: one.church ?? null,
    age: one.age,
    minor: one.age < 18,
    belowAge: false,
    consentMissing: false,
    returning: (one.came ?? NEVER).times > 0,
    dependents: 0,
    own: false,
  };
}

/** The list as whoever reads everything gets it; `over` changes what the case is about. */
export function peoplePage(over: Partial<PeoplePage> = {}, view: Partial<View> = {}): PeoplePage {
  const rows = EXAMPLES.map(rowOf);
  return {
    view: { ...viewOf(new URLSearchParams({ season: PLACES.seasonA })), ...view },
    rows,
    total: rows.length,
    counts: null,
    choices: {
      seasons: [
        {
          id: PLACES.seasonA,
          slug: 'example-2027',
          name: {
            en: 'Example Camps 2027',
            ro: 'Tabere exemplu 2027',
            es: 'Campamentos ejemplo 2027',
          },
          state: 'registration_open',
        },
      ],
      regions: [],
      countries: ['RO', 'ES'],
      churches: [{ key: '0123456789abcdef', name: 'Example Church', count: 2 }],
    },
    search: null,
    groups: { everyone: 58, decide: 6, teamless: 5, missing: 11, ready: 32, waiting: 4 },
    remind: [4, 8, 9].map(applicationOf),
    views: [],
    lines: new Map(
      EXAMPLES.map((one, index) => [
        applicationOf(index + 1),
        {
          person: personIdOf(index + 1),
          languages: one.languages,
          wish: one.wish ?? null,
          came: one.came ?? NEVER,
          missing: one.missing ?? [],
          agreed: one.agreed === true,
        },
      ]),
    ),
    teams: new Map(
      EXAMPLES.flatMap((one, index) =>
        one.team === undefined
          ? []
          : [
              [
                personIdOf(index + 1),
                {
                  person: personIdOf(index + 1),
                  in: { ...TEAMS[one.team], function: one.role ?? 'helper' },
                },
              ],
            ],
      ),
    ),
    contributions: new Map(
      EXAMPLES.flatMap((one, index): [string, Owed][] =>
        (one.status ?? 'accepted') !== 'accepted'
          ? []
          : [
              [
                applicationOf(index + 1),
                {
                  state: one.missing?.includes('contribution') === true ? 'pending' : 'paid',
                  expected: { amountMinor: 50_000, currency: 'RON' },
                },
              ],
            ],
      ),
    ),
    ...over,
  };
}
