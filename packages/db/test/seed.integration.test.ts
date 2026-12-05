import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { describe, expect, test } from 'vitest';

import { passwordOf } from '../src/address.ts';
import { withContext } from '../src/context.ts';
import {
  SEED_ASSIGNMENTS,
  SEED_DATA,
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PEOPLE,
  SEED_SEASONS,
  type SeedData,
} from '../src/seed/data.ts';
import { environmentOf, seed, SeedError } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-03b.md, acceptance tests 10 to 19, and docs/slices/P1-04.md, acceptance test 28 (the
// pages of the seed), with the pages of P1-07 and P1-09 and the tables of P1-08 and P1-09 the seed writes.
// Each test works in a database of its own. The seed's resources are read in seed-resources.integration.test.ts.

const LONG_TIMEOUT = 60_000;
const COUNTS = {
  person: 8,
  season: 2,
  role_assignment: 4,
  page: 8,
  page_revision: 8,
  person_contact: 8,
  notification_pref: 1,
  region: 3,
  country_region: 5,
  season_cost: 3,
  season_state_text: 2,
  season_region_contact: 1,
  resource: 5,
  resource_season: 4,
  resource_item: 6,
  contact_route: 1,
};
const NONE = {
  person: 0,
  season: 0,
  role_assignment: 0,
  page: 0,
  page_revision: 0,
  person_contact: 0,
  notification_pref: 0,
  region: 0,
  country_region: 0,
  season_cost: 0,
  season_state_text: 0,
  season_region_contact: 0,
  resource: 0,
  resource_season: 0,
  resource_item: 0,
  contact_route: 0,
};

async function on<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** A migrated database marked as given, dropped when the work is done. */
async function marked(
  environment: string | undefined,
  work: (database: MigratedDatabase) => Promise<void>,
): Promise<void> {
  const database = await migratedDatabase(environment === undefined ? {} : { environment });
  try {
    await work(database);
  } finally {
    await database.drop();
  }
}

async function counts(database: MigratedDatabase): Promise<Record<string, number>> {
  return on(database.urls.admin, async (client) => {
    const found = await client.query<Record<keyof typeof COUNTS, string>>(
      `select (select count(*) from person) as person,
              (select count(*) from season) as season,
              (select count(*) from role_assignment) as role_assignment,
              (select count(*) from page) as page,
              (select count(*) from page_revision) as page_revision,
              (select count(*) from person_contact) as person_contact,
              (select count(*) from notification_pref) as notification_pref,
              (select count(*) from region) as region,
              (select count(*) from country_region) as country_region,
              (select count(*) from season_cost) as season_cost,
              (select count(*) from season_state_text) as season_state_text,
              (select count(*) from season_region_contact) as season_region_contact,
              (select count(*) from resource) as resource,
              (select count(*) from resource_season) as resource_season,
              (select count(*) from resource_item) as resource_item,
              -- The two built-in routes are the migration's, in every database.
              (select count(*) from contact_route where not built_in) as contact_route`,
    );
    const row = found.rows[0];
    return {
      person: Number(row?.person),
      season: Number(row?.season),
      role_assignment: Number(row?.role_assignment),
      page: Number(row?.page),
      page_revision: Number(row?.page_revision),
      person_contact: Number(row?.person_contact),
      notification_pref: Number(row?.notification_pref),
      region: Number(row?.region),
      country_region: Number(row?.country_region),
      season_cost: Number(row?.season_cost),
      season_state_text: Number(row?.season_state_text),
      season_region_contact: Number(row?.season_region_contact),
      resource: Number(row?.resource),
      resource_season: Number(row?.resource_season),
      resource_item: Number(row?.resource_item),
      contact_route: Number(row?.contact_route),
    };
  });
}

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (error: unknown) => error,
  );
}

const PERSON_COLUMNS = `id, given_name, family_name, birth_date::text as birth_date, country, city, locale,
  source, account_sub`;
