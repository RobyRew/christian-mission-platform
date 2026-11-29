/**
 * Added by the lead after the mutation checks of part 1 (docs/slices/P1-01.md, decisions 3, 5, 11 and 17):
 * the store's writes that the acceptance tests reach only through other functions — the auto-advance
 * switch, the costs and the words of a state — and the reads that answer them. Each runs as `app_rw` inside
 * a context made for `seasons.manage`, on a seeded database of its own.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_REGIONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import {
  createSeason,
  getSeason,
  history,
  listCosts,
  listRegions,
  listWords,
  type Season,
  setAutoAdvance,
  setCost,
  setWords,
} from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let ana: string;
let slugCount = 0;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  ana = seeded('Ana');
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

/** A new draft season with no dates, as the store creates it. */
async function newSeason(): Promise<Season> {
  slugCount += 1;
  return asManager((client) =>
    createSeason(client, {
      slug: `written-season-${String(slugCount)}`,
      name: { en: 'Written Season' },
      kind: 'mission',
      timeZone: 'Europe/Bucharest',
      registrationOpensOn: null,
      registrationClosesOn: null,
      trainingDay: null,
      startsOn: null,
      endsOn: null,
      evaluationDay: null,
      startHour: null,
      trainingVenue: null,
      trainingAddress: null,
      trainingHour: null,
    }),
  );
}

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

interface Entry {
  action: string;
  entity: string;
  fields: string[];
}

async function entriesOf(season: string, action: string): Promise<Entry[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<Entry>(
      `select action, entity, fields from audit_event
        where entity_id = $1 and action = $2 order by id`,
      [season, action],
    );
    return result.rows;
  });
}

async function versionOf(season: string): Promise<number> {
  const found = await asManager((client) => getSeason(client, season));
  if (found === null) throw new Error('the season is gone');
  return found.version;
}

async function costRowsOf(season: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: string }>(
      'select count(*) as count from season_cost where season_id = $1',
      [season],
    );
    return Number(result.rows[0]?.count);
  });
}

describe('setAutoAdvance', () => {
  test('switches it off against the version read, raises the version and names the field', async () => {
    const season = await newSeason();
    expect(season.autoAdvance).toBe(true);
    const after = await asManager((client) =>
      setAutoAdvance(client, { id: season.id, on: false, expected: season.version }),
    );
    expect(after.autoAdvance).toBe(false);
    expect(after.version).toBe(season.version + 1);
    expect(await entriesOf(season.id, 'season.set_auto_advance')).toEqual([
      { action: 'season.set_auto_advance', entity: 'season', fields: ['auto_advance'] },
    ]);
  });

  test('names no field when the value does not change', async () => {
    const season = await newSeason();
    await asManager((client) =>
      setAutoAdvance(client, { id: season.id, on: true, expected: season.version }),
    );
    expect(await entriesOf(season.id, 'season.set_auto_advance')).toEqual([
      { action: 'season.set_auto_advance', entity: 'season', fields: [] },
    ]);
  });

  test('refuses a version read before and changes nothing', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setAutoAdvance(client, { id: season.id, on: false, expected: season.version + 1 }),
        ),
      ),
    ).toEqual({ code: 'stale' });
    const kept = await asManager((client) => getSeason(client, season.id));
    expect([kept?.autoAdvance, kept?.version]).toEqual([true, season.version]);
  });

  test('refuses a value that is not a boolean', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setAutoAdvance(client, {
            id: season.id,
            on: 'no' as unknown as boolean,
            expected: season.version,
          }),
        ),
      ),
    ).toEqual({ code: 'invalid', fields: ['auto_advance'] });
  });

  test('refuses a context made for another season', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        inContext(seasonManager(ana, [randomUUID()]), (client) =>
          setAutoAdvance(client, { id: season.id, on: false, expected: season.version }),
        ),
      ),
    ).toEqual({ code: 'not_allowed' });
    expect(await versionOf(season.id)).toBe(season.version);
  });
});

