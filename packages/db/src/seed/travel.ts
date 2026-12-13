/**
 * The invented travel, contributions and travelling children of the seed (docs/slices/P2-04.md), so that the
 * travel and the contributions of the featured season, its T-shirt order and the portal's travel page each
 * show something. Seven of the twelve accepted people of P2-03 gave their travel details (one by car with two
 * free seats, three by plane, one by train with two children, one by coach, one leaving early); the others,
 * and Sofía of data.ts, have not. Six contributions were set by Sam, the season's Coordinator: three paid, a
 * scholarship, one waived, one with an amount promised in a region whose contribution is voluntary. Carmen
 * travels with two children, who count in the T-shirt order.
 *
 * The ids of the season, the applications and Sam are the ones data.ts and teams.ts give them; this module
 * repeats them as text so that it imports nothing of either. Every place is invented.
 */
import type { contribution, dependent, travelDetails } from '../schema.ts';

export type SeedTravelDetails = typeof travelDetails.$inferInsert;
export type SeedContribution = typeof contribution.$inferInsert;
export type SeedDependent = typeof dependent.$inferInsert & { id: string };

/** What the travel of the seed adds, in the order `seed.ts` writes it. */
export interface SeedTravel {
  /** Children who travel with an accepted person (APL-09), written after the applications. */
  dependents: readonly SeedDependent[];
  travelDetails: readonly SeedTravelDetails[];
  contributions: readonly SeedContribution[];
}

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';

/** The person and the application of the accepted person numbered `number` in teams.ts. */
function person(number: number): string {
  return `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
}
function application(number: number): string {
  return `5eed0203-0009-4000-8000-${String(number).padStart(12, '0')}`;
}

/** An id of this module: `5eed0204` (the slice), the kind of row, and its number. */
function id(kind: string, number: number): string {
  return `5eed0204-${kind}-4000-8000-${String(number).padStart(12, '0')}`;
}

const NADIA = 1;
const IRIS = 2;
const TOMAS = 3;
const VERA = 4;
const RADU = 6;
const SARA = 7;
const CARMEN = 11;
const LINA = 12;

const GIVEN_AT = new Date('2026-12-06T18:00:00.000Z');
const SET_AT = new Date('2026-12-08T10:00:00.000Z');

/** The rows of one person's travel; the database writes the season and the person again from the application. */
function travel(
  number: number,
  values: Omit<SeedTravelDetails, 'applicationId' | 'seasonId' | 'personId'>,
): SeedTravelDetails {
  return {
    applicationId: application(number),
    seasonId: SUMMER_CAMPS,
    personId: person(number),
    createdAt: GIVEN_AT,
    updatedAt: GIVEN_AT,
    ...values,
  };
}

export const SEED_TRAVEL_DETAILS: readonly SeedTravelDetails[] = [
  travel(NADIA, {
    arrivalOn: '2027-08-01',
    arrivalTime: '17:00',
    arrivalPlace: 'Example Village North',
    departureOn: '2027-08-13',
    departurePlace: 'Example Village North',
    transport: 'car',
    meeting: 'own_way',
  }),
  travel(TOMAS, {
    arrivalOn: '2027-07-31',
    arrivalTime: '14:30',
    arrivalPlace: 'Example International Airport',
    departureOn: '2027-08-14',
    departureTime: '09:15',
    departurePlace: 'Example International Airport',
    transport: 'plane',
    meeting: 'pickup',
    details: 'Flight EX 123 from Example Port.',
  }),
  travel(VERA, {
    arrivalOn: '2027-07-31',
    arrivalTime: '14:30',
    arrivalPlace: 'Example International Airport',
    departureOn: '2027-08-12',
    departureTime: '11:40',
    departurePlace: 'Example International Airport',
    transport: 'plane',
    meeting: 'with_someone',
    details: 'Same flight as Tomas Example.',
    special: 'I leave a day early for an exam on 13 August.',
  }),
  travel(RADU, {
    arrivalOn: '2027-08-01',
    arrivalTime: '12:00',
    arrivalPlace: 'Example City',
    departureOn: '2027-08-13',
    transport: 'car',
    meeting: 'own_way',
    details: 'Driving from Example City, two seats free.',
  }),
  travel(SARA, {
    arrivalOn: '2027-07-30',
    arrivalTime: '22:10',
    arrivalPlace: 'Example International Airport',
    departureOn: '2027-08-15',
    departureTime: '06:50',
    departurePlace: 'Example International Airport',
    transport: 'plane',
    meeting: 'pickup',
    details: 'Flight EX 456 through Example Hub.',
    special: 'Late arrival: I can stay the night near the airport.',
  }),
  travel(CARMEN, {
    arrivalOn: '2027-08-01',
    arrivalTime: '08:05',
    arrivalPlace: 'Example Central Station',
    departureOn: '2027-08-13',
    departureTime: '18:00',
    departurePlace: 'Example Central Station',
    transport: 'train',
    meeting: 'pickup',
    special: 'I travel with my two children, aged 4 and 7.',
  }),
  travel(LINA, {
    arrivalOn: '2027-08-01',
    arrivalPlace: 'Example Coach Station',
    departureOn: '2027-08-14',
    departurePlace: 'Example Coach Station',
    transport: 'bus',
    meeting: 'own_way',
  }),
];

/** A contribution Sam set; without an amount the season's cost for the region is expected. */
function set(
  number: number,
  state: NonNullable<SeedContribution['state']>,
  amount?: { amountMinor: number; currency: string },
): SeedContribution {
  return {
    applicationId: application(number),
    seasonId: SUMMER_CAMPS,
    state,
    ...(amount ?? {}),
    setBy: SAM,
    setAt: SET_AT,
    createdAt: SET_AT,
  };
}

export const SEED_CONTRIBUTIONS: readonly SeedContribution[] = [
  set(NADIA, 'paid', { amountMinor: 50000, currency: 'RON' }),
  set(IRIS, 'pending', { amountMinor: 100000, currency: 'MDL' }),
  set(TOMAS, 'paid'),
  set(VERA, 'scholarship'),
  set(SARA, 'paid'),
  set(LINA, 'waived'),
];

export const SEED_DEPENDENTS: readonly SeedDependent[] = [
  {
    id: id('0001', 1),
    applicationId: application(CARMEN),
    position: 0,
    name: 'Mateo Example',
    age: 7,
    tshirtSize: '7-8',
  },
  {
    id: id('0001', 2),
    applicationId: application(CARMEN),
    position: 1,
    name: 'Nora Example',
    age: 4,
    tshirtSize: '2-4',
  },
];

export const SEED_TRAVEL: SeedTravel = {
  dependents: SEED_DEPENDENTS,
  travelDetails: SEED_TRAVEL_DETAILS,
  contributions: SEED_CONTRIBUTIONS,
};

/** No travel: for data that leaves it out, such as a test's few rows. */
export const NO_TRAVEL: SeedTravel = { dependents: [], travelDetails: [], contributions: [] };