const SEASON_COLUMNS = `id, slug, name, kind, time_zone, featured, state,
  registration_opens_on::text as registration_opens_on, registration_closes_on::text as registration_closes_on,
  training_day::text as training_day, starts_on::text as starts_on, ends_on::text as ends_on,
  evaluation_day::text as evaluation_day, training_venue, training_address, training_hour::text as training_hour`;
const ASSIGNMENT_COLUMNS = `id, person_id, role, scope_type, season_id, ends_at, granted_by, delegated_from,
  reason, revoked_at, active`;
const PAGE_COLUMNS = `id, key`;
const REVISION_COLUMNS = `id, page_id, number, status, blocks, created_by, version, published_at, published_by`;

interface Rows {
  people: Record<string, unknown>[];
  seasons: Record<string, unknown>[];
  assignments: Record<string, unknown>[];
  pages: Record<string, unknown>[];
  revisions: Record<string, unknown>[];
}

/** The rows of the five tables with the columns the seed writes, in order of id. */
async function rowsOf(database: MigratedDatabase): Promise<Rows> {
  return on(database.urls.admin, async (client) => ({
    people: (await client.query(`select ${PERSON_COLUMNS} from person order by id`)).rows,
    seasons: (await client.query(`select ${SEASON_COLUMNS} from season order by id`)).rows,
    assignments: (
      await client.query(`select ${ASSIGNMENT_COLUMNS} from role_assignment order by id`)
    ).rows,
    pages: (await client.query(`select ${PAGE_COLUMNS} from page order by id`)).rows,
    revisions: (await client.query(`select ${REVISION_COLUMNS} from page_revision order by id`))
      .rows,
  }));
}

/** Every column of the five tables, timestamps included, as text. */
async function everything(database: MigratedDatabase): Promise<string[]> {
  return on(database.urls.admin, async (client) => {
    const out: string[] = [];
    for (const table of [
      'person',
      'season',
      'role_assignment',
      'page',
      'page_revision',
      'person_contact',
      'notification_pref',
      'region',
      'country_region',
      'season_cost',
      'season_state_text',
      'season_region_contact',
      'resource',
      'resource_season',
      'resource_item',
      'contact_route',
    ]) {
      const found = await client.query<{ row: string }>(
        // In the order of the whole row: the rows of a person have no id of their own.
        `select t::text as row from ${table} t order by t::text`,
      );
      out.push(...found.rows.map((each) => each.row));
    }
    return out;
  });
}

const orNull = (value: unknown): unknown => (value === undefined ? null : value);

const expectedPeople = [...SEED_PEOPLE]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    given_name: row.givenName,
    family_name: row.familyName,
    birth_date: orNull(row.birthDate),
    country: orNull(row.country),
    city: orNull(row.city),
    locale: row.locale,
    source: row.source,
    account_sub: orNull(row.accountSub),
  }));

const expectedSeasons = [...SEED_SEASONS]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    time_zone: row.timeZone,
    featured: row.featured,
    state: row.state,
    registration_opens_on: orNull(row.registrationOpensOn),
    registration_closes_on: orNull(row.registrationClosesOn),
    training_day: orNull(row.trainingDay),
    starts_on: orNull(row.startsOn),
    ends_on: orNull(row.endsOn),
    evaluation_day: orNull(row.evaluationDay),
    training_venue: orNull(row.trainingVenue),
    training_address: orNull(row.trainingAddress),
    training_hour: orNull(row.trainingHour),
  }));

const expectedAssignments = [...SEED_ASSIGNMENTS]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    person_id: row.personId,
    role: row.role,
    scope_type: row.scopeType,
    season_id: orNull(row.seasonId),
    ends_at: null,
    granted_by: null,
    delegated_from: null,
    reason: orNull(row.reason),
    revoked_at: null,
    active: row.active ?? true,
  }));

