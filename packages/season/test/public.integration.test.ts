/**
 * Acceptance test 20 of docs/slices/P1-01.md, part 1 (decision 14, "The pieces", `public.ts`): what the
 * public site reads of the seasons, as `web_ro` and through the three views alone. The seasons are written
 * as the superuser, one in each state, so that the views are seen to hold the five public states and
 * neither a draft nor an archived season.
 */
import type { QueryResultRow } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient, type Client } from '../../db/src/client.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import {
  factsOf,
  type PublicSeason,
  readFeaturedSeason,
  readPublicSeasons,
  readRegions,
} from '../src/public.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const HASH = 'b'.repeat(64);

let database: MigratedDatabase;

/** The ids of the seasons written below, by slug. */
const ids = new Map<string, string>();
let heroAsset = '';

function idOf(slug: string): string {
  const id = ids.get(slug);
  if (id === undefined) throw new Error(`No season ${slug} was written`);
  return id;
}

async function one<T extends QueryResultRow>(
  client: Client,
  text: string,
  values: unknown[] = [],
): Promise<T> {
  const [row] = (await client.query<T>(text, values)).rows;
  if (row === undefined) throw new Error('The statement gave no row');
  return row;
}

/** Runs `work` on a connection as `web_ro`. */
function asWeb<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.web, work);
}

/** The SQLSTATE `promise` rejects with; the test fails when it resolves. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
      return error.code;
    }
    throw new Error('The statement failed without a SQLSTATE', { cause: error });
  }
  throw new Error('The statement passed');
}

interface SeasonRow {
  slug: string;
  state: string;
  featured?: boolean;
  timeZone?: string;
  opens?: string | null;
  closes?: string | null;
  training?: string | null;
  starts?: string | null;
  ends?: string | null;
  evaluation?: string | null;
  startHour?: string | null;
  trainingHour?: string | null;
  venue?: string | null;
  address?: string | null;
  hero?: boolean;
}

/** Writes a season as the superuser: the guard checks a new row's time zone only (ruling 8). */
async function writeSeason(client: Client, row: SeasonRow): Promise<void> {
  const written = await one<{ id: string }>(
    client,
    `insert into season (slug, name, kind, time_zone, featured, state, registration_opens_on,
                         registration_closes_on, training_day, starts_on, ends_on, evaluation_day,
                         start_hour, training_hour, training_venue, training_address, hero_asset_id, hero_alt)
     values ($1, $2::jsonb, 'mission', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)
     returning id`,
    [
      row.slug,
      JSON.stringify({ en: `Example ${row.slug}`, ro: `Exemplu ${row.slug}` }),
      row.timeZone ?? 'UTC',
      row.featured ?? false,
      row.state,
      row.opens ?? null,
      row.closes ?? null,
      row.training ?? null,
      row.starts ?? null,
      row.ends ?? null,
      row.evaluation ?? null,
      row.startHour ?? null,
      row.trainingHour ?? null,
      row.venue ?? null,
      row.address ?? null,
      row.hero === true ? heroAsset : null,
      row.hero === true ? JSON.stringify({ en: 'Children at an example camp' }) : null,
    ],
  );
  ids.set(row.slug, written.id);
}

