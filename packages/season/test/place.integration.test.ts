/**
 * docs/slices/P1-21.md, "The season's place": an optional text in English, Romanian and Spanish of at most 60
 * characters, written by the store as the season's other fields are, read by the public site and copied by a clone.
 * Each write runs as `app_rw` inside a context made for `seasons.manage`, on a seeded database of the file's own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { cloneSeason } from '../src/clone.ts';
import { SeasonError } from '../src/errors.ts';
import type { SeasonInput } from '../src/input.ts';
import { readPublicSeasons } from '../src/public.ts';
import { createSeason, getSeason, type Season, updateSeason } from '../src/store.ts';
import { organisationManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = SEED_SEASONS.find((season) => season.featured)?.id ?? '';
const DIRECTOR = SEED_PEOPLE.find((person) => person.givenName === 'Dan')?.id ?? '';
const VALLEY = { en: 'Example Valley', ro: 'Valea Exemplu', es: 'Valle Ejemplo' };

let database: MigratedDatabase;

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) =>
    withContext<T, Client>(client, organisationManager(DIRECTOR), work),
  );
}

async function current(id = SEASON): Promise<Season> {
  const season = await asManager((client) => getSeason(client, id));
  if (season === null) throw new Error('There is no such season');
  return season;
}

/** The season's input as its editor posts it, with other values for some fields. */
function inputOf(season: Season, changes: Partial<SeasonInput> = {}): SeasonInput {
  return {
    slug: season.slug,
    name: season.name,
    place: season.place,
    kind: 'mission',
    timeZone: season.timeZone,
    registrationOpensOn: season.registrationOpensOn,
    registrationClosesOn: season.registrationClosesOn,
    trainingDay: season.trainingDay,
    startsOn: season.startsOn,
    endsOn: season.endsOn,
    evaluationDay: season.evaluationDay,
    startHour: season.startHour,
    trainingVenue: season.trainingVenue,
    trainingAddress: season.trainingAddress,
    trainingHour: season.trainingHour,
    ...changes,
  };
}

async function save(input: SeasonInput): Promise<Season> {
  const { version } = await current();
  return asManager((client) => updateSeason(client, { id: SEASON, input, expected: version }));
}

async function setPlace(place: SeasonInput['place']): Promise<Season> {
  return save(inputOf(await current(), { place }));
}

/** The fields of the last change of the season the audit trail holds. */
async function lastFields(): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ fields: string[] }>(
      'select fields from audit_event where entity_id = $1 order by id desc limit 1',
      [SEASON],
    );
    return rows[0]?.fields ?? [];
  });
}

async function faultsOf(work: Promise<unknown>): Promise<string[] | undefined> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof SeasonError) || error.code !== 'invalid') throw error;
    return error.fields;
  }
  throw new Error('The work was not refused');
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the place of a season', () => {
  test('is written, read back, changed and cleared, and the audit trail names the field alone', async () => {
    expect((await setPlace(null)).place).toBeNull();
    expect((await setPlace(VALLEY)).place).toEqual(VALLEY);
    expect((await current()).place).toEqual(VALLEY);
    expect(await lastFields()).toEqual(['place']);
    // The same words given in another order of languages are no change.
    await setPlace({ es: VALLEY.es, ro: VALLEY.ro, en: VALLEY.en });
    expect(await lastFields()).toEqual([]);
    expect((await setPlace({ en: 'Example Valley' })).place).toEqual({ en: 'Example Valley' });
    expect(await lastFields()).toEqual(['place']);
    expect((await setPlace(null)).place).toBeNull();
    expect(await lastFields()).toEqual(['place']);
  });

  test('is none when the input has no such field, as a post made before there was one', async () => {
    const { place, ...before } = inputOf(await current());
    expect(place).toBeNull();
    expect((await save(before)).place).toBeNull();
    const made = await asManager((client) =>
      createSeason(client, { ...before, slug: 'example-without-place' }),
    );
    expect(made.place).toBeNull();
  });

  test('takes 60 characters in each language, English among them, and names the field at fault', async () => {
    const most = 'a'.repeat(60);
    expect((await setPlace({ en: most, ro: most, es: most })).place?.en).toBe(most);
    expect(await faultsOf(setPlace({ en: `${most}a` }))).toEqual(['place']);
    expect(await faultsOf(setPlace({ en: 'Example Valley', ro: `${most}a` }))).toEqual(['place']);
    expect(await faultsOf(setPlace({ ro: 'Valea Exemplu' } as never))).toEqual(['place']);
    expect((await current()).place?.en).toBe(most);
  });

  test('is refused by the table as by the store', async () => {
    const write = (place: unknown): Promise<unknown> =>
      asManager((client) =>
        client.query('update season set place = $2::jsonb, version = version + 1 where id = $1', [
          SEASON,
          JSON.stringify(place),
        ]),
      );
    for (const place of [{ en: 'a'.repeat(61) }, { ro: 'Valea Exemplu' }, 'Example Valley']) {
      await expect(write(place), JSON.stringify(place)).rejects.toMatchObject({
        constraint: 'season_place',
      });
    }
  });

  test('is what the public site reads', async () => {
    await setPlace(VALLEY);
    const read = () =>
      withClient(database.urls.web, async (client) =>
        (await readPublicSeasons(client)).find((season) => season.id === SEASON),
      );
    expect((await read())?.place).toEqual(VALLEY);
    await setPlace(null);
    expect((await read())?.place).toBeNull();
  });

  test('goes with a clone, whose pictures start with no photograph', async () => {
    const source = await setPlace(VALLEY);
    // The guard asks whether a photograph may be chosen in the store's own test; the choice is made here by hand.
    await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into media_asset (kind, content_type, hash, byte_size)
         values ('image', 'image/png', repeat('a', 64), 10) returning id`,
      );
      await client.query(
        'insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)',
        [SEASON, rows[0]?.id],
      );
    });
    const { season } = await asManager((client) =>
      cloneSeason(client, {
        input: {
          source: source.id,
          slug: 'example-next-year',
          name: { en: 'Example next year' },
          years: 1,
        },
        personId: DIRECTOR,
      }),
    );
    expect(season.place).toEqual(VALLEY);
    const chosen = await withClient(database.urls.admin, (client) =>
      client.query('select season_id::text as season from season_photo'),
    );
    expect(chosen.rows).toEqual([{ season: SEASON }]);
  });
});