const expectedPages = [...SEED_PAGES]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({ id: row.id, key: row.key }));

const expectedRevisions = [...SEED_PAGE_REVISIONS]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((row) => ({
    id: row.id,
    page_id: row.pageId,
    number: row.number,
    status: row.status,
    blocks: row.blocks,
    created_by: row.createdBy,
    version: 1,
    published_at: row.publishedAt,
    published_by: row.publishedBy,
  }));

function first<T>(list: readonly T[]): T {
  const [item] = list;
  if (item === undefined) throw new Error('The list is empty.');
  return item;
}

function anaId(): string {
  const found = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
  if (found === undefined) throw new Error('Ana is not in the seed.');
  return found.id;
}

describe('the seed of a database marked development', () => {
  test(
    'writes exactly the rows of the data, and says which database, which environment and how many',
    async () => {
      await marked('development', async (database) => {
        const result = await seed({ adminUrl: database.urls.admin });

        expect(result).toEqual({
          database: database.name,
          environment: 'development',
          inserted: COUNTS,
        });
        const rows = await rowsOf(database);
        expect(rows.people).toEqual(expectedPeople);
        expect(rows.seasons).toEqual(expectedSeasons);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'given the same data explicitly writes the same rows',
    async () => {
      await marked('development', async (database) => {
        const result = await seed({ adminUrl: database.urls.admin, data: SEED_DATA });

        expect(result.inserted).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'run a second time writes nothing and leaves every row, created_at included, as it was',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const before = await everything(database);

        const again = await seed({ adminUrl: database.urls.admin });

        expect(again.inserted).toEqual(NONE);
        expect(again.environment).toBe('development');
        expect(await everything(database)).toEqual(before);
        // The rows the seed writes, and the two built-in routes of the migration.
        expect(before).toHaveLength(Object.values(COUNTS).reduce((sum, rows) => sum + rows, 0) + 2);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves a row that is there as it is, even when the data says something else',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const changed: SeedData = {
          ...SEED_DATA,
          people: SEED_PEOPLE.map((row) => ({ ...row, city: 'Changed Town' })),
        };

        const result = await seed({ adminUrl: database.urls.admin, data: changed });

        expect(result.inserted).toEqual(NONE);
        expect((await rowsOf(database)).people).toEqual(expectedPeople);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves a published revision as it is, even when the data holds other blocks for it',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const changed: SeedData = {
          ...SEED_DATA,
          pages: SEED_PAGES.map((row) => ({ ...row, key: `${row.key}-renamed` })),
          pageRevisions: SEED_PAGE_REVISIONS.map((row) => ({ ...row, blocks: [], number: 2 })),
        };

        const result = await seed({ adminUrl: database.urls.admin, data: changed });

        expect(result.inserted).toEqual(NONE);
        const rows = await rowsOf(database);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'writes only the assignment that was deleted, when one seeded assignment is gone',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const gone = first(SEED_ASSIGNMENTS.filter((row) => row.role === 'director'));
        // An assignment is never deleted (docs/slices/P1-02.md): for a row to be gone, the guard of the
        // table is taken off for the one statement, as only its owner or a superuser can.
        await on(database.urls.admin, async (client) => {
          await client.query('alter table role_assignment disable trigger role_assignment_guard');
          await client.query('delete from role_assignment where id = $1', [gone.id]);
          await client.query(
            'alter table role_assignment enable always trigger role_assignment_guard',
          );
        });
        expect((await counts(database))['role_assignment']).toBe(3);

        const result = await seed({ adminUrl: database.urls.admin });

        expect(result.inserted).toEqual({ ...NONE, role_assignment: 1 });
        const rows = await rowsOf(database);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.people).toEqual(expectedPeople);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the pages of the seed', () => {
  test(
    'are published: the view the public site reads gives each to web_ro, with its blocks',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.web, (client) =>
          client.query<{ key: string; blocks: unknown; published_at: Date }>(
            'select key, blocks, published_at from page_public order by key',
          ),
        );

        const byKey = new Map(SEED_PAGES.map((row) => [row.id, row.key]));
        const expected = SEED_PAGE_REVISIONS.map((row) => ({
          key: byKey.get(row.pageId),
          blocks: row.blocks,
          published_at: row.publishedAt,
        })).sort((a, b) => String(a.key).localeCompare(String(b.key)));
        expect(found.rows).toEqual(expected);
        expect(found.rows.map((row) => row.key)).toEqual([
          'about',
          'contact',
          'get-involved',
          'home',
          'mission',
          'privacy',
          'rules',
          'terms',
        ]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'are each one page with one revision, numbered 1, written and published by a person of the seed',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const rows = await rowsOf(database);
        const people = new Set(SEED_PEOPLE.map((row) => row.id));
        expect(rows.revisions).toHaveLength(rows.pages.length);
        expect(new Set(rows.revisions.map((row) => row['page_id']))).toEqual(
          new Set(rows.pages.map((row) => row['id'])),
        );
        for (const row of rows.revisions) {
          expect(row['number']).toBe(1);
          expect(row['status']).toBe('published');
          expect(people.has(String(row['created_by']))).toBe(true);
          expect(people.has(String(row['published_by']))).toBe(true);
        }
        // No picture: the seed holds no file, so no revision names an asset.
        const media = await on(database.urls.admin, (client) =>
          client.query('select 1 from page_revision_media'),
        );
        expect(media.rows).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the addresses and the choices of the seed', () => {
  test(
    'are one verified address on example.org for each person, unique, and one choice of notices',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        const found = await on(database.urls.admin, async (client) => ({
          contacts: (
            await client.query<{ person_id: string; email: string; verified: boolean }>(
              'select person_id, email, verified_at is not null as verified from person_contact order by person_id',
            )
          ).rows,
          prefs: (
            await client.query<{ person_id: string; kind: string; enabled: boolean }>(
              'select person_id, kind, enabled from notification_pref',
            )
          ).rows,
        }));

        expect(found.contacts.map((row) => row.person_id)).toEqual(
          [...SEED_PEOPLE].map((row) => row.id).sort(),
        );
        for (const row of found.contacts) {
          expect(row.verified).toBe(true);
          expect(row.email).toMatch(/^[a-z]+(\.example)?@example\.org$/);
        }
        expect(new Set(found.contacts.map((row) => row.email)).size).toBe(found.contacts.length);
        const ana = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
        expect(found.contacts.find((row) => row.person_id === ana?.id)?.email).toBe(
          'ana@example.org',
        );
        const mara = SEED_PEOPLE.find((row) => row.givenName === 'Mara');
        expect(found.prefs).toEqual([
          { person_id: mara?.id, kind: 'contact_alert', enabled: false },
        ]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it when an address belongs to a person outside the seed, before anything is written',
    async () => {
      await marked('development', async (database) => {
        const stranger = randomUUID();
        await on(database.urls.admin, async (client) => {
          await client.query(
            `insert into person (id, given_name, family_name, source) values ($1, 'Zephyrine', 'Quillfeather', 'self')`,
            [stranger],
          );
          await client.query(
            `insert into person_contact (person_id, email) values ($1, 'zq@example.org')`,
            [stranger],
          );
        });

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        // The person is found first: the seed looks at the people before their rows.
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'person' });
        expect((error as SeedError).message).not.toContain('zq@example.org');
        expect(await counts(database)).toEqual({ ...NONE, person: 1, person_contact: 1 });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the mark of a database', () => {
  test.each([undefined, 'production', 'Development', ''])(
    'refuses a database marked %j, names the mark or says there is none, and leaves the tables empty',
    async (environment) => {
      await marked(environment, async (database) => {
        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ name: 'SeedError', code: 'environment' });
        expect((error as SeedError).table).toBeUndefined();
        const message = (error as SeedError).message;
        expect(message).toContain(database.name);
        if (environment === undefined || environment === '') {
          expect(message).toMatch(/no mark|none|not marked|carries no/i);
        } else {
          expect(message).toContain(environment);
        }
        expect(message).toContain('development');
        expect(message).toContain('ci');
        expect(message).toContain('staging');
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['ci', 'staging'])(
    'accepts a database marked %s, writes the rows and returns that environment',
    async (environment) => {
      await marked(environment, async (database) => {
        const result = await seed({ adminUrl: database.urls.admin });

        expect(result).toEqual({ database: database.name, environment, inserted: COUNTS });
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is read from the database as a whole: environmentOf gives the stored mark, and nothing for a database without one',
    async () => {
      await marked('ci', async (database) => {
        expect(await on(database.urls.admin, environmentOf)).toBe('ci');
      });
      await marked(undefined, async (database) => {
        expect(await on(database.urls.admin, environmentOf)).toBeUndefined();
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is not read from a setting given to a role in that database, nor from the session',
    async () => {
      await marked(undefined, async (database) => {
        await on(database.urls.admin, async (client) => {
          const who = await client.query<{ name: string }>('select current_user as name');
          const role = client.escapeIdentifier(first(who.rows).name);
          await client.query(
            `alter role ${role} in database ${client.escapeIdentifier(database.name)} set platform.environment = 'development'`,
          );
        });

        await on(database.urls.admin, async (client) => {
          // The session sees the value the role was given; the stored mark of the database is not it.
          const seen = await client.query<{ value: string }>(
            `select current_setting('platform.environment', true) as value`,
          );
          expect(first(seen.rows).value).toBe('development');
          expect(await environmentOf(client)).toBeUndefined();
          await client.query(`set platform.environment = 'development'`);
          expect(await environmentOf(client)).toBeUndefined();
        });
        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'environment' });
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the mark of a database, for migrator who owns it', () => {
  test(
    'can be neither written nor removed: only a superuser sets a parameter the server does not know',
    async () => {
      await marked('ci', async (database) => {
        await on(database.urls.migrator, async (client) => {
          const name = client.escapeIdentifier(database.name);
          for (const statement of [
            `alter database ${name} set platform.environment = 'development'`,
            `alter database ${name} reset platform.environment`,
          ]) {
            const error = await failureOf(client.query(statement));
            expect(error).toMatchObject({ code: '42501' });
          }
          // Resetting everything removes what the role may set, and the mark is not that.
          await client.query(`alter database ${name} reset all`);
        });

        expect(await on(database.urls.admin, environmentOf)).toBe('ci');
      });
      await marked(undefined, async (database) => {
        await on(database.urls.migrator, async (client) => {
          const error = await failureOf(
            client.query(
              `alter database ${client.escapeIdentifier(database.name)} set platform.environment = 'development'`,
            ),
          );
          expect(error).toMatchObject({ code: '42501' });
        });

        expect(await on(database.urls.admin, environmentOf)).toBeUndefined();
        expect(await failureOf(seed({ adminUrl: database.urls.admin }))).toMatchObject({
          code: 'environment',
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a database of a test', () => {
  test(
    "is created as the platform's is: UTF-8, compared by the built-in locale C.UTF-8",
    async () => {
      await marked(undefined, async (database) => {
        const found = await on(database.urls.admin, (client) =>
          client.query<{ provider: string; locale: string | null; encoding: string }>(
            `select datlocprovider as provider, datlocale as locale,
                    pg_encoding_to_char(encoding) as encoding
               from pg_database where datname = current_database()`,
          ),
        );

        expect(found.rows).toEqual([{ provider: 'b', locale: 'C.UTF-8', encoding: 'UTF8' }]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('rows the seed did not write', () => {
  test(
    'stop it on a person, before anything is written, without a name of that person in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into person (id, given_name, family_name, source) values ($1, 'Zephyrine', 'Quillfeather', 'self')`,
            [randomUUID()],
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'person' });
        const message = (error as SeedError).message;
        expect(message).toContain('person');
        expect(message).not.toContain('Zephyrine');
        expect(message).not.toContain('Quillfeather');
        expect(await counts(database)).toEqual({ ...NONE, person: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a season, before anything is written',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into season (id, slug, name, time_zone) values ($1, 'someone-elses-season', '{"en": "Elsewhere"}', 'UTC')`,
            [randomUUID()],
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'season' });
        const message = (error as SeedError).message;
        expect(message).toContain('season');
        expect(message).not.toContain('someone-elses-season');
        expect(message).not.toContain('Elsewhere');
        expect(await counts(database)).toEqual({ ...NONE, season: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a role assignment, naming that table',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, async (client) => {
          // A person of the seed, so that only the assignment is foreign.
          const ana = first(SEED_PEOPLE);
          await client.query(
            `insert into person (id, given_name, family_name, source) values ($1, $2, $3, $4)`,
            [ana.id, ana.givenName, ana.familyName, ana.source],
          );
          await client.query(
            `insert into role_assignment (person_id, role, scope_type) values ($1, 'editor', 'org')`,
            [ana.id],
          );
        });

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'role_assignment' });
        expect(await counts(database)).toEqual({ ...NONE, person: 1, role_assignment: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a page, before anything is written, without its key in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(`insert into page (key) values ('someone-elses-page')`),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'page' });
        const message = (error as SeedError).message;
        expect(message).toContain('page');
        expect(message).not.toContain('someone-elses-page');
        expect(await counts(database)).toEqual({ ...NONE, page: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a revision of a seeded page that the seed did not write, and leave every row as it was',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        // A draft opened on a page of the seed by a person of the seed: only the revision is foreign.
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into page_revision (page_id, number, blocks, created_by) values ($1, 2, '[]', $2)`,
            [first(SEED_PAGES).id, anaId()],
          ),
        );
        const before = await everything(database);

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'page_revision' });
        expect((error as SeedError).message).toContain('page_revision');
        expect(await everything(database)).toEqual(before);
        expect(await counts(database)).toEqual({
          ...COUNTS,
          page_revision: COUNTS.page_revision + 1,
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('rows of the tables of resources and routes the seed did not write', () => {
  test(
    'stop it on a resource, before anything is written, without its title in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into resource (kind, title, position) values ('game', '{"en": "Elsewhere game"}', 1)`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'resource' });
        expect((error as SeedError).message).not.toContain('Elsewhere game');
        expect(await counts(database)).toEqual({ ...NONE, resource: 1 });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'stop it on a route of the contact form, before anything is written, without its key in the message',
    async () => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) =>
          client.query(
            `insert into contact_route (key, label, addressed_role, position)
             values ('someone_elses_route', '{"en": "Elsewhere"}', 'director', 5)`,
          ),
        );

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table: 'contact_route' });
        expect((error as SeedError).message).not.toContain('someone_elses_route');
        expect(await counts(database)).toEqual({ ...NONE, contact_route: 1 });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the route of the contact form the seed adds', () => {
  test(
    'is offered by the public view after general, beside the hidden location route, and leaves the built-in routes as they were',
    async () => {
      await marked('development', async (database) => {
        const builtIn = async (): Promise<unknown[]> =>
          on(database.urls.admin, async (client) => {
            const found = await client.query<Record<string, unknown>>(
              `select key, label, addressed_person, addressed_role, listed, position, version
                 from contact_route where built_in order by key`,
            );
            return found.rows;
          });
        const before = await builtIn();

        await seed({ adminUrl: database.urls.admin });

        const offered = await on(database.urls.web, (client) =>
          client.query<{ key: string; label: unknown }>(
            'select key, label from contact_route_public order by position, key',
          ),
        );
        expect(offered.rows.map((row) => row.key)).toEqual(['general', 'director']);
        const route = await on(database.urls.admin, (client) =>
          client.query<{ addressed_role: string; addressed_person: string | null }>(
            `select addressed_role, addressed_person from contact_route where key = 'director'`,
          ),
        );
        expect(route.rows).toEqual([{ addressed_role: 'director', addressed_person: null }]);
        expect(await builtIn()).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('records of what was done', () => {
  const STRANGER = '0b5e7a11-0000-4000-8000-00000000beef';

  test.each([
    [
      'audit_event',
      `insert into audit_event (actor_person, action, entity) values ($1, 'person.update', 'person')`,
    ],
    [
      'data_access_event',
      `insert into data_access_event (actor_person, kind, subject, row_count) values ($1, 'read', 'person', 1)`,
    ],
  ] as const)(
    'stop it when %s holds one by a person outside the seed, before anything is written',
    async (table, statement) => {
      await marked('development', async (database) => {
        await on(database.urls.admin, (client) => client.query(statement, [STRANGER]));

        const error = await failureOf(seed({ adminUrl: database.urls.admin }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'foreign-rows', table });
        expect((error as SeedError).message).toContain(table);
        expect((error as SeedError).message).not.toContain(STRANGER);
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'do not stop it when a person of the seed or a job did them, and a second run still writes nothing',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        await on(database.urls.admin, async (client) => {
          await client.query(
            `insert into audit_event (actor_person, action, entity) values ($1, 'session.start', 'session')`,
            [anaId()],
          );
          await client.query(
            `insert into audit_event (actor_system, action, entity) values ('digest', 'digest.send', 'digest')`,
          );
          await client.query(
            `insert into data_access_event (actor_person, kind, subject, row_count) values ($1, 'read', 'person', 3)`,
            [anaId()],
          );
        });

        const again = await seed({ adminUrl: database.urls.admin });

        expect(again.inserted).toEqual(NONE);
        expect(await counts(database)).toEqual(COUNTS);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a seed that fails', () => {
  test(
    'with an assignment that names a person who does not exist leaves none of the people and seasons of that data',
    async () => {
      await marked('development', async (database) => {
        const data: SeedData = {
          people: SEED_PEOPLE,
          seasons: SEED_SEASONS,
          assignments: [
            ...SEED_ASSIGNMENTS.slice(0, 1),
            { ...first(SEED_ASSIGNMENTS), id: randomUUID(), personId: randomUUID() },
          ],
          pages: [],
          pageRevisions: [],
          contacts: [],
          notificationPrefs: [],
          regions: [],
          countryRegions: [],
          seasonCosts: [],
          seasonStateTexts: [],
          seasonContacts: [],
          resources: [],
          resourceSeasons: [],
          resourceItems: [],
          contactRoutes: [],
        };

        const error = await failureOf(seed({ adminUrl: database.urls.admin, data }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'failed' });
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'does not hold the password of the address, in its plain or its percent-encoded form',
    async () => {
      await marked('development', async (database) => {
        // The password is the id of a row: the server's message for an id that is not a UUID holds it.
        let address = database.urls.admin;
        let password = passwordOf(address);
        if (password === undefined) {
          // A socket's `trust` method does not read the password, so one is added.
          password = 'pw/with@odd:chars%41';
          // A host address has a user before `@`; a socket address (`postgres:///db?host=…&user=…`) has
          // none, and is given the superuser's name with the password.
          const secret = encodeURIComponent(password);
          address = /^postgres(?:ql)?:\/\/[^:@/]+@/.test(address)
            ? address.replace(/^(postgres(?:ql)?:\/\/[^:@/]+)@/, `$1:${secret}@`)
            : address.replace(/^(postgres(?:ql)?:\/\/)\//, `$1postgres:${secret}@/`);
          expect(passwordOf(address)).toBe(password);
          expect(address).not.toBe(database.urls.admin);
        }
        const data: SeedData = {
          people: [{ ...first(SEED_PEOPLE), id: password }],
          seasons: [],
          assignments: [],
          pages: [],
          pageRevisions: [],
          contacts: [],
          notificationPrefs: [],
          regions: [],
          countryRegions: [],
          seasonCosts: [],
          seasonStateTexts: [],
          seasonContacts: [],
          resources: [],
          resourceSeasons: [],
          resourceItems: [],
          contactRoutes: [],
        };

        const error = await failureOf(seed({ adminUrl: address, data }));

        expect(error).toBeInstanceOf(SeedError);
        expect(error).toMatchObject({ code: 'failed' });
        const message = (error as SeedError).message;
        expect(message).not.toBe('');
        expect(message).not.toContain(password);
        expect(message).not.toContain(encodeURIComponent(password));
        expect(await counts(database)).toEqual(NONE);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'with an address that leads nowhere is a failure of the seed',
    async () => {
      const error = await failureOf(
        seed({ adminUrl: 'postgres://postgres:pw@127.0.0.1:1/nothing' }),
      );

      expect(error).toBeInstanceOf(SeedError);
      expect(error).toMatchObject({ code: 'failed' });
      expect((error as SeedError).message).not.toContain(':pw@');
    },
    LONG_TIMEOUT,
  );
});

describe('two seeds at the same moment', () => {
  test(
    'both end without error, together write each row once, and leave each row there once',
    async () => {
      await marked('development', async (database) => {
        const [one, two] = await Promise.all([
          seed({ adminUrl: database.urls.admin }),
          seed({ adminUrl: database.urls.admin }),
        ]);

        for (const table of Object.keys(COUNTS) as (keyof typeof COUNTS)[]) {
          expect(one.inserted[table] + two.inserted[table], table).toBe(COUNTS[table]);
        }
        expect(await counts(database)).toEqual(COUNTS);
        const rows = await rowsOf(database);
        expect(rows.people).toEqual(expectedPeople);
        expect(rows.seasons).toEqual(expectedSeasons);
        expect(rows.assignments).toEqual(expectedAssignments);
        expect(rows.pages).toEqual(expectedPages);
        expect(rows.revisions).toEqual(expectedRevisions);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('the seeded rows under row security', () => {
  test(
    'are read by app_rw with no context as nothing, and with Ana as the actor as her row and her assignment only',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });
        const ana = anaId();
        const anaAssignment = first(SEED_ASSIGNMENTS.filter((row) => row.personId === ana));

        await on(database.urls.app, async (client) => {
          const people = await client.query('select id from person');
          const assignments = await client.query('select id from role_assignment');
          expect(people.rows).toEqual([]);
          expect(assignments.rows).toEqual([]);

          await withContext(
            client,
            { actor: { person: ana, permissions: [], regions: [], seasons: [], teams: [] } },
            async (inside) => {
              const seenPeople = await inside.query<{ id: string }>('select id from person');
              const seenAssignments = await inside.query<{ id: string }>(
                'select id from role_assignment',
              );
              expect(seenPeople.rows.map((row) => row.id)).toEqual([ana]);
              expect(seenAssignments.rows.map((row) => row.id)).toEqual([anaAssignment.id]);
            },
          );
        });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'write no audit or data access record',
    async () => {
      await marked('development', async (database) => {
        await seed({ adminUrl: database.urls.admin });

        await on(database.urls.admin, async (client) => {
          const found = await client.query<{ audit: string; access: string }>(
            `select (select count(*) from audit_event) as audit,
                    (select count(*) from data_access_event) as access`,
          );
          expect(found.rows).toEqual([{ audit: '0', access: '0' }]);
        });
      });
    },
    LONG_TIMEOUT,
  );
});
