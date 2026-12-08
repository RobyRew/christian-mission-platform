/**
 * docs/slices/P1-01.md, part 2, rulings 40 and 41: `addRegion` inserts a region and its countries and never
 * updates one. A key already taken is refused as `taken` on the key, whether the region was there when the
 * call read it or was added by another transaction between that read and the insert (the unique index's
 * violation): the region, its countries and the audit stay as they were. Written as `app_rw`, on a seeded
 * database of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import { addRegion, listRegions, type Region } from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let ana: string;
let sam: string;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

function seededRegion(key: string): string {
  const found = SEED_REGIONS.find((each) => each.key === key);
  if (found === undefined) throw new Error(`The seed has no region ${key}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  ana = seeded('Ana');
  sam = seeded('Sam');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function inContext<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return inContext(organisationManager(ana), work);
}

/** The refusal `work` ends in: its code and fields. */
async function refusalOf(work: Promise<unknown>): Promise<{ code: string; fields?: string[] }> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof SeasonError)) throw error;
    return error.fields === undefined
      ? { code: error.code }
      : { code: error.code, fields: error.fields };
  }
  throw new Error('the work was not refused');
}

async function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function regionEntries(): Promise<{ entity_id: string | null; fields: string[] }[]> {
  return admin(async (client) => {
    const result = await client.query<{ entity_id: string | null; fields: string[] }>(
      `select entity_id, fields from audit_event where action = 'region.save' order by id`,
    );
    return result.rows;
  });
}

async function regions(): Promise<Region[]> {
  return admin((client) => listRegions(client));
}

/** The countries of every region, by its id. */
async function countryMap(): Promise<Record<string, string>> {
  return admin(async (client) => {
    const result = await client.query<{ country: string; region_id: string }>(
      'select country, region_id from country_region order by country',
    );
    return Object.fromEntries(result.rows.map((row) => [row.country, row.region_id]));
  });
}

/** Waits until a statement of another connection is waiting for a lock, as the second insert of a key does. */
async function untilSomeoneWaits(): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const waiting = await admin(async (client) => {
      const result = await client.query<{ count: number }>(
        `select count(*)::int as count from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return result.rows[0]?.count ?? 0;
    });
    if (waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('No connection came to wait for a lock');
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

describe('rulings 40 and 41: addRegion', () => {
  test('inserts a region with its countries, and one audit entry as saveRegion writes it', async () => {
    const entries = (await regionEntries()).length;
    const added = await asManager((client) =>
      addRegion(client, {
        key: 'example-north',
        name: { en: 'Example North', ro: 'Nordul Exemplu', es: 'Norte Ejemplo' },
        position: 5,
        countries: ['NO', 'SE'],
      }),
    );
    expect(added).toMatchObject({
      key: 'example-north',
      name: { en: 'Example North', ro: 'Nordul Exemplu', es: 'Norte Ejemplo' },
      position: 5,
    });
    expect(sorted(added.countries)).toEqual(['NO', 'SE']);
    expect((await regions()).find((each) => each.key === 'example-north')).toEqual(added);

    const after = await regionEntries();
    expect(after).toHaveLength(entries + 1);
    expect(after.at(-1)?.entity_id).toBe(added.id);
    expect(sorted(after.at(-1)?.fields ?? [])).toEqual(['countries', 'key', 'name', 'position']);
  });

  test('a key a region already has is taken on the key: the region, its countries and the audit unchanged', async () => {
    const before = await regions();
    const countries = await countryMap();
    const entries = await regionEntries();
    expect(
      await refusalOf(
        asManager((client) =>
          addRegion(client, {
            key: 'east',
            name: { en: 'Example Renamed East' },
            position: 99,
            countries: ['ES', 'US'],
          }),
        ),
      ),
    ).toEqual({ code: 'taken', fields: ['key'] });
    expect(await regions()).toEqual(before);
    expect(await countryMap()).toEqual(countries);
    expect(await regionEntries()).toEqual(entries);
    expect(countries['RO']).toBe(seededRegion('east'));
  });

  test('two concurrent adds of one key: one is added, the other is taken, whichever read first', async () => {
    const input = {
      key: 'example-south',
      name: { en: 'Example South' },
      position: 6,
      countries: ['PT'],
    };
    const entries = (await regionEntries()).length;
    let inserted: () => void = () => undefined;
    let release: () => void = () => undefined;
    const firstInserted = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });

    // The first adds the region and holds its transaction open; the second reads no such key, as the
    // first has not committed, and its insert waits on the unique index until the first commits.
    const first = asManager(async (client) => {
      const added = await addRegion(client, input);
      inserted();
      await released;
      return added;
    });
    // A first add that fails ends the wait instead of leaving it to the test's timeout.
    await Promise.race([firstInserted, first.then(() => undefined)]);
    const second = refusalOf(asManager((client) => addRegion(client, input)));
    await untilSomeoneWaits();
    release();

    const added = await first;
    expect(await second).toEqual({ code: 'taken', fields: ['key'] });
    expect((await regions()).filter((each) => each.key === 'example-south')).toEqual([added]);
    expect(await regionEntries()).toHaveLength(entries + 1);
  });

  test('two adds of one key started together: exactly one is added', async () => {
    const input = { key: 'example-west', name: { en: 'Example West' }, position: 7, countries: [] };
    const results = await Promise.allSettled([
      asManager((client) => addRegion(client, input)),
      asManager((client) => addRegion(client, input)),
    ]);
    const added = results.filter((result) => result.status === 'fulfilled');
    const refused = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason as unknown] : [],
    );
    expect(added).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(SeasonError);
    expect(refused[0]).toMatchObject({ code: 'taken', fields: ['key'] });
    expect((await regions()).filter((each) => each.key === 'example-west')).toHaveLength(1);
  });

  test('is not_allowed without seasons.manage for the organisation, and writes nothing', async () => {
    const entries = await regionEntries();
    const season = SEED_SEASONS[0]?.id ?? '';
    expect(
      await refusalOf(
        inContext(seasonManager(sam, [season]), (client) =>
          addRegion(client, {
            key: 'example-sam',
            name: { en: 'Example Sam' },
            position: 9,
            countries: [],
          }),
        ),
      ),
    ).toEqual({ code: 'not_allowed' });
    expect((await regions()).some((each) => each.key === 'example-sam')).toBe(false);
    expect(await regionEntries()).toEqual(entries);
  });

  test('refuses an input its schema refuses as invalid, before anything is written', async () => {
    const entries = await regionEntries();
    expect(
      await refusalOf(
        asManager((client) =>
          addRegion(client, {
            key: 'Not A Key',
            name: { en: 'Example' },
            position: 1,
            countries: [],
          }),
        ),
      ),
    ).toMatchObject({ code: 'invalid', fields: ['key'] });
    expect(await regionEntries()).toEqual(entries);
  });
});