describe('setCost and listCosts', () => {
  test('writes an amount with its currency, read back in minor units by the region key', async () => {
    const season = await newSeason();
    const after = await asManager((client) =>
      setCost(client, {
        season: season.id,
        region: 'americas',
        amountMinor: 30000,
        currency: 'USD',
        note: null,
        expected: season.version,
      }),
    );
    expect(after.version).toBe(season.version + 1);
    const costs = await asManager((client) => listCosts(client, season.id));
    expect(
      costs.map(({ region, amountMinor, currency, note }) => [region, amountMinor, currency, note]),
    ).toEqual([['americas', 30000, 'USD', null]]);
    expect(costs[0]?.regionName).toEqual(
      SEED_REGIONS.find((region) => region.key === 'americas')?.name,
    );
    expect(await entriesOf(season.id, 'season_cost.set')).toEqual([
      { action: 'season_cost.set', entity: 'season_cost', fields: ['amount_minor', 'currency'] },
    ]);
  });

  test('changes a note alone and names only the note', async () => {
    const season = await newSeason();
    const first = await asManager((client) =>
      setCost(client, {
        season: season.id,
        region: 'west',
        amountMinor: 10000,
        currency: 'EUR',
        note: null,
        expected: season.version,
      }),
    );
    await asManager((client) =>
      setCost(client, {
        season: season.id,
        region: 'west',
        amountMinor: 10000,
        currency: 'EUR',
        note: { en: 'Meals included' },
        expected: first.version,
      }),
    );
    expect((await entriesOf(season.id, 'season_cost.set')).map((entry) => entry.fields)).toEqual([
      ['amount_minor', 'currency'],
      ['note'],
    ]);
    const [cost] = await asManager((client) => listCosts(client, season.id));
    expect(cost?.note).toEqual({ en: 'Meals included' });
  });

  test('takes a note without an amount (a voluntary contribution, A-08)', async () => {
    const season = await newSeason();
    await asManager((client) =>
      setCost(client, {
        season: season.id,
        region: 'east',
        amountMinor: null,
        currency: null,
        note: { en: 'A voluntary contribution' },
        expected: season.version,
      }),
    );
    const [cost] = await asManager((client) => listCosts(client, season.id));
    expect([cost?.amountMinor, cost?.currency, cost?.note]).toEqual([
      null,
      null,
      { en: 'A voluntary contribution' },
    ]);
  });

  const refused: [
    string,
    Partial<Parameters<typeof setCost>[1]>,
    { code: string; fields?: string[] },
  ][] = [
    [
      'an amount without a currency',
      { amountMinor: 100, currency: null },
      { code: 'invalid', fields: ['amount_minor', 'currency'] },
    ],
    [
      'a currency without an amount',
      { amountMinor: null, currency: 'EUR' },
      { code: 'invalid', fields: ['amount_minor', 'currency'] },
    ],
    [
      'neither an amount nor a note',
      { amountMinor: null, currency: null, note: null },
      { code: 'invalid', fields: ['amount_minor', 'note'] },
    ],
    [
      'a negative amount',
      { amountMinor: -1, currency: 'EUR' },
      { code: 'invalid', fields: ['amount_minor'] },
    ],
    [
      'an amount that is not whole',
      { amountMinor: 10.5, currency: 'EUR' },
      { code: 'invalid', fields: ['amount_minor'] },
    ],
    [
      'a currency the platform does not know',
      { amountMinor: 100, currency: 'ABC' },
      { code: 'invalid', fields: ['currency'] },
    ],
    [
      'a currency in small letters',
      { amountMinor: 100, currency: 'eur' },
      { code: 'invalid', fields: ['currency'] },
    ],
    [
      'a note over 120 code points',
      { amountMinor: null, currency: null, note: { en: 'n'.repeat(121) } },
      { code: 'invalid', fields: ['note'] },
    ],
    ['a region key out of form', { region: 'East!' }, { code: 'invalid', fields: ['region'] }],
    ['a region that does not exist', { region: 'mars' }, { code: 'not_found' }],
  ];

  test.each(refused)('refuses %s and writes nothing', async (_name, over, expected) => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setCost(client, {
            season: season.id,
            region: 'west',
            amountMinor: 100,
            currency: 'EUR',
            note: null,
            expected: season.version,
            ...over,
          }),
        ),
      ),
    ).toEqual(expected);
    expect(await costRowsOf(season.id)).toBe(0);
    expect(await versionOf(season.id)).toBe(season.version);
  });

  test('refuses a version read before and writes nothing', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setCost(client, {
            season: season.id,
            region: 'west',
            amountMinor: 100,
            currency: 'EUR',
            note: null,
            expected: season.version + 1,
          }),
        ),
      ),
    ).toEqual({ code: 'stale' });
    expect(await costRowsOf(season.id)).toBe(0);
  });

  test('refuses a context made for another season, and the cost it began to write is rolled back', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        inContext(seasonManager(ana, [randomUUID()]), (client) =>
          setCost(client, {
            season: season.id,
            region: 'west',
            amountMinor: 100,
            currency: 'EUR',
            note: null,
            expected: season.version,
          }),
        ),
      ),
    ).toEqual({ code: 'not_allowed' });
    expect(await costRowsOf(season.id)).toBe(0);
  });
});

