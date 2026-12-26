/** The invented figures of a season and of the one before it, for the render tests of Figures. */
import type {
  ApplicationFigures,
  SeasonFigures,
  SeasonPace,
} from '@platform/db/reports/statistics';

import { LAST_YEAR, THIS_YEAR } from './shell-world.ts';

/** The season the frame of support/shell-world.ts draws, and the one before it. */
export const THIS = THIS_YEAR.id;
export const LAST = LAST_YEAR.id;

export const FIGURES: ApplicationFigures = {
  total: 60,
  status: { submitted: 9, in_review: 14, accepted: 31, waitlisted: 3, declined: 1, withdrawn: 2 },
  regions: [
    { key: 'moldova', count: 22 },
    { key: 'spain', count: 14 },
    { key: 'america', count: 9 },
    { key: 'italy', count: 8 },
    { key: '', count: 4 },
    { key: 'germany', count: 2 },
    { key: 'portugal', count: 1 },
  ],
  countries: [
    { key: 'RO', count: 21 },
    { key: 'ES', count: 14 },
    { key: 'US', count: 9 },
    { key: 'IT', count: 8 },
    { key: 'ZZ', count: 5 },
    { key: 'DE', count: 2 },
    { key: 'PT', count: 1 },
  ],
  ages: {
    under_16: 0,
    '16_17': 6,
    '18_24': 21,
    '25_34': 15,
    '35_49': 11,
    '50_plus': 7,
    unknown: 0,
  },
  weeks: [
    { key: '2027-01-25', count: 9 },
    { key: '2027-02-01', count: 51 },
  ],
};

export const PACE: SeasonPace = {
  opens: '2027-02-01',
  weeks: [9, 6, 4, 3, 2, 3, 4, 3, 2, 3, 4, 5, 9, 3],
  before: {
    id: LAST,
    name: { en: 'Example Camps 2026', ro: 'Tabere exemplu 2026', es: 'Campamentos ejemplo 2026' },
    weeks: [5, 4, 3, 3, 2, 2, 3, 2, 3, 3, 4, 4, 8, 3, 7, 5],
    sameDay: 49,
  },
};

const curveOf = (weeks: readonly number[]): number[] =>
  weeks.map((_, week) => weeks.slice(0, week + 1).reduce((sum, count) => sum + count, 0));

export const SEASONS: SeasonFigures[] = [
  {
    id: THIS,
    name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027', es: 'Campamentos ejemplo 2027' },
    state: 'registration_open',
    startsOn: '2027-08-02',
    total: 60,
    status: FIGURES.status,
    curve: curveOf(PACE.weeks),
  },
  {
    id: LAST,
    name: { en: 'Example Camps 2026', ro: 'Tabere exemplu 2026', es: 'Campamentos ejemplo 2026' },
    state: 'archived',
    startsOn: '2026-08-03',
    total: 61,
    status: {
      submitted: 0,
      in_review: 0,
      accepted: 52,
      waitlisted: 2,
      declined: 3,
      withdrawn: 4,
    },
    curve: curveOf(PACE.before?.weeks ?? []),
  },
];

export const NAMES: ReadonlyMap<string, Record<string, string>> = new Map([
  ['moldova', { en: 'Moldova', ro: 'Moldova', es: 'Moldavia' }],
  ['spain', { en: 'Spain', ro: 'Spania', es: 'España' }],
  ['america', { en: 'America', ro: 'America', es: 'América' }],
  ['italy', { en: 'Italy', ro: 'Italia', es: 'Italia' }],
  ['germany', { en: 'Germany', ro: 'Germania', es: 'Alemania' }],
  ['portugal', { en: 'Portugal', ro: 'Portugalia', es: 'Portugal' }],
]);
