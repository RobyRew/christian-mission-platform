/**
 * Acceptance tests 9, 12, 16 and 21 of docs/slices/P1-08.md, part 1 ("The migration", decisions 4 to 7,
 * 16): the checks of the three tables, the deferred rule that a published resource stays visible, the
 * refusal to delete a published resource for every role and `deleteResource`, the classes of the tables
 * and the Drizzle description against the migrated database. Ruling 11 after the review (migration
 * 0020_resources_review.sql): a row moved between resources and a truncate of the items or the tags, as the
 * owner and as the superuser, and the fixed search path of the functions. The kinds are those of migration
 * 0027_support_letter.sql (docs/slices/P1-07.md, ruling 19). Starting rows are written by the
 * superuser; the statements a test expects refused are sent by the role it names.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import type { QueryResultRow } from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../../db/src/classes.ts';
import { type Client, withClient } from '../../db/src/client.ts';
import type { Context } from '../../db/src/context.ts';
import { TABLES } from '../../db/src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { originalKey } from '../../media/src/assets.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { plainPdf } from '../../media/test/support/images.ts';
import { ResourceError } from '../src/errors.ts';
import { RESOURCE_KINDS } from '../src/input.ts';
import { deleteResource } from '../src/publish.ts';

const LONG_TIMEOUT = 60_000;
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const HASH = 'b'.repeat(64);

/** The tables this slice adds, each of class C1 (decision 16). */
const NEW_TABLES = ['resource', 'resource_season', 'resource_item'] as const;
type NewTable = (typeof NEW_TABLES)[number];

/** The roles test 12 and test 16 send their statements as: the application, the owner, the superuser. */
type Role = 'app' | 'migrator' | 'admin';
const ROLES: readonly Role[] = ['app', 'migrator', 'admin'];

let database: MigratedDatabase;
let root: string;
let stores: MediaStores;
let person: string;
let draftSeason: string;
let announcedSeason: string;
let pdf: string;
let image: string;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'resources-tables-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  await withClient(database.urls.admin, async (client) => {
    person = await insertPerson(client);
    draftSeason = await insertSeason(client, 'example-draft', 'draft');
    announcedSeason = await insertSeason(client, 'example-announced', 'announced');
    pdf = await insertPdf(client);
    image = await insertImage(client);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

function rowOf<R>(rows: R[]): R {
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row;
}

function urlOf(role: Role): string {
  return database.urls[role];
}

/** A context made for `content.manage` held for the whole organisation (decision 14). */
function contentManager(): Context {
  return {
    actor: {
      person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

async function insertPerson(client: Client): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source) values ('Ana', 'Example', 'staff') returning id`,
  );
  return rowOf(result.rows).id;
}

async function insertSeason(client: Client, slug: string, state: string): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into season (slug, name, kind, time_zone, state,
                         registration_opens_on, registration_closes_on, starts_on, ends_on)
     values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', $2,
             current_date + 200, current_date + 260, current_date + 300, current_date + 310)
     returning id`,
    [slug, state],
  );
  return rowOf(result.rows).id;
}

async function insertPdf(client: Client): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, state)
     values ('pdf', 'application/pdf', $1, 10, 'ready') returning id`,
    [HASH],
  );
  return rowOf(result.rows).id;
}

async function insertImage(client: Client): Promise<string> {
  const variants = [{ format: 'avif', width: 320, height: 160, bytes: 1000 }];
  const result = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
     values ('image', 'image/png', $1, 10, 1000, 500, 'ready', $2::jsonb, now())
     returning id`,
    [HASH, JSON.stringify(variants)],
  );
  return rowOf(result.rows).id;
}

/**
 * A resource written by the superuser in one transaction: a link item for each of `items`, a tag for each
 * of `tags`, and published when `published` is true.
 */