const EAST_NAME = { en: 'Example East', ro: 'Estul Example' };
const WEST_NAME = { en: 'Example West' };
const AMERICAS_NAME = { en: 'Example Americas', es: 'Américas Example' };

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    heroAsset = (
      await one<{ id: string }>(
        client,
        `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
         values ('image', 'image/png', $1, 10, 1000, 500, 'ready',
           '[{"format":"avif","width":320,"height":160,"bytes":1000}]'::jsonb, now())
         returning id`,
        [HASH],
      )
    ).id;

    // Written out of the order of their positions, so that the reading is seen to order them.
    const regions = new Map<string, string>();
    for (const [key, name, position] of [
      ['americas', AMERICAS_NAME, 2],
      ['east', EAST_NAME, 0],
      ['west', WEST_NAME, 1],
    ] as const) {
      const region = await one<{ id: string }>(
        client,
        'insert into region (key, name, position) values ($1, $2::jsonb, $3) returning id',
        [key, JSON.stringify(name), position],
      );
      regions.set(key, region.id);
    }
    for (const [country, key] of [
      ['RO', 'east'],
      ['MD', 'east'],
      ['ES', 'west'],
    ] as const) {
      await client.query('insert into country_region (country, region_id) values ($1, $2)', [
        country,
        regions.get(key),
      ]);
    }

    await writeSeason(client, { slug: 'example-draft', state: 'draft' });
    await writeSeason(client, {
      slug: 'example-announced',
      state: 'announced',
      timeZone: 'America/New_York',
      opens: '2028-01-10',
      starts: '2028-07-01',
      ends: '2028-07-10',
      startHour: '18:30',
    });
    await writeSeason(client, {
      slug: 'example-open',
      state: 'registration_open',
      featured: true,
      timeZone: 'Europe/Bucharest',
      opens: '2027-01-01',
      closes: '2027-05-31',
      training: '2027-07-10',
      starts: '2027-08-02',
      ends: '2027-08-13',
      evaluation: '2027-08-28',
      trainingHour: '09:30',
      venue: 'Example Community Hall',
      address: '1 Example Street, Example Town',
      hero: true,
    });
    await writeSeason(client, {
      slug: 'example-preparation',
      state: 'preparation',
      opens: '2026-01-01',
      closes: '2026-04-30',
      starts: '2027-06-01',
      ends: '2027-06-10',
    });
    await writeSeason(client, {
      slug: 'example-mission',
      state: 'in_mission',
      opens: '2026-01-01',
      closes: '2026-02-01',
      starts: '2027-03-01',
      ends: '2027-03-10',
    });
    await writeSeason(client, {
      slug: 'example-thanks',
      state: 'thanks',
      opens: '2025-10-01',
      closes: '2026-03-01',
      starts: '2026-08-01',
      ends: '2026-08-10',
    });
    await writeSeason(client, { slug: 'example-archived', state: 'archived' });

    const cost = (slug: string, key: string, amount: number | null, note: unknown) =>
      client.query(
        `insert into season_cost (season_id, region_id, amount_minor, currency, note)
         values ($1, $2, $3, $4, $5::jsonb)`,
        [
          idOf(slug),
          regions.get(key),
          amount,
          amount === null ? null : 'USD',
          note === null ? null : JSON.stringify(note),
        ],
      );
    await cost('example-open', 'east', 30000, null);
    await cost('example-open', 'west', null, { en: 'A voluntary contribution' });
    await cost('example-draft', 'east', 100, null);
    await cost('example-archived', 'east', 200, null);

    const words = (slug: string, state: string, headline: unknown, sentence: unknown) =>
      client.query(
        `insert into season_state_text (season_id, state, headline, sentence)
         values ($1, $2, $3::jsonb, $4::jsonb)`,
        [
          idOf(slug),
          state,
          JSON.stringify(headline),
          sentence === null ? null : JSON.stringify(sentence),
        ],
      );
    await words(
      'example-open',
      'registration_open',
      { en: 'Applications are open', ro: 'Înscrierile sunt deschise' },
      { en: 'Join a team for ten days.' },
    );
    // The words of a state the season is not in: not what the season shows.
    await words('example-open', 'thanks', { en: 'Thank you for this summer' }, null);
    await words('example-thanks', 'thanks', { en: 'Thank you, example' }, null);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The season of `slug` among `seasons`; the test fails when it is not there. */
function find(seasons: readonly PublicSeason[], slug: string): PublicSeason {
  const season = seasons.find((candidate) => candidate.slug === slug);
  if (season === undefined) throw new Error(`The reading has no season ${slug}`);
  return season;
}

function byRegion<T extends { region: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((one, other) => (one.region < other.region ? -1 : 1));
}

