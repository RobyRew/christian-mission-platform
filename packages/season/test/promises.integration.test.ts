/**
 * What a season promises, and its ages, in the database (docs/slices/P1-22.md, P-297, `0088_season_promises.sql`):
 * the days and the stated age are the season's and are read by the public site; the lowest age is read and written
 * under `seasons.manage` alone, and everyone else may only ask whether the season takes a birth date. The ages are
 * made up for the test, on a seeded database of the file's own.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { cloneSeason } from '../src/clone.ts';
import { SeasonError } from '../src/errors.ts';
import type { AgesInput, SeasonInput } from '../src/input.ts';
import { readPublicSeasons } from '../src/public.ts';
import {
  createSeason,
  getSeason,
  readLowestAge,
  type Season,
  setAges,
  updateSeason,
} from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

const SEASON = SEED_SEASONS.find((season) => season.featured)?.id ?? '';
const OTHER = SEED_SEASONS.find((season) => !season.featured)?.id ?? '';
const DIRECTOR = SEED_PEOPLE.find((person) => person.givenName === 'Dan')?.id ?? '';
/** Made up, and far from any real one. */
const STATED = 40;
const LOWEST = 38;

let database: MigratedDatabase;

function under<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext<T, Client>(client, context, work));
}

function asManager<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return under(organisationManager(DIRECTOR), work);
}

