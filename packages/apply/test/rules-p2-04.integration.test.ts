/**
 * Rules of P2-04 (docs/hardening.md, "The rules their builders named", "P2-04 — travel, contributions, the
 * T-shirt order") that live in the code of `packages/apply/src/trip`: the reading of the travel form, the
 * saving of travel and of a contribution over a database, and the pure helpers of the staff pages, the
 * contribution figures, the T-shirt sheet and the refusals. The seed gives the season summer-camps-2027
 * (registration open, 2027-08-02 to 2027-08-13) with twelve accepted people. Rows are written as the
 * superuser; the saves run as `app_rw` in a context made by hand. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import type { Cell } from '../../sheet/src/sheet.ts';
import {
  type ContributionChange,
  type ContributionRow,
  expectedOf,
  figuresOf,
  filterContributions,
  NO_REGION,
  readAmount,
  setContribution,
} from '../src/trip/contributions.ts';
import { isTripError, tripRefusalOf } from '../src/trip/errors.ts';
import {
  chosenSeason,
  readTravel,
  saveTravel,
  type SeasonTravel,
  type TravelDetails,
  type TravelRowOfSeason,
  travelRowsOf,
  type TravelValues,
  type TripSeason,
} from '../src/trip/travel.ts';
import { orderOf, orderSheet, type OrderWords } from '../src/trip/tshirts.ts';

const LONG_TIMEOUT = 120_000;

// ---------------------------------------------------------------------------------------------------------
// readTravel
// ---------------------------------------------------------------------------------------------------------

const FORM = {
  arrivalOn: '2027-07-30',
  departureOn: '2027-08-14',
  transport: 'plane',
  meeting: 'pickup',
} as const;

/** The fields a refused form names, or undefined when it passed. */
function faultsOf(input: Record<string, unknown>): string[] | undefined {
  try {
    readTravel({ ...FORM, ...input });
    return undefined;
  } catch (error) {
    if (isTripError(error, 'invalid')) return error.fields;
    throw error;
  }
}