async function insertResource(options: {
  items: readonly string[];
  tags: readonly string[];
  published: boolean;
  kind?: string;
}): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      const kind = options.kind ?? 'lesson';
      const created = await client.query<{ id: string }>(
        `insert into resource (kind, title, position, published_at)
         values ($1, '{"en":"An example lesson"}'::jsonb,
                 (select coalesce(max(position), 0) + 1 from resource where kind = $1),
                 case when $2::boolean then now() end)
         returning id`,
        [kind, options.published],
      );
      const id = rowOf(created.rows).id;
      for (const locale of options.items) {
        await client.query(
          `insert into resource_item (resource_id, locale, url) values ($1, $2, $3)`,
          [id, locale, `https://example.org/${locale}`],
        );
      }
      for (const season of options.tags) {
        await client.query(`insert into resource_season (resource_id, season_id) values ($1, $2)`, [
          id,
          season,
        ]);
      }
      await client.query('commit');
      return id;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

async function rows<T extends QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function countOf(text: string, values: unknown[]): Promise<number> {
  return rowOf(await rows<{ count: number }>(text, values)).count;
}

async function itemLocales(id: string): Promise<string[]> {
  const found = await rows<{ locale: string }>(
    `select locale from resource_item where resource_id = $1 order by locale`,
    [id],
  );
  return found.map((row) => row.locale);
}

async function tagsOf(id: string): Promise<string[]> {
  const found = await rows<{ season_id: string }>(
    `select season_id from resource_season where resource_id = $1 order by season_id`,
    [id],
  );
  return found.map((row) => row.season_id);
}

