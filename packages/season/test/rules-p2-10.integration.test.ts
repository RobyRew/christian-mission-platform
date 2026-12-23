/**
 * Rules of P2-10 that live in the season package (docs/hardening.md, "P2-10 — scheduled publication, season
 * clone"): what `cloneSeason` refuses, moves and copies, and the policies of `season_clone` and of the team
 * shells (0041_page_schedule_season_clone.sql). Rows are written as the superuser; each call is made as the
 * service makes it, as `app_rw` in a person's context. Names and addresses are invented.
 */
import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, type Queryable, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { cloneSeason } from '../src/clone.ts';
import { SeasonError } from '../src/errors.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let person: string;
let other: string;
let source: string;
let location: string;

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

function asApp<T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext(client, context, work));
}

function slug(): string {
  return `p210-${randomBytes(4).toString('hex')}`;
}

async function newPerson(name: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [name],
  );
}

/** A season in `state`, with dates a season of that state may carry. */
async function newSeason(state: 'draft' | 'preparation'): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, '{"en":"Example Season"}', 'mission', 'Europe/Bucharest', $2,
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug(), state],
  );
}

async function count(table: string, season: string): Promise<number> {
  return adminValue<number>(
    `select count(*)::integer as value from ${table} where season_id = $1`,
    [season],
  );
}

async function refusalOf(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'other';
  }
}

