/**
 * The travel of a season for the tests of Arrivals (docs/slices/P1-23.md, section 4): three days, the last of them a
 * long one, and six people who have not said how they travel. Every name, number and place is invented.
 */
import type { Fetch, FetchCandidate } from '@platform/apply/trip/fetch';
import type { SeasonTravel, TravelDetails, TravelRowOfSeason } from '@platform/apply/trip/travel';

export const idOf = (number: number): string =>
  `a0000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

const SAID = new Date('2027-05-01T09:00:00Z');

interface Comes {
  day: string;
  hour: string | null;
  place?: string | null;
  by?: TravelDetails['transport'];
  meeting?: TravelDetails['meeting'];
  details?: string | null;
  special?: string | null;
  updatedAt?: Date;
}

function row(
  number: number,
  name: readonly [string, string],
  comes: Comes | null,
): TravelRowOfSeason {
  return {
    application: idOf(number),
    givenName: name[0],
    familyName: name[1],
    phone: number === 5 ? null : `+1202555${String(100 + number).padStart(4, '0')}`,
    travel:
      comes === null
        ? null
        : {
            arrivalOn: comes.day,
            arrivalTime: comes.hour,
            arrivalPlace: comes.place === undefined ? 'Example Airport' : comes.place,
            departureOn: '2027-08-14',
            departureTime: comes.hour === null ? null : '11:20',
            departurePlace: comes.place === undefined ? 'Example Airport' : comes.place,
            transport: comes.by ?? 'plane',
            meeting: comes.meeting ?? 'pickup',
            details: comes.details ?? null,
            special: comes.special ?? null,
            version: 1,
            updatedAt: comes.updatedAt ?? SAID,
          },
  };
}

export const ADA = row(1, ['Ada', 'Willowby'], {
  day: '2027-07-30',
  hour: '16:40',
  details: 'EX 210',
});
export const RUTH = row(2, ['Ruth', 'Ashdene'], {
  day: '2027-07-30',
  hour: '16:40',
  details: 'EX 210',
  updatedAt: new Date('2027-05-06T09:00:00Z'),
});
export const SARA = row(3, ['Sara', 'Meadowe'], {
  day: '2027-07-30',
  hour: '22:10',
  details: 'EX 456',
  special: 'Comes with a guitar and one large case.',
});
export const DIEGO = row(4, ['Diego', 'Sabinar'], {
  day: '2027-07-31',
  hour: '14:30',
  details: 'EX 123',
});
export const SOFIA = row(5, ['Sofía', 'Riscal'], {
  day: '2027-07-31',
  hour: '14:30',
  place: 'example  airport',
  details: 'EX 123',
});
export const NOEMI = row(6, ['Noemi', 'Tei'], {
  day: '2027-07-31',
  hour: null,
  place: null,
  by: 'car',
  meeting: 'own_way',
});

const GIVEN = ['Ana', 'Boris', 'Carla', 'Dina', 'Elin', 'Fabio', 'Greta', 'Hugo', 'Ilinca'];
const FAMILY = ['Exemplu', 'Harrow', 'Marsh', 'Ulm', 'Corn'];
const MANY = Array.from({ length: 31 }, (_, index) =>
  row(100 + index, [GIVEN[index % GIVEN.length] ?? '', FAMILY[index % FAMILY.length] ?? ''], {
    day: '2027-08-01',
    hour: index % 3 === 0 ? '10:05' : '15:20',
    place: 'Central Station',
    by: index % 3 === 0 ? 'train' : 'bus',
    meeting: index % 5 === 0 ? 'pickup' : index % 7 === 0 ? 'with_someone' : 'own_way',
  }),
);
export const SILENT = (
  [
    ['Carmen', 'Harrow'],
    ['Dan', 'Exemplu'],
    ['Ilinca', 'Marsh'],
    ['Iris', 'Corn'],
    ['Lina', 'Harrow'],
    ['Tudor', 'Ulm'],
  ] as const
).map((name, index) => row(200 + index, name, null));

export function travelOf(rows: readonly TravelRowOfSeason[]): SeasonTravel {
  const given = rows.filter(({ travel }) => travel !== null);
  const by = (meeting: TravelDetails['meeting']): number =>
    given.filter(({ travel }) => travel?.meeting === meeting).length;
  return {
    rows: [...rows],
    given: given.length,
    missing: rows.length - given.length,
    meetings: { own_way: by('own_way'), pickup: by('pickup'), with_someone: by('with_someone') },
  };
}

export const TRAVEL = travelOf([ADA, RUTH, SARA, DIEGO, SOFIA, NOEMI, ...MANY, ...SILENT]);

export const PAVEL: FetchCandidate = {
  id: idOf(901),
  givenName: 'Pavel',
  familyName: 'Corn',
  office: false,
};
export const MATEI: FetchCandidate = {
  id: idOf(902),
  givenName: 'Matei',
  familyName: 'Ulm',
  office: true,
};
export const CANDIDATES: readonly FetchCandidate[] = [MATEI, PAVEL];

/** Pavel fetches Ada and Ruth, whose journey changed since; a neighbour, by a name alone, is named for Diego. */
export const FETCHES: ReadonlyMap<string, Fetch> = new Map<string, Fetch>([
  ...[ADA, RUTH].map(({ application }): [string, Fetch] => [
    application,
    {
      person: PAVEL.id,
      name: 'Pavel Corn',
      setAt: new Date('2027-05-05T09:00:00Z'),
      version: 1,
    },
  ]),
  [
    DIEGO.application,
    { person: null, name: 'A neighbour', setAt: new Date('2027-05-05T09:00:00Z'), version: 2 },
  ],
  [SARA.application, { person: null, name: null, setAt: null, version: 4 }],
]);
