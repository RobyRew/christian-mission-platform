/**
 * Acceptance test 13 of docs/slices/P1-15.md, part 1 (decision 7, "packages/season"): `saveRegion` under a
 * context made for `seasons.manage` for the organisation inserts a region, updates it by its key, moves a
 * named country to it while leaving the countries it does not name where they are, and writes one audit
 * entry per call naming the fields changed; under a context without that permission it is `not_allowed`.
 * Written from the contract alone, as `app_rw`, on a seeded database of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import { listRegions, type Region, saveRegion } from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let ana: string;
let sam: string;
let east: string;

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
  east = seededRegion('east');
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

async function refusalOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof SeasonError)) throw error;
    return error.code;
  }
  throw new Error('the work was not refused');
}

interface Entry {
  action: string;
  entity: string;
  entity_id: string | null;
  actor_person: string | null;
  fields: string[];
}

async function entriesOf(region: string): Promise<Entry[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<Entry>(
      `select action, entity, entity_id, actor_person, fields from audit_event
        where action = 'region.save' and entity_id = $1 order by id`,
      [region],
    );
    return result.rows;
  });
}

async function allRegionEntries(): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from audit_event where action = 'region.save'`,
    );
    return result.rows[0]?.count ?? -1;
  });
}

async function countriesOf(region: string): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ country: string }>(
      'select country from country_region where region_id = $1 order by country',
      [region],
    );
    return result.rows.map((row) => row.country);
  });
}

async function regionByKey(key: string): Promise<Region | undefined> {
  const regions = await asManager((client) => listRegions(client));
  return regions.find((each) => each.key === key);
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

describe('acceptance 13: saveRegion under seasons.manage for the organisation', () => {
  let north: Region;

  test('inserts a region with its countries and one audit entry naming the person', async () => {
    north = await asManager((client) =>
      saveRegion(client, {
        key: 'north',
        name: { en: 'North', ro: 'Nord', es: 'Norte' },
        position: 5,
        countries: ['FR', 'DE'],
      }),
    );

    expect(north).toMatchObject({
      key: 'north',
      name: { en: 'North', ro: 'Nord', es: 'Norte' },
      position: 5,
    });
    expect(sorted(north.countries)).toEqual(['DE', 'FR']);
    expect(await countriesOf(north.id)).toEqual(['DE', 'FR']);
    expect(await regionByKey('north')).toEqual(north);

    const entries = await entriesOf(north.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'region.save',
      entity: 'region',
      entity_id: north.id,
      actor_person: ana,
    });
    // Ruling 28: an insert names every field it wrote, the key included, and nothing else.
    expect(sorted(entries[0]?.fields ?? [])).toEqual(['countries', 'key', 'name', 'position']);
  });

  test('updates the region by its key, moves a named country and leaves an unnamed one', async () => {
    expect(await countriesOf(east)).toEqual(['MD', 'RO']);

    const updated = await asManager((client) =>
      saveRegion(client, {
        key: 'north',
        name: { en: 'Far North', ro: 'Nordul îndepărtat', es: 'Extremo norte' },
        position: 6,
        countries: ['DE', 'RO'],
      }),
    );

    // The same row: updated by its key, not inserted again.
    expect(updated.id).toBe(north.id);
    expect(updated).toMatchObject({
      key: 'north',
      name: { en: 'Far North', ro: 'Nordul îndepărtat', es: 'Extremo norte' },
      position: 6,
    });
    // RO moved from the seed's East; FR, which this call does not name, stays where it was.
    expect(await countriesOf(north.id)).toEqual(['DE', 'FR', 'RO']);
    expect(sorted(updated.countries)).toEqual(['DE', 'FR', 'RO']);
    expect(await countriesOf(east)).toEqual(['MD']);

    const regions = await asManager((client) => listRegions(client));
    expect(regions.filter((each) => each.key === 'north')).toHaveLength(1);

    const entries = await entriesOf(north.id);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ action: 'region.save', actor_person: ana });
    expect(sorted(entries[1]?.fields ?? [])).toEqual(['countries', 'name', 'position']);
  });

  test('names only the field that changed', async () => {
    await asManager((client) =>
      saveRegion(client, {
        key: 'north',
        name: { en: 'Far North', ro: 'Nordul îndepărtat', es: 'Extremo norte' },
        position: 7,
        countries: [],
      }),
    );

    const entries = await entriesOf(north.id);
    expect(entries).toHaveLength(3);
    expect(entries[2]?.fields).toEqual(['position']);
    // No country named: none moved and none removed.
    expect(await countriesOf(north.id)).toEqual(['DE', 'FR', 'RO']);
  });

  test('refuses an unknown country code as invalid and changes nothing', async () => {
    const before = await allRegionEntries();
    expect(
      await refusalOf(
        asManager((client) =>
          saveRegion(client, {
            key: 'north',
            name: { en: 'Changed' },
            position: 8,
            countries: ['ZZ'],
          }),
        ),
      ),
    ).toBe('invalid');
    expect(await allRegionEntries()).toBe(before);
    expect((await regionByKey('north'))?.position).toBe(7);
  });
});

describe('acceptance 13: saveRegion under a context without seasons.manage for the organisation', () => {
  test('is not_allowed for a Coordinator of one season, and writes nothing', async () => {
    const before = await allRegionEntries();
    const season = SEED_SEASONS[0]?.id ?? '';
    expect(
      await refusalOf(
        inContext(seasonManager(sam, [season]), (client) =>
          saveRegion(client, {
            key: 'south',
            name: { en: 'South', ro: 'Sud', es: 'Sur' },
            position: 9,
            countries: ['ES'],
          }),
        ),
      ),
    ).toBe('not_allowed');

    expect(await regionByKey('south')).toBeUndefined();
    expect(await countriesOf(seededRegion('west'))).toEqual(['ES']);
    expect(await allRegionEntries()).toBe(before);
  });

  test('is not_allowed for an update of an existing region, which stays as it was', async () => {
    const season = SEED_SEASONS[0]?.id ?? '';
    expect(
      await refusalOf(
        inContext(seasonManager(sam, [season]), (client) =>
          saveRegion(client, {
            key: 'east',
            name: { en: 'Renamed' },
            position: 0,
            countries: ['US'],
          }),
        ),
      ),
    ).toBe('not_allowed');

    const eastNow = await regionByKey('east');
    expect(eastNow?.name).toEqual({ en: 'East', ro: 'Est', es: 'Este' });
    expect(await countriesOf(seededRegion('americas'))).toEqual(['CA', 'US']);
  });
});