const SCHEMA = (marker: string): string =>
  JSON.stringify({
    questions: [
      {
        key: 'q1',
        type: 'text',
        label: { en: marker },
        required: false,
      },
    ],
  });

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  person = await newPerson('Alex');
  other = await newPerson('Robin');
  // The source season: dates around a leap day, one cost, forms of two kinds, a team and what must stay.
  source = await adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on, evaluation_day)
     values ('example-2032', '{"en":"Example 2032"}', 'mission', 'Europe/Bucharest', 'draft',
             '2032-01-10', '2032-02-01', '2032-02-20', '2032-02-29', '2032-03-15')
     returning id::text as value`,
  );
  const region = await adminValue<string>(
    `insert into region (key, name) values ('example-region', '{"en":"Example Region"}')
     returning id::text as value`,
  );
  await adminRows(
    `insert into season_cost (season_id, region_id, amount_minor, currency) values ($1, $2, 12000, 'EUR')`,
    [source, region],
  );
  // Version 1 published and version 2 a draft of one kind; one draft of another.
  await adminRows(
    `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, 'application', 1, 'published', $2::jsonb, $3, now(), $3)`,
    [source, SCHEMA('published version'), person],
  );
  await adminRows(
    `insert into form_definition (season_id, kind, version, status, schema, created_by)
     values ($1, 'application', 2, 'draft', $2::jsonb, $3), ($1, 'survey', 3, 'draft', $4::jsonb, $3)`,
    [source, SCHEMA('newer draft'), person, SCHEMA('survey draft')],
  );
  location = await adminValue<string>(
    `insert into location (name) values ('Example Village') returning id::text as value`,
  );
  const team = await adminValue<string>(
    `insert into team (season_id, location_id, name, album_url)
     values ($1, $2, 'Example Team', 'https://photos.example.org/album') returning id::text as value`,
    [source, location],
  );
  // What a clone leaves behind: an accepted application, a team member, an event.
  const form = await adminValue<string>(
    `select id::text as value from form_definition where season_id = $1 and version = 1`,
    [source],
  );
  await adminRows(
    `insert into application (season_id, person_id, form_definition_id, status, submitted_at, idempotency_key)
     values ($1, $2, $3, 'accepted', now(), gen_random_uuid())`,
    [source, other, form],
  );
  await adminRows(`insert into team_member (team_id, season_id, person_id) values ($1, $2, $3)`, [
    team,
    source,
    other,
  ]);
  await adminRows(`insert into expense (season_id, author_id) values ($1, $2)`, [source, person]);
  await adminRows(
    `insert into event (season_id, kind, visibility, title, starts_at, ends_at, time_zone)
     values ($1, 'meeting', 'season', '{"en":"Example meeting"}', now(), now() + interval '1 hour', 'Europe/Bucharest')`,
    [source],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

function input(years: number, over: Partial<{ source: string }> = {}) {
  return {
    source: over.source ?? source,
    slug: slug(),
    name: { en: 'Example clone' },
    years,
  };
}

describe('cloneSeason refusals', () => {
  test(
    'refuses years outside 0 to 10 and an unknown source, and writes nothing',
    async () => {
      const before = await adminValue<number>('select count(*)::integer as value from season');
      for (const years of [-1, 11, 1.5, Number.NaN]) {
        await expect(
          asApp(organisationManager(person), (client) =>
            cloneSeason(client, { input: input(years), personId: person }),
          ),
        ).rejects.toMatchObject({ code: 'invalid', fields: ['years'] });
      }
      await expect(
        asApp(organisationManager(person), (client) =>
          cloneSeason(client, {
            input: input(1, { source: '5eed1000-0000-4000-8000-000000000001' }),
            personId: person,
          }),
        ),
      ).rejects.toBeInstanceOf(SeasonError);
      await expect(
        asApp(organisationManager(person), (client) =>
          cloneSeason(client, {
            input: input(1, { source: '5eed1000-0000-4000-8000-000000000001' }),
            personId: person,
          }),
        ),
      ).rejects.toMatchObject({ code: 'not_found' });
      expect(await adminValue<number>('select count(*)::integer as value from season')).toBe(
        before,
      );

      // The control: years 0 and 10 are taken.
      for (const years of [0, 10]) {
        const made = await asApp(organisationManager(person), (client) =>
          cloneSeason(client, { input: input(years), personId: person }),
        );
        expect(made.season.state).toBe('draft');
      }
    },
    LONG_TIMEOUT,
  );
});

describe('cloneSeason copies', () => {
  test(
    'moves the dates by whole years with 29 February to the 28th, and copies forms as version 1 drafts, the published version first',
    async () => {
      const made = await asApp(organisationManager(person), (client) =>
        cloneSeason(client, { input: input(1), personId: person }),
      );
      expect(made.season.startsOn).toBe('2033-02-20');
      expect(made.season.endsOn).toBe('2033-02-28');
      expect(made.season.evaluationDay).toBe('2033-03-15');
      expect(made.copied.forms).toBe(2);
      const forms = await adminRows<{
        kind: string;
        version: number;
        status: string;
        marker: string;
      }>(
        `select kind, version, status, schema -> 'questions' -> 0 -> 'label' ->> 'en' as marker
           from form_definition where season_id = $1 order by kind`,
        [made.season.id],
      );
      expect(forms).toEqual([
        { kind: 'application', version: 1, status: 'draft', marker: 'published version' },
        { kind: 'survey', version: 1, status: 'draft', marker: 'survey draft' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'copies costs and team shells without an album, and no person, application, team member or event',
    async () => {
      const made = await asApp(organisationManager(person), (client) =>
        cloneSeason(client, { input: input(2), personId: person }),
      );
      expect(made.copied.costs).toBe(1);
      expect(made.copied.teams).toBe(1);
      expect(await count('season_cost', made.season.id)).toBe(1);
      const teams = await adminRows<{ album_url: string | null; name: string }>(
        `select album_url, name from team where season_id = $1`,
        [made.season.id],
      );
      expect(teams).toEqual([{ album_url: null, name: 'Example Team' }]);
      for (const table of ['team_member', 'application', 'event', 'expense']) {
        expect(await count(table, made.season.id), table).toBe(0);
      }
      // The control: the source keeps what it had.
      for (const table of ['team_member', 'application', 'event', 'expense']) {
        expect(await count(table, source), table).toBe(1);
      }
    },
    LONG_TIMEOUT,
  );
});

describe('policy season_clone_write', () => {
  const insert = (client: Queryable, season: string, by: string): Promise<unknown> =>
    client.query(
      `insert into season_clone (season_id, source_id, years, cloned_by) values ($1, $2, 1, $3)`,
      [season, source, by],
    );

  test(
    'takes a record only under seasons.manage for the organisation, in the name of the person, for a draft season',
    async () => {
      const draft = await newSeason('draft');
      const underway = await newSeason('preparation');
      const record = (context: Context, season: string, by: string): Promise<string | null> =>
        refusalOf(asApp(context, (client) => insert(client, season, by)));

      expect(await record(seasonManager(person, [draft]), draft, person)).toBe('42501');
      expect(await record(organisationManager(person), draft, other)).toBe('42501');
      expect(await record(organisationManager(person), underway, person)).toBe('42501');
      expect(await count('season_clone', draft)).toBe(0);
      // The control: the organisation's manager, in their own name, for a draft season.
      expect(await record(organisationManager(person), draft, person)).toBeNull();
      expect(await count('season_clone', draft)).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('policy team_clone_shell', () => {
  const shell = (
    client: Queryable,
    season: string,
    name: string,
    album: string | null,
  ): Promise<unknown> =>
    client.query(
      `insert into team (season_id, location_id, name, album_url) values ($1, $2, $3, $4)`,
      [season, location, name, album],
    );

  test(
    'takes a shell only under seasons.manage into a draft season recorded as a clone, and never with an album',
    async () => {
      const recorded = await newSeason('draft');
      const unrecorded = await newSeason('draft');
      const underway = await newSeason('preparation');
      await adminRows(
        `insert into season_clone (season_id, source_id, years, cloned_by) values ($1, $2, 1, $3)`,
        [recorded, source, person],
      );
      await adminRows(
        `insert into season_clone (season_id, source_id, years, cloned_by) values ($1, $2, 1, $3)`,
        [underway, source, person],
      );
      const make = (
        context: Context,
        season: string,
        album: string | null,
      ): Promise<string | null> =>
        refusalOf(asApp(context, (client) => shell(client, season, 'Example Shell', album)));
      const album = 'https://photos.example.org/shell';

      expect(await make(organisationManager(person), recorded, album)).toBe('42501');
      expect(await make(organisationManager(person), unrecorded, null)).toBe('42501');
      expect(await make(organisationManager(person), underway, null)).toBe('42501');
      expect(await make(seasonManager(person, [recorded]), recorded, null)).toBe('42501');
      expect(await count('team', recorded)).toBe(0);
      // The control: no album, a recorded draft season, the organisation's manager.
      expect(await make(organisationManager(person), recorded, null)).toBeNull();
      expect(await count('team', recorded)).toBe(1);
    },
    LONG_TIMEOUT,
  );
});