describe('setWords and listWords', () => {
  test('writes the words of a public state, read back in the order of the states', async () => {
    const season = await newSeason();
    const first = await asManager((client) =>
      setWords(client, {
        season: season.id,
        state: 'thanks',
        headline: { en: 'Thank you' },
        sentence: null,
        expected: season.version,
      }),
    );
    const second = await asManager((client) =>
      setWords(client, {
        season: season.id,
        state: 'registration_open',
        headline: { en: 'Applications are open', ro: 'Înscrierile sunt deschise' },
        sentence: { en: 'Ten days in a village.' },
        expected: first.version,
      }),
    );
    expect(second.version).toBe(season.version + 2);
    expect(await asManager((client) => listWords(client, season.id))).toEqual([
      {
        state: 'registration_open',
        headline: { en: 'Applications are open', ro: 'Înscrierile sunt deschise' },
        sentence: { en: 'Ten days in a village.' },
      },
      { state: 'thanks', headline: { en: 'Thank you' }, sentence: null },
    ]);
    expect(
      (await entriesOf(season.id, 'season_state_text.set')).map((entry) => entry.fields),
    ).toEqual([['headline'], ['headline', 'sentence']]);
  });

  test('names no field when the words do not change, and only the sentence when it alone does', async () => {
    const season = await newSeason();
    const words = {
      season: season.id,
      state: 'announced' as const,
      headline: { en: 'Coming soon' },
    };
    const first = await asManager((client) =>
      setWords(client, { ...words, sentence: null, expected: season.version }),
    );
    const second = await asManager((client) =>
      setWords(client, { ...words, sentence: null, expected: first.version }),
    );
    await asManager((client) =>
      setWords(client, { ...words, sentence: { en: 'Dates below.' }, expected: second.version }),
    );
    expect(
      (await entriesOf(season.id, 'season_state_text.set')).map((entry) => entry.fields),
    ).toEqual([['headline'], [], ['sentence']]);
  });

  const refused: [string, Partial<Parameters<typeof setWords>[1]>, string[]][] = [
    ['the draft state', { state: 'draft' }, ['state']],
    ['the archived state', { state: 'archived' }, ['state']],
    ['a state that does not exist', { state: 'later' as never }, ['state']],
    ['a headline over 40 code points', { headline: { en: 'h'.repeat(41) } }, ['headline']],
    ['a headline without English', { headline: { ro: 'Bun venit' } as never }, ['headline']],
    ['a sentence over 120 code points', { sentence: { en: 's'.repeat(121) } }, ['sentence']],
  ];

  test.each(refused)('refuses %s and writes nothing', async (_name, over, fields) => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setWords(client, {
            season: season.id,
            state: 'announced',
            headline: { en: 'Coming soon' },
            sentence: null,
            expected: season.version,
            ...over,
          }),
        ),
      ),
    ).toEqual({ code: 'invalid', fields });
    expect(await asManager((client) => listWords(client, season.id))).toEqual([]);
    expect(await versionOf(season.id)).toBe(season.version);
  });

  test('refuses a version read before', async () => {
    const season = await newSeason();
    expect(
      await refusalOf(
        asManager((client) =>
          setWords(client, {
            season: season.id,
            state: 'announced',
            headline: { en: 'Coming soon' },
            sentence: null,
            expected: season.version + 1,
          }),
        ),
      ),
    ).toEqual({ code: 'stale' });
    expect(await asManager((client) => listWords(client, season.id))).toEqual([]);
  });
});

describe('listRegions and history', () => {
  test('lists the seed regions in their order, each with its countries', async () => {
    const regions = await asManager((client) => listRegions(client));
    expect(regions.map(({ key, countries }) => [key, countries])).toEqual([
      ['east', ['MD', 'RO']],
      ['west', ['ES']],
      ['americas', ['CA', 'US']],
    ]);
    expect(regions.map((region) => region.id)).toEqual(SEED_REGIONS.map((region) => region.id));
  });

  test('gives the changes of state newest first, made by a person', async () => {
    const season = await newSeason();
    await withClient(database.urls.app, async (client) => {
      await withContext(client, organisationManager(ana), async (inner) => {
        await inner.query(
          `update season set registration_opens_on = current_date + 10, registration_closes_on = current_date + 20,
                             starts_on = current_date + 30, ends_on = current_date + 40,
                             version = version + 1 where id = $1`,
          [season.id],
        );
      });
      await withContext(client, organisationManager(ana), async (inner) => {
        await inner.query(
          `update season set state = 'announced', version = version + 1 where id = $1`,
          [season.id],
        );
      });
      await withContext(client, organisationManager(ana), async (inner) => {
        await inner.query(
          `update season set state = 'registration_open', version = version + 1 where id = $1`,
          [season.id],
        );
      });
    });
    const changes = await asManager((client) => history(client, season.id));
    expect(changes.map(({ from, to, automatic }) => [from, to, automatic])).toEqual([
      ['announced', 'registration_open', false],
      ['draft', 'announced', false],
    ]);
    expect(changes.every((change) => change.at instanceof Date)).toBe(true);
  });
});