/** A person who applies: their own rows and nothing of staff. */
function applicant(person = DIRECTOR): Context {
  return {
    actor: {
      person,
      purpose: 'applications.own',
      permissions: ['applications.own'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

async function current(id = SEASON): Promise<Season> {
  const season = await asManager((client) => getSeason(client, id));
  if (season === null) throw new Error('There is no such season');
  return season;
}

async function set(input: AgesInput, id = SEASON): Promise<Season> {
  const { version } = await current(id);
  return asManager((client) => setAges(client, { id, input, expected: version }));
}

const lowest = (context: Context, id = SEASON): Promise<number | null> =>
  under(context, (client) => readLowestAge(client, id));

function takes(born: string, context: Context = applicant(), id = SEASON): Promise<boolean> {
  return under(context, async (client) => {
    const { rows } = await client.query<{ takes: boolean }>(
      'select season_takes_age($1, $2::date) as takes',
      [id, born],
    );
    return rows[0]?.takes ?? false;
  });
}

/** The birth date of someone who has `years` full years on `day`, and one of a day less. */
function bornFor(day: string, years: number): { full: string; short: string } {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCFullYear(at.getUTCFullYear() - years);
  const full = at.toISOString().slice(0, 10);
  at.setUTCDate(at.getUTCDate() + 1);
  return { full, short: at.toISOString().slice(0, 10) };
}

async function refusal(work: Promise<unknown>): Promise<{ code: string; fields?: string[] }> {
  try {
    await work;
  } catch (error) {
    if (!(error instanceof SeasonError)) throw error;
    return {
      code: error.code,
      ...(error.fields === undefined ? {} : { fields: [...error.fields] }),
    };
  }
  throw new Error('The work was not refused');
}

/** What the audit trail holds of the last change of the season. */
async function lastChange(): Promise<unknown> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ row: unknown }>(
      `select to_jsonb(e) as row from audit_event e
        where entity_id = $1 order by id desc limit 1`,
      [SEASON],
    );
    return rows[0]?.row;
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await set({ statedAge: STATED, lowestAge: LOWEST });
});

describe('the ages', () => {
  test('are set, read back, changed and cleared, and the audit trail names the fields alone', async () => {
    await set({ statedAge: '', lowestAge: '' });
    expect((await current()).statedAge).toBeNull();
    expect(await lowest(organisationManager(DIRECTOR))).toBeNull();

    expect((await set({ statedAge: '40', lowestAge: '38' })).statedAge).toBe(STATED);
    expect(await lowest(organisationManager(DIRECTOR))).toBe(LOWEST);
    expect(await lastChange()).toMatchObject({
      action: 'season.set_ages',
      fields: ['stated_age', 'lowest_age'],
    });
    // The number of the lowest age is in no part of the record.
    const record = (await lastChange()) as Record<string, unknown>;
    expect(JSON.stringify(record['fields'])).not.toMatch(/\d/);

    await set({ statedAge: STATED, lowestAge: null });
    expect(await lowest(organisationManager(DIRECTOR))).toBeNull();
    expect(await lastChange()).toMatchObject({ fields: ['lowest_age'] });
  });

  test('are written against the version read, and the season is no newer for a refusal', async () => {
    const { version } = await current();
    const write = (input: AgesInput, expected: number) =>
      refusal(asManager((client) => setAges(client, { id: SEASON, input, expected })));
    expect(await write({ statedAge: STATED }, version - 1)).toEqual({ code: 'stale' });
    expect(await write({ lowestAge: LOWEST }, version)).toEqual({
      code: 'invalid',
      fields: ['stated_age'],
    });
    expect(await write({ statedAge: STATED, lowestAge: STATED + 1 }, version)).toEqual({
      code: 'invalid',
      fields: ['lowest_age'],
    });
    expect((await current()).version).toBe(version);
    expect(await lowest(organisationManager(DIRECTOR))).toBe(LOWEST);
  });

  test('the lowest is read and written under seasons.manage for that season alone', async () => {
    expect(await lowest(seasonManager(DIRECTOR, [SEASON]))).toBe(LOWEST);
    for (const context of [seasonManager(DIRECTOR, [OTHER]), applicant()]) {
      expect(await lowest(context)).toBeNull();
      const { rowCount } = await under(context, (client) =>
        client.query('update season_lowest_age set age = 1 where season_id = $1', [SEASON]),
      );
      expect(rowCount).toBe(0);
      await expect(
        under(context, (client) =>
          client.query('insert into season_lowest_age (season_id, age) values ($1, 1)', [SEASON]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    }
    expect(await lowest(organisationManager(DIRECTOR))).toBe(LOWEST);
  });

  test('the lowest is in no view and not on the season, and the site and the worker have no right to it', async () => {
    const { rows } = await withClient(database.urls.admin, (client) =>
      client.query<{ name: string }>(
        `select c.relname || '.' || a.attname as name
           from pg_attribute a join pg_class c on c.oid = a.attrelid
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'v', 'm') and a.attnum > 0
            and a.attname ~ 'lowest|min(imum)?_age'`,
      ),
    );
    expect(rows).toEqual([]);
    const views = await withClient(database.urls.admin, (client) =>
      client.query(
        `select viewname from pg_views where schemaname = 'public' and definition like '%lowest_age%'`,
      ),
    );
    expect(views.rows).toEqual([]);
    for (const url of [database.urls.web, database.urls.worker]) {
      await expect(
        withClient(url, (client) => client.query('select age from season_lowest_age')),
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        withClient(url, (client) =>
          client.query('select season_takes_age($1, current_date)', [SEASON]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });
});

describe('whether a season takes a birth date', () => {
  test('is counted in full years on its first day', async () => {
    const { startsOn } = await current();
    const { full, short } = bornFor(startsOn ?? '', LOWEST);
    expect(await takes(full)).toBe(true);
    expect(await takes(short)).toBe(false);
    // Between the two ages the season takes them, as it takes anybody.
    expect(await takes(bornFor(startsOn ?? '', STATED).short)).toBe(true);
  });

  test('is always yes without a lowest age, without a stated one, and without a first day', async () => {
    const child = '2020-01-01';
    expect(await takes(child)).toBe(false);
    await set({ statedAge: STATED, lowestAge: null });
    expect(await takes(child)).toBe(true);
    await set({ statedAge: null, lowestAge: null });
    expect(await takes(child)).toBe(true);
    // A lowest age left alone, as only a write by hand could leave it, refuses nobody: no sentence could name it.
    await withClient(database.urls.admin, (client) =>
      client.query('insert into season_lowest_age (season_id, age) values ($1, $2)', [
        SEASON,
        LOWEST,
      ]),
    );
    expect(await takes(child)).toBe(true);
    const bare = await asManager((client) =>
      createSeason(client, {
        slug: 'example-without-days',
        name: { en: 'Example without days' },
        kind: 'mission',
        timeZone: 'Europe/Madrid',
      }),
    );
    await set({ statedAge: STATED, lowestAge: LOWEST }, bare.id);
    expect(await takes(child, applicant(), bare.id)).toBe(true);
  });
});

describe('the days a season promises', () => {
  /** The season's input as its editor posts it, with other values for some fields. */
  function inputOf(season: Season, changes: Partial<SeasonInput>): SeasonInput {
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
      answersOn: season.answersOn,
      contributionDueOn: season.contributionDueOn,
      travelDueOn: season.travelDueOn,
      startHour: season.startHour,
      trainingVenue: season.trainingVenue,
      trainingAddress: season.trainingAddress,
      trainingHour: season.trainingHour,
      ...changes,
    };
  }

  test('are saved with the season and read by the public site, with the stated age and no other', async () => {
    const season = await current();
    const saved = await asManager((client) =>
      updateSeason(client, {
        id: SEASON,
        input: inputOf(season, { travelDueOn: season.startsOn, contributionDueOn: null }),
        expected: season.version,
      }),
    );
    expect(saved).toMatchObject({
      answersOn: season.answersOn,
      contributionDueOn: null,
      travelDueOn: season.startsOn,
      // The form of the dates leaves the ages as they are.
      statedAge: STATED,
    });
    const read = await withClient(database.urls.web, async (client) =>
      (await readPublicSeasons(client)).find((found) => found.id === SEASON),
    );
    expect(read).toMatchObject({
      answersOn: season.answersOn,
      contributionDueOn: null,
      travelDueOn: season.startsOn,
      statedAge: STATED,
    });
    expect(JSON.stringify(Object.keys(read ?? {}))).not.toMatch(/lowest/i);
    await asManager((client) =>
      updateSeason(client, { id: SEASON, input: inputOf(season, {}), expected: saved.version }),
    );
  });

  test('are refused by the table as by the store', async () => {
    const { startsOn, endsOn } = await current();
    const after = (day: string | null, days: number): string => {
      const at = new Date(`${day ?? ''}T00:00:00Z`);
      at.setUTCDate(at.getUTCDate() + days);
      return at.toISOString().slice(0, 10);
    };
    const cases: [string, string | number, string][] = [
      ['answers_on', '2000-01-01', 'season_answers_order'],
      ['answers_on', startsOn ?? '', 'season_answers_before_start'],
      ['contribution_due_on', after(endsOn, 1), 'season_contribution_due'],
      ['travel_due_on', after(startsOn, 1), 'season_travel_due'],
      ['stated_age', 0, 'season_stated_age'],
    ];
    for (const [column, value, constraint] of cases) {
      await expect(
        asManager((client) =>
          client.query(`update season set ${column} = $2, version = version + 1 where id = $1`, [
            SEASON,
            value,
          ]),
        ),
        constraint,
      ).rejects.toMatchObject({ constraint });
    }
  });
});

test('a clone moves the days with the years and keeps the two ages', async () => {
  const source = await current();
  const { season } = await asManager((client) =>
    cloneSeason(client, {
      input: {
        source: SEASON,
        slug: 'example-next-year',
        name: { en: 'Example next year' },
        years: 1,
      },
      personId: DIRECTOR,
    }),
  );
  const next = (day: string | null): string | null =>
    day === null ? null : `${String(Number(day.slice(0, 4)) + 1)}${day.slice(4)}`;
  expect(source.answersOn).not.toBeNull();
  expect(season).toMatchObject({
    answersOn: next(source.answersOn),
    contributionDueOn: next(source.contributionDueOn),
    travelDueOn: next(source.travelDueOn),
    statedAge: STATED,
  });
  expect(await lowest(organisationManager(DIRECTOR), season.id)).toBe(LOWEST);
});
