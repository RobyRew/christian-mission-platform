import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migratedDatabase } from './support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;

// Codes of a refused value. A list may be a check or an enumerated type, and a length limit may be a check
// or a sized column, so each refusal names every code that refuses the value for the reason it is about.
const CHECK = ['23514'];
const OUT_OF_LIST = ['23514', '22P02'];
const TOO_LONG = ['23514', '22001'];
const UNIQUE = ['23505'];
const FOREIGN_KEY = ['23503'];

let database: Migrated | undefined;
let admin: pg.Client | undefined;

// The superuser's connection of this file; the superuser is not held by row security, but constraints
// hold for it as for every role.
function su(): pg.Client {
  if (admin === undefined) throw new Error('The superuser connection is missing.');
  return admin;
}

beforeAll(async () => {
  database = await migratedDatabase();
  const client = new pg.Client({ connectionString: database.urls.admin });
  await client.connect();
  admin = client;
}, LONG_TIMEOUT);

afterAll(async () => {
  try {
    await admin?.end();
  } finally {
    await database?.drop();
  }
}, LONG_TIMEOUT);

// Awaits a promise that is expected to reject and hands back what it rejected with.
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

// The PostgreSQL error code of an error, or undefined when it carries none.
function codeOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
}

async function expectRefused(promise: Promise<unknown>, codes: string[]): Promise<void> {
  expect(codes).toContain(codeOf(await rejection(promise)));
}

type Row = Record<string, unknown>;

// Inserts one row of the given columns and hands back its id.
async function insert(table: string, row: Row): Promise<string> {
  const columns = Object.keys(row);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  const result = await su().query<{ id: string }>(
    `insert into ${table} (${columns.join(', ')}) values (${placeholders.join(', ')}) returning id::text as id`,
    Object.values(row),
  );
  const inserted = result.rows[0];
  if (inserted === undefined) throw new Error(`No row came back from ${table}.`);
  return inserted.id;
}

// A person whose every value is acceptable, for a test to spoil one value of.
function personRow(overrides: Row = {}): Row {
  return {
    given_name: 'Ana',
    family_name: 'Pop',
    birth_date: '1990-04-12',
    country: 'RO',
    city: 'Cluj',
    locale: 'ro',
    source: 'self',
    ...overrides,
  };
}

function uniqueSlug(): string {
  return `summer-mission-${randomUUID().slice(0, 8)}`;
}

// A season whose every value is acceptable, for a test to spoil one value of.
function seasonRow(overrides: Row = {}): Row {
  return {
    slug: uniqueSlug(),
    name: JSON.stringify({ en: 'Summer mission', ro: 'Misiunea de vară' }),
    kind: 'mission',
    time_zone: 'Europe/Bucharest',
    featured: false,
    state: 'draft',
    registration_opens_on: '2027-03-01',
    registration_closes_on: '2027-05-01',
    training_day: '2027-06-05',
    starts_on: '2027-07-01',
    ends_on: '2027-07-15',
    evaluation_day: '2027-08-01',
    training_venue: 'Church hall',
    training_address: 'Strada Mare 1',
    training_hour: '10:00',
    ...overrides,
  };
}

describe('person', () => {
  test(
    'refuses a name of 0 or 101 characters, a country that is not two capital letters, a locale or a source outside its list, and a second row with the same account_sub; accepts two rows without an account_sub',
    async () => {
      // The row every refusal below differs from by one value is itself accepted.
      await insert('person', personRow());

      for (const column of ['given_name', 'family_name']) {
        await expectRefused(insert('person', personRow({ [column]: '' })), CHECK);
        await expectRefused(insert('person', personRow({ [column]: 'a'.repeat(101) })), TOO_LONG);
        // The limits themselves are accepted.
        await insert('person', personRow({ [column]: 'a' }));
        await insert('person', personRow({ [column]: 'a'.repeat(100) }));
      }

      for (const country of ['ro', 'Ro', 'R1', 'R']) {
        await expectRefused(insert('person', personRow({ country })), CHECK);
      }
      await expectRefused(insert('person', personRow({ country: 'ROU' })), TOO_LONG);

      await expectRefused(insert('person', personRow({ locale: 'fr' })), OUT_OF_LIST);
      await expectRefused(insert('person', personRow({ locale: 'EN' })), OUT_OF_LIST);
      await expectRefused(insert('person', personRow({ source: 'robot' })), OUT_OF_LIST);
      for (const locale of ['en', 'ro', 'es']) await insert('person', personRow({ locale }));
      for (const source of ['self', 'imported', 'staff'])
        await insert('person', personRow({ source }));

      const sub = `sub-${randomUUID()}`;
      await insert('person', personRow({ account_sub: sub }));
      await expectRefused(insert('person', personRow({ account_sub: sub })), UNIQUE);

      const first = await insert('person', personRow({ account_sub: null }));
      const second = await insert('person', personRow({ account_sub: null }));
      expect(first).not.toBe(second);
    },
    LONG_TIMEOUT,
  );
});