describe('test 20: readPublicSeasons as web_ro', () => {
  test(
    'connects as web_ro',
    async () => {
      const role = await asWeb((client) =>
        one<{ name: string }>(client, 'select current_user as name'),
      );
      expect(role.name).toBe('web_ro');
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the seasons from announced to thanks, the featured one first and then by start, never a draft or an archived one',
    async () => {
      const seasons = await asWeb((client) => readPublicSeasons(client));

      expect(seasons.map((season) => season.slug)).toEqual([
        'example-open',
        'example-thanks',
        'example-mission',
        'example-preparation',
        'example-announced',
      ]);
      expect(seasons.map((season) => season.state)).toEqual([
        'registration_open',
        'thanks',
        'in_mission',
        'preparation',
        'announced',
      ]);
      const slugs = seasons.map((season) => season.slug);
      expect(slugs).not.toContain('example-draft');
      expect(slugs).not.toContain('example-archived');
    },
    LONG_TIMEOUT,
  );

  test(
    'gives a season its identity, its days as YYYY-MM-DD, its hours as HH:MM, its training and its hero',
    async () => {
      const season = find(await asWeb((client) => readPublicSeasons(client)), 'example-open');

      expect(season).toMatchObject({
        id: idOf('example-open'),
        slug: 'example-open',
        name: { en: 'Example example-open', ro: 'Exemplu example-open' },
        kind: 'mission',
        state: 'registration_open',
        featured: true,
        timeZone: 'Europe/Bucharest',
        registrationOpensOn: '2027-01-01',
        registrationClosesOn: '2027-05-31',
        trainingDay: '2027-07-10',
        startsOn: '2027-08-02',
        endsOn: '2027-08-13',
        evaluationDay: '2027-08-28',
        answersOn: null,
        contributionDueOn: null,
        travelDueOn: null,
        statedAge: null,
        startHour: null,
        trainingHour: '09:30',
        trainingVenue: 'Example Community Hall',
        trainingAddress: '1 Example Street, Example Town',
        hero: { asset: heroAsset, alt: { en: 'Children at an example camp' } },
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'gives starts_at as the start day at 10:00 in the zone when no hour is given, and at the hour given otherwise',
    async () => {
      const seasons = await asWeb((client) => readPublicSeasons(client));
      const open = find(seasons, 'example-open');
      const announced = find(seasons, 'example-announced');

      expect(open.startsAt).toBeInstanceOf(Date);
      // 10:00 in Bucharest in August (UTC+3).
      expect(open.startsAt?.toISOString()).toBe('2027-08-02T07:00:00.000Z');
      expect(announced.startHour).toBe('18:30');
      // 18:30 in New York in July (UTC-4).
      expect(announced.startsAt?.toISOString()).toBe('2028-07-01T22:30:00.000Z');
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the words of the state the season is in, and none for a state without words',
    async () => {
      const seasons = await asWeb((client) => readPublicSeasons(client));

      expect(find(seasons, 'example-open').words).toEqual({
        headline: { en: 'Applications are open', ro: 'Înscrierile sunt deschise' },
        sentence: { en: 'Join a team for ten days.' },
      });
      expect(find(seasons, 'example-thanks').words).toEqual({
        headline: { en: 'Thank you, example' },
        sentence: null,
      });
      expect(find(seasons, 'example-mission').words).toBeNull();
      expect(find(seasons, 'example-mission').hero).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the costs of a season with the region key and name: an amount in minor units, or a note alone',
    async () => {
      const seasons = await asWeb((client) => readPublicSeasons(client));

      expect(byRegion(find(seasons, 'example-open').costs)).toEqual([
        { region: 'east', regionName: EAST_NAME, amountMinor: 30000, currency: 'USD', note: null },
        {
          region: 'west',
          regionName: WEST_NAME,
          amountMinor: null,
          currency: null,
          note: { en: 'A voluntary contribution' },
        },
      ]);
      expect(find(seasons, 'example-thanks').costs).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('test 20: the other readings of public.ts', () => {
  test(
    'readFeaturedSeason gives the featured season',
    async () => {
      const featured = await asWeb((client) => readFeaturedSeason(client));

      expect(featured?.slug).toBe('example-open');
      expect(featured?.featured).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'readRegions gives each region with its name and countries, in the order of their positions',
    async () => {
      const regions = await asWeb((client) => readRegions(client));

      expect(regions.map(({ key, name, countries }) => ({ key, name, countries }))).toEqual([
        { key: 'east', name: EAST_NAME, countries: ['MD', 'RO'] },
        { key: 'west', name: WEST_NAME, countries: ['ES'] },
        { key: 'americas', name: AMERICAS_NAME, countries: [] },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'factsOf gives the facts of a public season for the variables, without contacts',
    async () => {
      const season = find(await asWeb((client) => readPublicSeasons(client)), 'example-open');
      const facts = factsOf(season);

      expect(facts).toMatchObject({
        name: { en: 'Example example-open', ro: 'Exemplu example-open' },
        registrationOpensOn: '2027-01-01',
        registrationClosesOn: '2027-05-31',
        trainingDay: '2027-07-10',
        startsOn: '2027-08-02',
        endsOn: '2027-08-13',
        evaluationDay: '2027-08-28',
        answersOn: null,
        contributionDueOn: null,
        travelDueOn: null,
        statedAge: null,
        startHour: null,
        trainingHour: '09:30',
        trainingVenue: 'Example Community Hall',
        trainingAddress: '1 Example Street, Example Town',
      });
      expect(byRegion(facts.costs)).toEqual([
        { region: 'east', amountMinor: 30000, currency: 'USD', note: null },
        {
          region: 'west',
          amountMinor: null,
          currency: null,
          note: { en: 'A voluntary contribution' },
        },
      ]);
      expect(facts.contacts).toBeUndefined();
    },
    LONG_TIMEOUT,
  );
});

describe('test 20: what web_ro may read', () => {
  for (const table of [
    'season',
    'season_cost',
    'season_region_contact',
    'season_transition',
    'region',
  ]) {
    test(
      `cannot select ${table}`,
      async () => {
        expect(
          await asWeb((client) => codeOf(client.query(`select * from ${table} limit 1`))),
        ).toBe(INSUFFICIENT_PRIVILEGE);
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'reads the three views, which hold no draft and no archived season, nor their costs',
    async () => {
      const found = await asWeb(async (client) => ({
        seasons: (await client.query<{ id: string }>('select id from season_public')).rows,
        costs: (
          await client.query<{ season_id: string }>('select season_id from season_cost_public')
        ).rows,
        regions: (await client.query<{ key: string }>('select key from region_public')).rows,
      }));
      const hidden = [idOf('example-draft'), idOf('example-archived')];

      expect(found.seasons).toHaveLength(5);
      expect(found.costs).toHaveLength(2);
      expect(found.regions).toHaveLength(3);
      for (const id of hidden) {
        expect(found.seasons.map((row) => row.id)).not.toContain(id);
        expect(found.costs.map((row) => row.season_id)).not.toContain(id);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'finds in season_public exactly the columns of decision 14',
    async () => {
      const columns = await withClient(database.urls.admin, async (client) => {
        const found = await client.query<{ name: string }>(
          `select column_name as name from information_schema.columns
            where table_schema = 'public' and table_name = 'season_public'`,
        );
        return found.rows.map((row) => row.name).sort();
      });

      expect(columns).toEqual(
        [
          'id',
          'slug',
          'name',
          'kind',
          'state',
          'featured',
          'time_zone',
          'registration_opens_on',
          'registration_closes_on',
          'training_day',
          'starts_on',
          'ends_on',
          'evaluation_day',
          'training_venue',
          'training_address',
          'training_hour',
          'start_hour',
          'starts_at',
          'hero_asset_id',
          'hero_alt',
          'headline',
          'sentence',
          // docs/slices/P1-21.md, "The season's place".
          'place',
          // docs/slices/P1-22.md, P-297: what a season promises, and the age it states.
          'answers_on',
          'contribution_due_on',
          'travel_due_on',
          'stated_age',
        ].sort(),
      );
      // The lowest age is a staff value: the public view has no column for it.
      expect(columns.filter((name) => name.includes('lowest'))).toEqual([]);
      expect(columns).not.toContain('auto_advance');
      expect(columns).not.toContain('version');
    },
    LONG_TIMEOUT,
  );
});

describe('test 20: no featured season', () => {
  test(
    'readFeaturedSeason gives null, and readPublicSeasons orders by start alone',
    async () => {
      // The guard refuses a change of a season outside a context; the superuser sets it aside for this one
      // statement, as no service role could.
      await withClient(database.urls.admin, async (client) => {
        await client.query('begin');
        await client.query('alter table season disable trigger season_guard');
        await client.query('update season set featured = false where id = $1', [
          idOf('example-open'),
        ]);
        await client.query('alter table season enable always trigger season_guard');
        await client.query('commit');
      });

      expect(await asWeb((client) => readFeaturedSeason(client))).toBeNull();
      const seasons = await asWeb((client) => readPublicSeasons(client));
      expect(seasons.map((season) => season.slug)).toEqual([
        'example-thanks',
        'example-mission',
        'example-preparation',
        'example-open',
        'example-announced',
      ]);
      expect(seasons.every((season) => !season.featured)).toBe(true);
    },
    LONG_TIMEOUT,
  );
});
