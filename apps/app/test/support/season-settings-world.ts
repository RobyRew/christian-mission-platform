/**
 * The season whose settings the tests of `/season` draw (docs/slices/P1-23.md, section 5): Summer Camps 2027 on 14 June,
 * registration over and the training ahead, with the price of four regions. `settingsLocals` is a request to it, whose
 * database answers the frame's reads and the count of who is coming. Every name and figure is invented.
 */
import { PLACES } from '@platform/core/access/harness';
import type { SeasonState } from '@platform/core/season/states';
import type { Region, Season, SeasonCost } from '@platform/season/store';

import type { AppServices } from '../../src/middleware.ts';

import {
  LAST_YEAR,
  NEXT_YEAR,
  shellLocals,
  type Someone,
  THIS_YEAR,
  type World,
} from './shell-world.ts';

export const SEASON_ID = PLACES.seasonA;
export const TODAY = '2027-06-14';
export const NOW = new Date(`${TODAY}T09:00:00Z`);

/** The seasons of the frame: this one, the draft of the next and the archived one before it. */
export const FRAME_SEASON = {
  ...THIS_YEAR,
  slug: 'summer-camps-2027',
  name: { en: 'Summer Camps 2027', ro: 'Tabere de vară 2027', es: 'Campamentos de verano 2027' },
  state: 'preparation',
  today: TODAY,
  registration_opens_on: '2027-03-01',
  registration_closes_on: '2027-05-31',
};
export const FRAME_SEASONS = [FRAME_SEASON, { ...NEXT_YEAR, today: TODAY }, LAST_YEAR];

export function settingsSeason(over: Partial<Season> = {}): Season {
  return {
    id: SEASON_ID,
    slug: FRAME_SEASON.slug,
    name: FRAME_SEASON.name,
    place: { en: 'Example District', ro: 'Raionul Exemplu', es: 'Distrito Ejemplo' },
    kind: 'mission',
    timeZone: 'Europe/Bucharest',
    featured: true,
    state: 'preparation',
    autoAdvance: true,
    version: 7,
    registrationOpensOn: '2027-03-01',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-07-10',
    startsOn: '2027-08-02',
    endsOn: '2027-08-13',
    evaluationDay: '2027-08-28',
    answersOn: '2027-06-24',
    contributionDueOn: '2027-07-01',
    travelDueOn: null,
    statedAge: 40,
    startHour: null,
    trainingVenue: 'Example Community Hall',
    trainingAddress: null,
    trainingHour: '10:00',
    startsAt: null,
    hero: null,
    createdAt: new Date('2026-11-01T10:00:00Z'),
    updatedAt: new Date('2027-05-02T10:00:00Z'),
    ...over,
  };
}

const region = (number: number, key: string, en: string, ro: string, es: string): Region => ({
  id: `5eed0c60-0000-4000-8000-${String(number).padStart(12, '0')}`,
  key,
  name: { en, ro, es },
  position: number,
  countries: [],
});
export const REGIONS: Region[] = [
  region(1, 'romania', 'Romania', 'România', 'Rumanía'),
  region(2, 'moldova', 'Moldova', 'Moldova', 'Moldavia'),
  region(3, 'spain', 'Spain', 'Spania', 'España'),
  region(4, 'elsewhere', 'Everywhere else', 'Restul lumii', 'El resto del mundo'),
];

const cost = (key: string, amountMinor: number, currency: string): SeasonCost => ({
  region: key,
  regionName: REGIONS.find((each) => each.key === key)?.name ?? { en: key },
  amountMinor,
  currency,
  note: null,
  updatedAt: new Date('2027-01-10T10:00:00Z'),
});
export const COSTS: SeasonCost[] = [
  cost('romania', 50_000, 'RON'),
  cost('moldova', 190_050, 'MDL'),
  cost('spain', 10_000, 'EUR'),
];

/** Who is coming, by region: 43 in all. */
export const COMING: readonly { region: string | null; count: number }[] = [
  { region: 'romania', count: 19 },
  { region: 'moldova', count: 8 },
  { region: 'spain', count: 11 },
  { region: 'elsewhere', count: 5 },
];

export interface SettingsWorld extends World {
  coming?: readonly { region: string | null; count: number }[];
  /** The state the season's dates give it now; its own when it is left out. */
  due?: SeasonState;
}

interface Asked {
  query: (
    statement: string | { text: string },
  ) => Promise<{ rows: readonly object[]; rowCount: number }>;
}

/** The locals of a request `who` makes while the seasons are these. */
export function settingsLocals(
  who: Someone,
  { coming = COMING, seasons = FRAME_SEASONS, due, ...world }: SettingsWorld = {},
): App.Locals {
  const locals = shellLocals(who, { seasons, ...world });
  const services = locals.services;
  return {
    ...locals,
    services: () => {
      const { pool, ...others } = services();
      const plain = pool as unknown as Asked;
      const query: Asked['query'] = async (statement) => {
        const answer = await plain.query(statement);
        const text = typeof statement === 'string' ? statement : statement.text;
        if (text.includes('from application a left join region r')) {
          return { rows: coming, rowCount: coming.length };
        }
        if (due !== undefined && text.includes('season_due_state(')) {
          return { rows: [{ id: SEASON_ID, due }], rowCount: 1 };
        }
        return answer;
      };
      const connect = (): Promise<Asked & { release: () => void }> =>
        Promise.resolve({ query, release: () => undefined });
      return { ...others, pool: { query, connect } } as unknown as AppServices;
    },
  };
}