describe('season', () => {
  test(
    'refuses a slug out of form, a second season with the same slug, a state or a kind outside its list, a name without English, a closing before the opening and an end before the start',
    async () => {
      const slug = uniqueSlug();
      await insert('season', seasonRow({ slug }));

      for (const bad of [
        'Summer-mission',
        'summer mission',
        'summer_mission',
        '-summer',
        'summer-',
        'summer--mission',
        '',
      ]) {
        await expectRefused(insert('season', seasonRow({ slug: bad })), CHECK);
      }
      await expectRefused(insert('season', seasonRow({ slug: 'a'.repeat(61) })), TOO_LONG);
      await insert('season', seasonRow({ slug: `${'a'.repeat(51)}-${randomUUID().slice(0, 8)}` }));

      await expectRefused(insert('season', seasonRow({ slug })), UNIQUE);

      await expectRefused(insert('season', seasonRow({ state: 'cancelled' })), OUT_OF_LIST);
      await expectRefused(insert('season', seasonRow({ kind: 'retreat' })), OUT_OF_LIST);
      for (const state of [
        'draft',
        'announced',
        'registration_open',
        'preparation',
        'in_mission',
        'thanks',
        'archived',
      ]) {
        await insert('season', seasonRow({ state }));
      }
      for (const kind of ['mission', 'event', 'training'])
        await insert('season', seasonRow({ kind }));

      await expectRefused(
        insert('season', seasonRow({ name: JSON.stringify({ ro: 'Misiunea de vară' }) })),
        CHECK,
      );
      await expectRefused(insert('season', seasonRow({ name: JSON.stringify({}) })), CHECK);

      await expectRefused(
        insert(
          'season',
          seasonRow({ registration_opens_on: '2027-05-01', registration_closes_on: '2027-04-30' }),
        ),
        CHECK,
      );
      await expectRefused(
        insert('season', seasonRow({ starts_on: '2027-07-15', ends_on: '2027-07-14' })),
        CHECK,
      );
      // "Not before" lets the two days be the same.
      await insert(
        'season',
        seasonRow({
          registration_opens_on: '2027-05-01',
          registration_closes_on: '2027-05-01',
          starts_on: '2027-07-01',
          ends_on: '2027-07-01',
        }),
      );
    },
    LONG_TIMEOUT,
  );
});

describe('role_assignment', () => {
  test(
    'refuses type org with a season, type season without one, an unknown type, an end not after the start, an unknown person and an unknown season',
    async () => {
      const person = await insert('person', personRow());
      const season = await insert('season', seasonRow());
      const assignment = (overrides: Row = {}): Row => ({
        person_id: person,
        // A role held in the organisation and in a season, the two shapes below.
        role: 'coordinator',
        scope_type: 'org',
        season_id: null,
        starts_at: '2027-01-01T00:00:00Z',
        ...overrides,
      });

      // Both acceptable shapes go in, so each refusal is owed to its one changed value.
      await insert('role_assignment', assignment());
      await insert('role_assignment', assignment({ scope_type: 'season', season_id: season }));
      await insert('role_assignment', assignment({ ends_at: '2027-01-01T00:00:01Z' }));

      await expectRefused(insert('role_assignment', assignment({ season_id: season })), CHECK);
      await expectRefused(insert('role_assignment', assignment({ scope_type: 'season' })), CHECK);
      await expectRefused(
        insert('role_assignment', assignment({ scope_type: 'region' })),
        OUT_OF_LIST,
      );
      await expectRefused(
        insert('role_assignment', assignment({ ends_at: '2027-01-01T00:00:00Z' })),
        CHECK,
      );
      await expectRefused(
        insert('role_assignment', assignment({ ends_at: '2026-12-31T00:00:00Z' })),
        CHECK,
      );
      await expectRefused(
        insert('role_assignment', assignment({ person_id: randomUUID() })),
        FOREIGN_KEY,
      );
      await expectRefused(
        insert('role_assignment', assignment({ scope_type: 'season', season_id: randomUUID() })),
        FOREIGN_KEY,
      );
    },
    LONG_TIMEOUT,
  );
});