async function isPublished(id: string): Promise<boolean> {
  return rowOf(
    await rows<{ published: boolean }>(
      `select published_at is not null as published from resource where id = $1`,
      [id],
    ),
  ).published;
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

interface Refusal {
  code: string;
  constraint: string;
}

function refusalFields(error: unknown): Refusal {
  const fields = error as { code?: unknown; constraint?: unknown };
  return {
    code: typeof fields.code === 'string' ? fields.code : 'no-code',
    constraint: typeof fields.constraint === 'string' ? fields.constraint : '',
  };
}

/** The SQLSTATE and constraint of the statement `work` sends; throws when nothing is refused. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal> {
  return refusalFields(await rejectionOf(work));
}

/** Sends one statement as `role`, outside any transaction. */
function asRole(role: Role, text: string, values: unknown[] = []): Promise<unknown> {
  return withClient(urlOf(role), (client) => client.query(text, values));
}

/**
 * Opens a transaction as `role`, sends each statement (each one must be taken), then commits: the refusal
 * of the commit, or `null` when the commit is taken.
 */
async function commitOutcome(
  role: Role,
  statements: readonly { text: string; values: unknown[] }[],
): Promise<Refusal | null> {
  return withClient(urlOf(role), async (client) => {
    await client.query('begin');
    for (const statement of statements) {
      await client.query(statement.text, statement.values);
    }
    try {
      await client.query('commit');
      return null;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      return refusalFields(error);
    }
  });
}

/** The code of the store's refusal of `work`; throws when the refusal is not a ResourceError. */
async function storeRefusalOf(work: Promise<unknown>): Promise<string> {
  const error = await rejectionOf(work);
  if (!(error instanceof ResourceError)) throw new Error('the refusal is not a ResourceError');
  return error.code;
}

interface AuditRow {
  action: string;
  fields: string[];
  actor_person: string | null;
}

async function auditOf(id: string): Promise<AuditRow[]> {
  return rows<AuditRow>(
    `select action, fields, actor_person from audit_event
      where entity_id = $1 and action like 'resource.%' order by id`,
    [id],
  );
}

async function versionOf(id: string): Promise<number> {
  return rowOf(await rows<{ version: number }>(`select version from resource where id = $1`, [id]))
    .version;
}

// ---------------------------------------------------------------------------------------------------------
// Test 9: the checks of the tables
// ---------------------------------------------------------------------------------------------------------

describe('test 9: the tables refuse what decisions 2, 4 and 5 rule out', () => {
  const insertResource9 = (kind: string, title: unknown): Promise<unknown> =>
    asRole(
      'app',
      `insert into resource (kind, title, position)
       values ($1, $2::jsonb, (select coalesce(max(position), 0) + 1 from resource where kind = $1))`,
      [kind, JSON.stringify(title)],
    );

  let target: string;

  beforeAll(async () => {
    target = await insertResource({ items: [], tags: [], published: false, kind: 'song' });
  }, LONG_TIMEOUT);

  const insertItem = (
    locale: string,
    asset: string | null,
    url: string | null,
    resource = target,
  ): Promise<unknown> =>
    asRole(
      'app',
      `insert into resource_item (resource_id, locale, asset_id, url) values ($1, $2, $3, $4)`,
      [resource, locale, asset, url],
    );

  test('app_rw writes a resource of each of the five kinds with an English title', async () => {
    for (const kind of ['lesson', 'song', 'planning', 'game', 'support_letter']) {
      await insertResource9(kind, { en: 'An example', ro: 'Un exemplu' });
    }
    const found = await rows<{ kind: string }>(
      `select distinct kind from resource where title ->> 'ro' = 'Un exemplu' order by kind`,
    );
    expect(found.map((row) => row.kind)).toEqual([
      'game',
      'lesson',
      'planning',
      'song',
      'support_letter',
    ]);
  });

  test('a kind outside the list is refused', async () => {
    for (const kind of ['sermon', 'support-letter', 'Support_letter', 'letter', '']) {
      expect([kind, await refusalOf(insertResource9(kind, { en: 'An example' }))]).toEqual([
        kind,
        { code: CHECK_VIOLATION, constraint: 'resource_kind_check' },
      ]);
    }
  });

  test('one check of the table names the kinds, and it names the kinds of the input', async () => {
    // Migration 0027 replaces the check of 0017: a second check left beside it would keep the old list.
    const found = await rows<{ name: string; definition: string }>(
      `select conname as name, pg_get_constraintdef(oid) as definition from pg_constraint
        where conrelid = 'resource'::regclass and contype = 'c'
          and pg_get_constraintdef(oid) like '%kind%'`,
    );
    expect(found.map((row) => row.name)).toEqual(['resource_kind_check']);
    const named = [...rowOf(found).definition.matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
    expect(named.sort()).toEqual([...RESOURCE_KINDS].sort());
  });

  test('a title without English, or over 120 characters in any language, is refused', async () => {
    expect(await refusalOf(insertResource9('lesson', { ro: 'Un exemplu' }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_title_check',
    });
    expect(await refusalOf(insertResource9('lesson', { en: 'a'.repeat(121) }))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_title_check',
    });
    expect(
      await refusalOf(insertResource9('lesson', { en: 'An example', ro: 'ă'.repeat(121) })),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_title_check' });
    // The positive control at the bound: 120 Romanian characters.
    await insertResource9('lesson', { en: 'An example', ro: 'ă'.repeat(120) });
    expect(
      await countOf(`select count(*)::int as count from resource where title ->> 'ro' = $1`, [
        'ă'.repeat(120),
      ]),
    ).toBe(1);
  });

  test('a PDF item and a link item, https: or a path of the site, are taken', async () => {
    const other = await insertResource({ items: [], tags: [], published: false, kind: 'song' });
    await insertItem('en', pdf, null, other);
    await insertItem('ro', null, 'https://example.org/lesson', other);
    await insertItem('es', null, '/rules', other);
    expect(await itemLocales(other)).toEqual(['en', 'es', 'ro']);
  });

  test('an item with both an asset and an address, or with neither, is refused', async () => {
    expect(await refusalOf(insertItem('en', pdf, 'https://example.org/both'))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_item_one_target',
    });
    expect(await refusalOf(insertItem('en', null, null))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_item_one_target',
    });
    expect(await itemLocales(target)).toEqual([]);
  });

  test('an address that is not https: or a path of the site is refused', async () => {
    for (const url of [
      'http://example.org/lesson',
      'javascript:alert(1)',
      'mailto:office@example.org',
      'example.org/lesson',
      'https://example.org/a lesson',
    ]) {
      expect([url, await refusalOf(insertItem('en', null, url))]).toEqual([
        url,
        { code: CHECK_VIOLATION, constraint: 'resource_item_url_check' },
      ]);
    }
    expect(await itemLocales(target)).toEqual([]);
  });

  test('a locale outside en, ro and es is refused', async () => {
    expect(await refusalOf(insertItem('fr', null, 'https://example.org/fr'))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_item_locale_check',
    });
    expect(await itemLocales(target)).toEqual([]);
  });

  test('two items of one locale are refused', async () => {
    await insertItem('ro', null, 'https://example.org/first');
    expect(await refusalOf(insertItem('ro', pdf, null))).toEqual({
      code: UNIQUE_VIOLATION,
      constraint: 'resource_item_pkey',
    });
    expect(await itemLocales(target)).toEqual(['ro']);
  });

  test('an item whose asset is an image is refused by the trigger, on insert and on update', async () => {
    expect(await refusalOf(insertItem('en', image, null))).toEqual({
      code: CHECK_VIOLATION,
      constraint: 'resource_item_guard',
    });
    expect(
      await refusalOf(
        asRole(
          'app',
          `update resource_item set url = null, asset_id = $2 where resource_id = $1 and locale = 'ro'`,
          [target, image],
        ),
      ),
    ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_item_guard' });
    expect(await itemLocales(target)).toEqual(['ro']);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 12: a published resource stays visible, for every role
// ---------------------------------------------------------------------------------------------------------

describe('test 12: a transaction that leaves a published resource invisible is refused at its commit', () => {
  for (const role of ROLES) {
    test(
      `${role}: removing the last item of a published resource is refused at the commit`,
      async () => {
        const id = await insertResource({ items: ['en'], tags: [], published: true });
        expect(
          await commitOutcome(role, [
            { text: `delete from resource_item where resource_id = $1`, values: [id] },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await itemLocales(id)).toEqual(['en']);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: removing the last tag out of draft, leaving a draft tag, is refused at the commit`,
      async () => {
        const id = await insertResource({
          items: ['en'],
          tags: [announcedSeason, draftSeason],
          published: true,
        });
        expect(
          await commitOutcome(role, [
            {
              text: `delete from resource_season where resource_id = $1 and season_id = $2`,
              values: [id, announcedSeason],
            },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await tagsOf(id)).toEqual([announcedSeason, draftSeason].sort());
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: publishing a resource tagged with draft seasons only is refused at the commit`,
      async () => {
        const id = await insertResource({ items: ['en'], tags: [draftSeason], published: false });
        expect(
          await commitOutcome(role, [
            { text: `update resource set published_at = now() where id = $1`, values: [id] },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await isPublished(id)).toBe(false);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: publishing a resource without an item is refused at the commit`,
      async () => {
        const id = await insertResource({ items: [], tags: [], published: false });
        expect(
          await commitOutcome(role, [
            { text: `update resource set published_at = now() where id = $1`, values: [id] },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await isPublished(id)).toBe(false);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: removing an item and adding another in one transaction passes`,
      async () => {
        const id = await insertResource({ items: ['en'], tags: [], published: true });
        expect(
          await commitOutcome(role, [
            { text: `delete from resource_item where resource_id = $1`, values: [id] },
            {
              text: `insert into resource_item (resource_id, locale, url) values ($1, 'ro', '/rules')`,
              values: [id],
            },
          ]),
        ).toBeNull();
        expect(await itemLocales(id)).toEqual(['ro']);
        expect(await isPublished(id)).toBe(true);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: adding a draft season beside an announced one passes`,
      async () => {
        const id = await insertResource({
          items: ['en'],
          tags: [announcedSeason],
          published: true,
        });
        expect(
          await commitOutcome(role, [
            {
              text: `insert into resource_season (resource_id, season_id) values ($1, $2)`,
              values: [id, draftSeason],
            },
          ]),
        ).toBeNull();
        expect(await tagsOf(id)).toEqual([announcedSeason, draftSeason].sort());
      },
      LONG_TIMEOUT,
    );
  }
});

// ---------------------------------------------------------------------------------------------------------
// After the review, ruling 11: a row moved between resources, a truncate, the fixed search path
// ---------------------------------------------------------------------------------------------------------

/** The roles that hold more rights than the service: the owner of the tables and the superuser. */
const PRIVILEGED: readonly Role[] = ['migrator', 'admin'];

describe('ruling 11: the rule of decision 7 holds for a row moved between resources and a truncate', () => {
  for (const role of PRIVILEGED) {
    test(
      `${role}: moving the last item of a published resource to another resource is refused at the commit`,
      async () => {
        const published = await insertResource({ items: ['en'], tags: [], published: true });
        const other = await insertResource({ items: [], tags: [], published: false });
        expect(
          await commitOutcome(role, [
            {
              text: `update resource_item set resource_id = $2 where resource_id = $1`,
              values: [published, other],
            },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await itemLocales(published)).toEqual(['en']);
        expect(await itemLocales(other)).toEqual([]);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: moving one of two items of a published resource to another resource passes`,
      async () => {
        const published = await insertResource({ items: ['en', 'ro'], tags: [], published: true });
        const other = await insertResource({ items: [], tags: [], published: false });
        expect(
          await commitOutcome(role, [
            {
              text: `update resource_item set resource_id = $2 where resource_id = $1 and locale = 'ro'`,
              values: [published, other],
            },
          ]),
        ).toBeNull();
        expect(await itemLocales(published)).toEqual(['en']);
        expect(await itemLocales(other)).toEqual(['ro']);
      },
      LONG_TIMEOUT,
    );

    test(
      `${role}: moving the last tag out of draft to another resource, leaving a draft tag, is refused at the commit`,
      async () => {
        const published = await insertResource({
          items: ['en'],
          tags: [announcedSeason, draftSeason],
          published: true,
        });
        const other = await insertResource({ items: [], tags: [], published: false });
        expect(
          await commitOutcome(role, [
            {
              text: `update resource_season set resource_id = $2
                      where resource_id = $1 and season_id = $3`,
              values: [published, other, announcedSeason],
            },
          ]),
        ).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
        expect(await tagsOf(published)).toEqual([announcedSeason, draftSeason].sort());
        expect(await tagsOf(other)).toEqual([]);
      },
      LONG_TIMEOUT,
    );

    for (const table of ['resource_item', 'resource_season'] as const) {
      test(
        `${role}: truncating ${table} is refused`,
        async () => {
          const id = await insertResource({
            items: ['en'],
            tags: [announcedSeason],
            published: true,
          });
          const refusal = await withClient(urlOf(role), async (client) => {
            await client.query('begin');
            try {
              return await refusalOf(client.query(`truncate ${table}`));
            } finally {
              await client.query('rollback').catch(() => undefined);
            }
          });
          expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_visible' });
          expect(await itemLocales(id)).toEqual(['en']);
          expect(await tagsOf(id)).toEqual([announcedSeason]);
        },
        LONG_TIMEOUT,
      );
    }
  }

  test(
    'the five functions of the resources carry the search path pg_catalog, public',
    async () => {
      const names = [
        'asset_in_public_use',
        'resource_guard',
        'resource_item_guard',
        'resource_part_truncate',
        'resource_visible',
      ];
      const found = await rows<{ name: string; config: string[] | null }>(
        `select p.proname as name, p.proconfig as config
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = any ($1)
          order by p.proname`,
        [names],
      );
      expect(found).toEqual(
        names.map((name) => ({ name, config: ['search_path=pg_catalog, public'] })),
      );
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 16: deleting a resource
// ---------------------------------------------------------------------------------------------------------

describe('test 16: a published resource is not deleted; an unpublished one goes with its PDFs', () => {
  test(
    'deleteResource of a published resource is published, and nothing is deleted or recorded',
    async () => {
      const id = await insertResource({ items: ['en'], tags: [announcedSeason], published: true });
      const version = await versionOf(id);
      const code = await storeRefusalOf(
        withClient(database.urls.app, (client) =>
          deleteResource({ client, stores, context: contentManager(), id, expected: version }),
        ),
      );
      expect(code).toBe('published');
      expect(await countOf(`select count(*)::int as count from resource where id = $1`, [id])).toBe(
        1,
      );
      expect(await itemLocales(id)).toEqual(['en']);
      expect(await tagsOf(id)).toEqual([announcedSeason]);
      expect(await auditOf(id)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  for (const role of ROLES) {
    test(
      `${role}: the trigger refuses to delete a published resource`,
      async () => {
        const id = await insertResource({ items: ['en'], tags: [], published: true });
        expect(await refusalOf(asRole(role, `delete from resource where id = $1`, [id]))).toEqual({
          code: CHECK_VIOLATION,
          constraint: 'resource_guard',
        });
        expect(
          await countOf(`select count(*)::int as count from resource where id = $1`, [id]),
        ).toBe(1);
        expect(await itemLocales(id)).toEqual(['en']);
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'admin: the trigger refuses to delete a published resource with session_replication_role set to replica',
    async () => {
      // Decision 7 and "The migration": the guard is `enable always`, so a session that replays changes as
      // a replica, which skips the triggers of origin, still meets it.
      const id = await insertResource({ items: ['en'], tags: [], published: true });
      const refusal = await withClient(database.urls.admin, async (client) => {
        await client.query(`set session_replication_role = replica`);
        return refusalOf(client.query(`delete from resource where id = $1`, [id]));
      });
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_guard' });
      expect(await countOf(`select count(*)::int as count from resource where id = $1`, [id])).toBe(
        1,
      );
      expect(await itemLocales(id)).toEqual(['en']);
    },
    LONG_TIMEOUT,
  );

  test(
    'the owner cannot truncate the resources',
    async () => {
      const id = await insertResource({ items: ['en'], tags: [], published: false });
      const refusal = await withClient(database.urls.migrator, async (client) => {
        await client.query('begin');
        try {
          return await refusalOf(client.query(`truncate resource cascade`));
        } finally {
          await client.query('rollback').catch(() => undefined);
        }
      });
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'resource_guard' });
      expect(await countOf(`select count(*)::int as count from resource where id = $1`, [id])).toBe(
        1,
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'deleteResource of an unpublished resource removes its rows and its PDF, and writes one entry',
    async () => {
      const { id: asset } = await withClient(database.urls.app, (client) =>
        acceptUpload({ client, store: stores.private, body: plainPdf(), kinds: ['pdf'] }),
      );
      const id = await insertResource({ items: ['ro'], tags: [announcedSeason], published: false });
      await withClient(database.urls.admin, (client) =>
        client.query(
          `insert into resource_item (resource_id, locale, asset_id) values ($1, 'en', $2)`,
          [id, asset],
        ),
      );
      // The positive control: the PDF is in the private store before the deletion.
      expect(await stores.private.get(originalKey(asset))).not.toBeNull();
      const version = await versionOf(id);

      const result = await withClient(database.urls.app, (client) =>
        deleteResource({ client, stores, context: contentManager(), id, expected: version }),
      );

      expect(result.deleted).toEqual([asset]);
      expect(await countOf(`select count(*)::int as count from resource where id = $1`, [id])).toBe(
        0,
      );
      expect(
        await countOf(`select count(*)::int as count from resource_item where resource_id = $1`, [
          id,
        ]),
      ).toBe(0);
      expect(
        await countOf(`select count(*)::int as count from resource_season where resource_id = $1`, [
          id,
        ]),
      ).toBe(0);
      expect(
        await countOf(`select count(*)::int as count from media_asset where id = $1`, [asset]),
      ).toBe(0);
      expect(await stores.private.get(originalKey(asset))).toBeNull();

      const entries = await auditOf(id);
      expect(entries.map((entry) => entry.action)).toEqual(['resource.delete']);
      expect(entries[0]?.actor_person).toBe(person);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Test 21: the classes and the Drizzle description
// ---------------------------------------------------------------------------------------------------------

function described(name: NewTable): PgTable {
  return TABLES[name];
}

interface Column {
  name: string;
  type: string;
  nullable: boolean;
  hasDefault: boolean;
}

async function columnsInDatabase(table: string): Promise<Column[]> {
  return rows<Column>(
    `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable,
            a.atthasdef as "hasDefault"
       from pg_attribute a
      where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attnum > 0 and not a.attisdropped
      order by a.attname`,
    [table],
  );
}

function columnsDescribed(table: PgTable): Column[] {
  return getTableConfig(table)
    .columns.map((column) => ({
      name: column.name,
      type: column.getSQLType(),
      nullable: !column.notNull,
      hasDefault: column.hasDefault,
    }))
    .sort((one, other) => (one.name < other.name ? -1 : 1));
}

async function primaryKeyInDatabase(table: string): Promise<string[]> {
  const found = await rows<{ name: string }>(
    `select a.attname as name
       from pg_constraint c
       cross join lateral unnest(c.conkey) with ordinality as k (attnum, position)
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      where c.conrelid = ('public.' || quote_ident($1))::regclass and c.contype = 'p'
      order by k.position`,
    [table],
  );
  return found.map((row) => row.name);
}

function primaryKeyDescribed(table: PgTable): string[] {
  const config = getTableConfig(table);
  const composite = config.primaryKeys.flatMap((key) => key.columns.map((column) => column.name));
  const single = config.columns.filter((column) => column.primary).map((column) => column.name);
  return [...composite, ...single];
}

/** Each reference of a table as `columns -> table(columns) on delete <action>`, sorted. */
async function referencesInDatabase(table: string): Promise<string[]> {
  const found = await rows<{ reference: string }>(
    `select (select string_agg(a.attname, ',' order by k.position)
               from unnest(c.conkey) with ordinality as k (attnum, position)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum)
            || ' -> ' || f.relname || '('
            || (select string_agg(a.attname, ',' order by k.position)
                  from unnest(c.confkey) with ordinality as k (attnum, position)
                  join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum)
            || ') on delete '
            || case c.confdeltype when 'c' then 'cascade' when 'n' then 'set null' else 'no action' end
            as reference
       from pg_constraint c
       join pg_class f on f.oid = c.confrelid
      where c.conrelid = ('public.' || quote_ident($1))::regclass and c.contype = 'f'`,
    [table],
  );
  return found.map((row) => row.reference).sort();
}

function referencesDescribed(table: PgTable): string[] {
  return getTableConfig(table)
    .foreignKeys.map((key) => {
      const reference = key.reference();
      const columns = reference.columns.map((column) => column.name).join(',');
      const foreign = reference.foreignColumns.map((column) => column.name).join(',');
      const action =
        key.onDelete === 'cascade' || key.onDelete === 'set null' ? key.onDelete : 'no action';
      return `${columns} -> ${getTableConfig(reference.foreignTable).name}(${foreign}) on delete ${action}`;
    })
    .sort();
}

describe('test 21: the classes of the three tables', () => {
  test('TABLE_CLASSES names resource, resource_season and resource_item as C1', () => {
    for (const name of NEW_TABLES) {
      expect([name, TABLE_CLASSES[name]]).toEqual([name, 'C1']);
    }
  });

  test(
    'the three tables are tables of the migrated database, without row security',
    async () => {
      const found = await rows<{ name: string; enabled: boolean; forced: boolean }>(
        `select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relname = any ($1)
          order by c.relname`,
        [[...NEW_TABLES]],
      );
      expect(found).toEqual(
        [...NEW_TABLES].sort().map((name) => ({ name, enabled: false, forced: false })),
      );
    },
    LONG_TIMEOUT,
  );
});

describe('test 21: the Drizzle description and the migrated database', () => {
  for (const name of NEW_TABLES) {
    test(
      `agree on the columns of ${name}, their types, which may be empty and which have a default`,
      async () => {
        const table = described(name);
        expect(getTableConfig(table).name).toBe(name);
        const inDatabase = await columnsInDatabase(name);
        expect(inDatabase.length).toBeGreaterThan(0);
        expect(columnsDescribed(table)).toEqual(inDatabase);
      },
      LONG_TIMEOUT,
    );

    test(
      `agree on the primary key and the references of ${name}`,
      async () => {
        const table = described(name);
        const key = await primaryKeyInDatabase(name);
        expect(key.length).toBeGreaterThan(0);
        expect(primaryKeyDescribed(table)).toEqual(key);
        expect(referencesDescribed(table)).toEqual(await referencesInDatabase(name));
      },
      LONG_TIMEOUT,
    );
  }

  test(
    'the references are those of the migration',
    async () => {
      expect(await referencesInDatabase('resource')).toEqual([]);
      expect(await referencesInDatabase('resource_season')).toEqual([
        'resource_id -> resource(id) on delete cascade',
        'season_id -> season(id) on delete no action',
      ]);
      expect(await referencesInDatabase('resource_item')).toEqual([
        'asset_id -> media_asset(id) on delete no action',
        'resource_id -> resource(id) on delete cascade',
      ]);
    },
    LONG_TIMEOUT,
  );
});