describe('readTravel (travel.ts)', () => {
  test('a form with the two days, a transport and a meeting passes; the rest is null', () => {
    expect(readTravel(FORM)).toEqual({
      arrivalOn: '2027-07-30',
      arrivalTime: null,
      arrivalPlace: null,
      departureOn: '2027-08-14',
      departureTime: null,
      departurePlace: null,
      transport: 'plane',
      meeting: 'pickup',
      details: null,
      special: null,
    });
  });

  test('both days are required and must be real days of the calendar', () => {
    expect(faultsOf({ arrivalOn: '' })).toEqual(['arrivalOn']);
    expect(faultsOf({ departureOn: undefined })).toEqual(['departureOn']);
    expect(faultsOf({ arrivalOn: '2027-02-30' })).toEqual(['arrivalOn']);
    expect(faultsOf({ departureOn: '14/08/2027' })).toEqual(['departureOn']);
    expect(faultsOf({ arrivalOn: '2027-02-28', departureOn: '2027-03-01' })).toBeUndefined();
  });

  test('the departure is not before the arrival, and may be the same day', () => {
    expect(faultsOf({ arrivalOn: '2027-08-05', departureOn: '2027-08-04' })).toEqual([
      'departureOn',
    ]);
    expect(faultsOf({ arrivalOn: '2027-08-05', departureOn: '2027-08-05' })).toBeUndefined();
  });

  test('an hour is HH:MM or nothing', () => {
    for (const bad of ['9:30', '24:00', '12:60', '12:30:00', 'noon']) {
      expect(faultsOf({ arrivalTime: bad })).toEqual(['arrivalTime']);
      expect(faultsOf({ departureTime: bad })).toEqual(['departureTime']);
    }
    expect(readTravel({ ...FORM, arrivalTime: '00:00', departureTime: '23:59' })).toMatchObject({
      arrivalTime: '00:00',
      departureTime: '23:59',
    });
    expect(readTravel({ ...FORM, arrivalTime: '' }).arrivalTime).toBeNull();
  });

  test('the transport and the meeting come from their lists', () => {
    expect(faultsOf({ transport: 'boat' })).toEqual(['transport']);
    expect(faultsOf({ transport: undefined })).toEqual(['transport']);
    expect(faultsOf({ meeting: 'taxi' })).toEqual(['meeting']);
    for (const transport of ['plane', 'train', 'bus', 'car', 'other']) {
      expect(faultsOf({ transport })).toBeUndefined();
    }
    for (const meeting of ['own_way', 'pickup', 'with_someone']) {
      expect(faultsOf({ meeting })).toBeUndefined();
    }
  });

  test('free texts take no control character and no markup; a place is one line', () => {
    expect(faultsOf({ arrivalPlace: 'Example\u0007Station' })).toEqual(['arrivalPlace']);
    expect(faultsOf({ departurePlace: '<b>Example</b>' })).toEqual(['departurePlace']);
    expect(faultsOf({ arrivalPlace: 'Example\nStation' })).toEqual(['arrivalPlace']);
    expect(faultsOf({ details: 'Flight EX 1 <script>' })).toEqual(['details']);
    expect(faultsOf({ special: 'A\u0000B' })).toEqual(['special']);
    expect(readTravel({ ...FORM, details: 'Line one\r\nLine two' }).details).toBe(
      'Line one\nLine two',
    );
  });

  test('the length limits count code points: 120 for a place, 500 for details, 1000 for the special text', () => {
    expect(faultsOf({ arrivalPlace: 'a'.repeat(121) })).toEqual(['arrivalPlace']);
    expect(faultsOf({ departurePlace: 'a'.repeat(121) })).toEqual(['departurePlace']);
    expect(faultsOf({ arrivalPlace: 'a'.repeat(120) })).toBeUndefined();
    expect(faultsOf({ details: 'a'.repeat(501) })).toEqual(['details']);
    expect(faultsOf({ details: 'a'.repeat(500) })).toBeUndefined();
    expect(faultsOf({ special: 'a'.repeat(1001) })).toEqual(['special']);
    expect(faultsOf({ special: 'a'.repeat(1000) })).toBeUndefined();
    // Each emoji is two UTF-16 units and one code point.
    expect(faultsOf({ arrivalPlace: '\u{1F680}'.repeat(120) })).toBeUndefined();
  });

  test('invalid names every field at fault, in the order of the form', () => {
    expect(faultsOf({ meeting: 'x', arrivalOn: 'x', details: '<i>', transport: 'x' })).toEqual([
      'arrivalOn',
      'transport',
      'meeting',
      'details',
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// travelRowsOf, chosenSeason
// ---------------------------------------------------------------------------------------------------------

function travelOf(
  arrivalOn: string,
  arrivalTime: string | null,
  departureOn: string,
  departureTime: string | null,
): TravelDetails {
  return {
    arrivalOn,
    arrivalTime,
    arrivalPlace: null,
    departureOn,
    departureTime,
    departurePlace: null,
    transport: 'car',
    meeting: 'own_way',
    details: null,
    special: null,
    version: 1,
    updatedAt: new Date('2027-01-01T00:00:00Z'),
  };
}

function rowOf(name: string, travel: TravelDetails | null): TravelRowOfSeason {
  return { application: name, givenName: name, familyName: 'Example', phone: null, travel };
}

describe('travelRowsOf orders by day and hour, a missing hour last in its day (travel.ts)', () => {
  const season: SeasonTravel = {
    rows: [
      rowOf('late', travelOf('2027-08-01', '22:00', '2027-08-14', null)),
      rowOf('nohour', travelOf('2027-08-01', null, '2027-08-13', null)),
      rowOf('none', null),
      rowOf('early', travelOf('2027-08-01', '07:30', '2027-08-13', '09:00')),
      rowOf('before', travelOf('2027-07-31', null, '2027-08-15', '06:00')),
    ],
    given: 4,
    missing: 1,
    meetings: { own_way: 4, pickup: 0, with_someone: 0 },
  };
  const names = (view: 'arrivals' | 'departures' | 'missing'): string[] =>
    travelRowsOf(season, view).map((row) => row.application);

  test('arrivals: by day, then hour, the row without an hour after the others of its day', () => {
    expect(names('arrivals')).toEqual(['before', 'early', 'late', 'nohour']);
  });

  test('departures: by the day and hour of leaving, a missing hour last in its day', () => {
    expect(names('departures')).toEqual(['early', 'nohour', 'late', 'before']);
  });

  test('missing: only those without details, in the order read', () => {
    expect(names('missing')).toEqual(['none']);
  });
});

describe('chosenSeason prefers the asked season, then the featured one that is not archived, then the first (travel.ts)', () => {
  const season = (id: string, featured: boolean, state: TripSeason['state']): TripSeason => ({
    id,
    slug: id,
    name: {},
    state,
    featured,
  });
  const first = season('5eed0002-0000-4000-8000-00000000000a', false, 'preparation');
  const featured = season('5eed0002-0000-4000-8000-00000000000b', true, 'registration_open');
  const old = season('5eed0002-0000-4000-8000-00000000000c', true, 'archived');
  const seasons = [first, old, featured];

  test('the asked season wins, even an archived one', () => {
    expect(chosenSeason(seasons, old.id)).toBe(old);
    expect(chosenSeason(seasons, first.id)).toBe(first);
  });

  test('without a listed one asked: the featured season that is not archived, else the first', () => {
    expect(chosenSeason(seasons, null)).toBe(featured);
    expect(chosenSeason(seasons, '5eed0002-0000-4000-8000-0000000000ff')).toBe(featured);
    expect(chosenSeason([first, old], null)).toBe(first);
    expect(chosenSeason([], null)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
// readAmount, expectedOf, figuresOf, filterContributions
// ---------------------------------------------------------------------------------------------------------

function amountFaults(amount: unknown, currency: unknown): string[] | undefined {
  try {
    readAmount(amount, currency);
    return undefined;
  } catch (error) {
    if (isTripError(error, 'invalid')) return error.fields;
    throw error;
  }
}

describe('readAmount (contributions.ts)', () => {
  test('both blank is no amount; one without the other is invalid on the one missing', () => {
    expect(readAmount('', '')).toBeNull();
    expect(readAmount('  ', undefined)).toBeNull();
    expect(amountFaults('10', '')).toEqual(['currency']);
    expect(amountFaults('', 'EUR')).toEqual(['amount']);
  });

  test('the currency must be one Intl knows', () => {
    expect(amountFaults('10', 'ZZZ')).toEqual(['currency']);
    expect(amountFaults('10', 'EURO')).toEqual(['currency']);
    expect(readAmount('10', 'eur')).toEqual({ amountMinor: 1000, currency: 'EUR' });
  });

  test("the fraction may not be longer than the currency's minor digits", () => {
    expect(readAmount('12.34', 'EUR')).toEqual({ amountMinor: 1234, currency: 'EUR' });
    expect(readAmount('12,5', 'EUR')).toEqual({ amountMinor: 1250, currency: 'EUR' });
    expect(amountFaults('12.345', 'EUR')).toEqual(['amount']);
    expect(readAmount('7', 'JPY')).toEqual({ amountMinor: 7, currency: 'JPY' });
    expect(amountFaults('7.5', 'JPY')).toEqual(['amount']);
    expect(readAmount('1.234', 'KWD')).toEqual({ amountMinor: 1234, currency: 'KWD' });
  });

  test('an amount that is not a number, or is above the most the table holds, is invalid', () => {
    expect(amountFaults('ten', 'EUR')).toEqual(['amount']);
    expect(amountFaults('-5', 'EUR')).toEqual(['amount']);
    expect(readAmount('1000000000', 'EUR')).toEqual({
      amountMinor: 100_000_000_000,
      currency: 'EUR',
    });
    expect(amountFaults('1000000000.01', 'EUR')).toEqual(['amount']);
  });
});

describe('expectedOf: the set amount wins over the season cost; voluntary gives null (contributions.ts)', () => {
  const none = {
    state: 'pending' as const,
    amount_minor: null,
    currency: null,
    cost_minor: null,
    cost_currency: null,
    paid_minor: null,
    paid_currency: null,
  };

  test('a paid contribution is what was paid, and never the cost of today', () => {
    const today = { ...none, cost_minor: '10000', cost_currency: 'EUR' };
    expect(
      expectedOf({ ...today, state: 'paid', paid_minor: '8000', paid_currency: 'EUR' }),
    ).toEqual({ amountMinor: 8000, currency: 'EUR' });
    expect(expectedOf({ ...today, state: 'paid' })).toBeNull();
    expect(expectedOf({ ...today, state: null })).toEqual({ amountMinor: 10000, currency: 'EUR' });
  });

  test('an amount set wins over the cost, the cost is followed otherwise, neither gives null', () => {
    expect(
      expectedOf({
        ...none,
        amount_minor: '5000',
        currency: 'RON',
        cost_minor: '10000',
        cost_currency: 'EUR',
      }),
    ).toEqual({ amountMinor: 5000, currency: 'RON' });
    expect(expectedOf({ ...none, cost_minor: '10000', cost_currency: 'EUR' })).toEqual({
      amountMinor: 10000,
      currency: 'EUR',
    });
    expect(expectedOf(none)).toBeNull();
  });
});

function contributionOf(
  name: string,
  state: ContributionRow['state'],
  expected: ContributionRow['expected'],
  region: string | null,
): ContributionRow {
  return {
    application: name,
    person: name,
    givenName: name,
    familyName: 'Example',
    region,
    country: null,
    state,
    cost: null,
    set: null,
    expected,
    setBy: null,
    version: null,
  };
}

describe('figuresOf and filterContributions (contributions.ts)', () => {
  const east = '5eed0002-0000-4000-8000-0000000000e1';
  const rows = [
    contributionOf('a', 'paid', { amountMinor: 1000, currency: 'EUR' }, east),
    contributionOf('b', 'paid', { amountMinor: 500, currency: 'EUR' }, east),
    contributionOf('c', 'pending', { amountMinor: 700, currency: 'RON' }, null),
    contributionOf('d', 'pending', { amountMinor: 300, currency: 'EUR' }, null),
    contributionOf('e', 'waived', null, null),
  ];

  test('figuresOf counts each state and totals by currency and state, a row without an amount being voluntary', () => {
    expect(figuresOf(rows)).toEqual({
      counts: { pending: 2, paid: 2, scholarship: 0, waived: 1 },
      totals: [
        { currency: 'EUR', state: 'pending', amountMinor: 300, count: 1 },
        { currency: 'EUR', state: 'paid', amountMinor: 1500, count: 2 },
        { currency: 'RON', state: 'pending', amountMinor: 700, count: 1 },
      ],
      voluntary: 1,
    });
  });

  test("filterContributions with region 'none' keeps the rows of no region; a region id keeps its own", () => {
    expect(filterContributions(rows, { region: NO_REGION }).map((row) => row.application)).toEqual([
      'c',
      'd',
      'e',
    ]);
    expect(filterContributions(rows, { region: east }).map((row) => row.application)).toEqual([
      'a',
      'b',
    ]);
    expect(
      filterContributions(rows, { region: NO_REGION, state: 'pending' }).map(
        (row) => row.application,
      ),
    ).toEqual(['c', 'd']);
    expect(filterContributions(rows, {})).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------------------------------------
// orderOf, orderSheet
// ---------------------------------------------------------------------------------------------------------

const WORDS: OrderWords = {
  sheet: 'Order',
  size: 'Size',
  sizeName: (size) => `size ${size}`,
  fit: { fitted: 'Fitted', straight: 'Straight' },
  noFit: 'No cut',
  noSize: 'No size',
  total: 'Total',
  children: 'Children',
};

describe('orderOf and orderSheet (tshirts.ts)', () => {
  const ADULT_SIZES = ['xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl'];

  test('every adult size is listed, with no line for no size when nobody answered none', () => {
    const order = orderOf([{ kind: 'adult', size: 'm', fit: 'fitted', count: 2 }]);
    expect(order.adults.map((line) => line.size)).toEqual(ADULT_SIZES);
    expect(order.adults.find((line) => line.size === 'm')).toMatchObject({
      byFit: { fitted: 2, straight: 0 },
      total: 2,
    });
    expect(order.totalAdults).toBe(2);
    // A row of no size that counts nobody does not make a line.
    const zero = orderOf([{ kind: 'adult', size: null, fit: null, count: 0 }]);
    expect(zero.adults.map((line) => line.size)).toEqual(ADULT_SIZES);
  });

  test('a no-size line appears when there are answers without a size the form lists', () => {
    const order = orderOf([
      { kind: 'adult', size: null, fit: null, count: 1 },
      { kind: 'adult', size: 'zz', fit: 'baggy', count: 2 },
      { kind: 'adult', size: 's', fit: null, count: 4 },
    ]);
    expect(order.adults.map((line) => line.size)).toEqual([...ADULT_SIZES, null]);
    expect(order.adults.at(-1)).toMatchObject({ size: null, noFit: 3, total: 3 });
    expect(order.noFit).toBe(7);
    expect(order.totalAdults).toBe(7);
  });

  test('children are counted by the sizes of the form only', () => {
    const order = orderOf([
      { kind: 'child', size: '5-6', fit: null, count: 3 },
      { kind: 'child', size: '40', fit: null, count: 9 },
    ]);
    expect(order.children.map((line) => line.size)).toEqual(['2-4', '5-6', '7-8', '9-11', '12-14']);
    expect(order.children.find((line) => line.size === '5-6')?.count).toBe(3);
    expect(order.totalChildren).toBe(3);
  });

  test('the sheet holds numbers as number cells, a row for each size, the totals and each child size', () => {
    const empty = orderSheet(orderOf([]), WORDS);
    // Seven adult sizes, the totals, the children's label, five child sizes, their totals.
    expect(empty.rows).toHaveLength(7 + 1 + 1 + 5 + 1);
    const withNoSize = orderSheet(
      orderOf([
        { kind: 'adult', size: null, fit: null, count: 1 },
        { kind: 'adult', size: 'l', fit: 'straight', count: 2 },
        { kind: 'child', size: '2-4', fit: null, count: 1 },
      ]),
      WORDS,
    );
    expect(withNoSize.rows).toHaveLength(empty.rows.length + 1);
    const numbers = (cells: readonly Cell[]): Cell[] =>
      cells.slice(1).filter((cell) => cell !== null);
    for (const row of withNoSize.rows) {
      for (const cell of numbers(row)) expect(cell?.type).toBe('number');
    }
    const large = withNoSize.rows.find(
      (row) => row[0]?.type === 'text' && row[0].value === 'size l',
    );
    expect(large).toEqual([
      { type: 'text', value: 'size l' },
      { type: 'number', value: 0 },
      { type: 'number', value: 2 },
      { type: 'number', value: 0 },
      { type: 'number', value: 2 },
    ]);
    const noSize = withNoSize.rows.find(
      (row) => row[0]?.type === 'text' && row[0].value === 'No size',
    );
    expect(noSize?.[4]).toEqual({ type: 'number', value: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------
// tripRefusalOf
// ---------------------------------------------------------------------------------------------------------

describe('tripRefusalOf maps the constraint names of 0035 and 0091 to their codes (errors.ts)', () => {
  const code = (value: unknown): string | undefined => tripRefusalOf(value)?.code;

  test('each named guard stands for its own refusal', () => {
    for (const [constraint, expected] of [
      ['travel_details_accepted', 'not_accepted'],
      ['travel_details_closed', 'closed'],
      ['contribution_accepted', 'not_accepted'],
      ['contribution_self', 'self'],
      ['contribution_archived', 'archived'],
      ['travel_details_fetch_archived', 'archived'],
      ['travel_details_fetch_stale', 'stale'],
    ] as const) {
      expect(code({ code: '23514', constraint })).toBe(expected);
    }
    expect(tripRefusalOf({ code: '23514', constraint: 'travel_details_fetch_who' })).toMatchObject({
      code: 'invalid',
      fields: ['fetcher'],
    });
  });

  test('another check is invalid, a missing application or row security is not_found, a value the database cannot read is invalid', () => {
    expect(code({ code: '23514', constraint: 'travel_details_order' })).toBe('invalid');
    expect(code({ code: '23514' })).toBe('invalid');
    expect(code({ code: '23503', constraint: 'travel_details_application' })).toBe('not_found');
    expect(code({ code: '42501' })).toBe('not_found');
    expect(code({ code: '22007' })).toBe('invalid');
  });

  test('any other error is left to be thrown as it came', () => {
    expect(code({ code: '23505', constraint: 'contribution_pkey' })).toBeUndefined();
    expect(code(new Error('plain'))).toBeUndefined();
    expect(code('text')).toBeUndefined();
    expect(code(null)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
// saveTravel and setContribution over a database
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let pool: pg.Pool;
let season: string;
let slug: string;

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

function setter(person: string, seasons: string[]): Context {
  return {
    actor: {
      person,
      purpose: 'contributions.set',
      permissions: [],
      regions: [],
      seasons,
      teams: [],
    },
  };
}

/** The code of the refusal a call ends in, or `done`. */
async function outcomeOf(work: () => Promise<void>): Promise<string> {
  try {
    await work();
    return 'done';
  } catch (error) {
    if (isTripError(error))
      return error.fields === undefined ? error.code : `${error.code}:${error.fields.join(',')}`;
    throw error;
  }
}

const VALUES: TravelValues = {
  arrivalOn: '2027-07-30',
  arrivalTime: null,
  arrivalPlace: 'Example Station',
  departureOn: '2027-08-14',
  departureTime: null,
  departurePlace: null,
  transport: 'train',
  meeting: 'own_way',
  details: null,
  special: null,
};

async function applicationOf(filter: string): Promise<{ application: string; person: string }> {
  const [row] = await adminRows<{ application: string; person: string }>(
    `select a.id::text as application, a.person_id::text as person from application a
      where a.season_id = $1 and a.status = 'accepted' and ${filter} order by a.id limit 1`,
    [season],
  );
  if (row === undefined) throw new Error(`The seed gives no application where ${filter}`);
  return row;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 2);
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  slug = 'summer-camps-2027';
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('saveTravel (travel.ts)', () => {
  const save = (person: string, expected: number | null, values: TravelValues, at = slug) =>
    outcomeOf(() =>
      withContext(pool, own(person), (client) =>
        saveTravel(client, person, { slug: at, expected, values }),
      ),
    );

  test('the first save inserts, a second first save is stale, a save against the version read updates once', async () => {
    const target = await applicationOf(
      `not exists (select from travel_details t where t.application_id = a.id)`,
    );
    expect(await save(target.person, null, VALUES)).toBe('done');
    expect(
      await adminValue<number>(
        `select version as value from travel_details where application_id = $1`,
        [target.application],
      ),
    ).toBe(1);
    expect(await save(target.person, null, VALUES)).toBe('stale');
    expect(await save(target.person, 1, { ...VALUES, transport: 'bus' })).toBe('done');
    expect(
      await adminRows<{ version: number; transport: string }>(
        `select version, transport from travel_details where application_id = $1`,
        [target.application],
      ),
    ).toEqual([{ version: 2, transport: 'bus' }]);
    expect(await save(target.person, 1, { ...VALUES, transport: 'car' })).toBe('stale');
    expect(
      await adminValue<string>(
        `select transport as value from travel_details where application_id = $1`,
        [target.application],
      ),
    ).toBe('bus');
  });

  test('a season the person is not accepted for, or that is not there, is not_found', async () => {
    const target = await applicationOf('true');
    const stranger = await adminValue<string>(
      `insert into person (given_name, family_name, source) values ('Stranger', 'Example', 'staff')
       returning id::text as value`,
    );
    expect(await save(stranger, null, VALUES)).toBe('not_found');
    expect(await save(target.person, null, VALUES, 'no-such-season')).toBe('not_found');
  });

  test("a stay that does not touch the season's days is invalid on the day at fault", async () => {
    const target = await applicationOf(
      `not exists (select from travel_details t where t.application_id = a.id)`,
    );
    expect(
      await save(target.person, null, {
        ...VALUES,
        arrivalOn: '2027-08-14',
        departureOn: '2027-08-15',
      }),
    ).toBe('invalid:arrivalOn');
    expect(
      await save(target.person, null, {
        ...VALUES,
        arrivalOn: '2027-07-30',
        departureOn: '2027-08-01',
      }),
    ).toBe('invalid:departureOn');
    // A stay that arrives before the season and leaves on its first day touches it.
    expect(
      await save(target.person, null, {
        ...VALUES,
        arrivalOn: '2027-07-30',
        departureOn: '2027-08-02',
      }),
    ).toBe('done');
  });

  test('a season in mission is closed', async () => {
    const target = await applicationOf(
      `exists (select from travel_details t where t.application_id = a.id)`,
    );
    const moveSeason = async (state: string, guard: 'disable' | 'enable'): Promise<void> =>
      withClient(database.urls.admin, (client) =>
        withContext(client, own(target.person), async (inner) => {
          await inner.query('alter table season disable trigger season_guard');
          await inner.query(`update season set state = $2 where id = $1`, [season, state]);
          if (guard === 'enable')
            await inner.query('alter table season enable trigger season_guard');
        }),
      );
    await moveSeason('in_mission', 'disable');
    try {
      expect(await save(target.person, 1, VALUES)).toBe('closed');
    } finally {
      await moveSeason('registration_open', 'enable');
    }
  });
});

describe('setContribution: stale when the row is there, not_found when nothing is reached (contributions.ts)', () => {
  test('an insert over a row and an update against an old version are stale; out of reach is not_found', async () => {
    const actor = await adminValue<string>(
      `insert into person (given_name, family_name, source) values ('Setter', 'Example', 'staff')
       returning id::text as value`,
    );
    const target = await applicationOf(
      `not exists (select from contribution c where c.application_id = a.id)`,
    );
    const set = (context: Context, expected: number | null) =>
      outcomeOf(() =>
        withContext(pool, context, (client) =>
          setContribution(client, {
            application: target.application,
            state: 'paid',
            amount: null,
            expected,
          }),
        ),
      );
    const inReach = setter(actor, [season]);
    const elsewhere = setter(actor, ['5eed0002-0000-4000-8000-000000000002']);

    // Out of reach, with no row and with the first version of one that exists.
    expect(await set(elsewhere, null)).toBe('not_found');
    expect(await set(inReach, null)).toBe('done');
    expect(await set(elsewhere, 1)).toBe('not_found');
    expect(await set(inReach, null)).toBe('stale');
    expect(await set(inReach, 7)).toBe('stale');
    expect(await set(inReach, 1)).toBe('done');
    expect(
      await adminValue<number>(
        `select version as value from contribution where application_id = $1`,
        [target.application],
      ),
    ).toBe(2);
  });

  test('a change that says nothing of the amount leaves the one staff set, both ways', async () => {
    const actor = await adminValue<string>(
      `insert into person (given_name, family_name, source) values ('Marker', 'Example', 'staff')
       returning id::text as value`,
    );
    const { application } = await applicationOf(
      `not exists (select from contribution c where c.application_id = a.id)`,
    );
    const set = (change: Omit<ContributionChange, 'application'>) =>
      outcomeOf(() =>
        withContext(pool, setter(actor, [season]), (client) =>
          setContribution(client, { application, ...change }),
        ),
      );
    const held = () =>
      adminRows<{ state: string; amount: string | null; paid: string | null }>(
        `select state, amount_minor::text as amount, paid_minor::text as paid
           from contribution where application_id = $1`,
        [application],
      );
    const amount = { amountMinor: 30000, currency: 'RON' };
    expect(await set({ state: 'pending', amount, expected: null })).toBe('done');
    expect(await set({ state: 'paid', expected: 1 })).toBe('done');
    expect(await held()).toEqual([{ state: 'paid', amount: '30000', paid: '30000' }]);
    expect(await set({ state: 'pending', expected: 2 })).toBe('done');
    expect(await held()).toEqual([{ state: 'pending', amount: '30000', paid: null }]);
    // With one it is written, null among them.
    expect(await set({ state: 'pending', amount: null, expected: 3 })).toBe('done');
    expect(await held()).toEqual([{ state: 'pending', amount: null, paid: null }]);
  });
});
