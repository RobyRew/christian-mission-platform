import { randomUUID } from 'node:crypto';

import { getTableConfig } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient, type Client } from '../../db/src/client.ts';
import { TABLE_CLASSES } from '../../db/src/classes.ts';
import { TABLES } from '../../db/src/schema.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { BLOCKS_COLUMN_MAX_BYTES } from '../src/limits.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Role = 'admin' | 'migrator' | 'app' | 'worker' | 'web';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const HASH = 'a'.repeat(64);
const TABLE_NAMES = ['page', 'page_revision', 'page_revision_media'] as const;

let database: Migrated;
let person: string;
let imageId: string;
let counter = 0;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    person = await idOf(
      client,
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    imageId = await idOf(
      client,
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
       values ('image', 'image/png', '${HASH}', 10, 1000, 500, 'ready',
         '[{"format":"avif","width":320,"height":160,"bytes":1000}]'::jsonb, now())
       returning id`,
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

async function idOf(client: Client, text: string, values: unknown[] = []): Promise<string> {
  const result = await client.query<{ id: string }>(text, values);
  const [row] = result.rows;
  if (row === undefined) throw new Error('no row');
  return row.id;
}

function url(role: Role): string {
  return database.urls[role];
}

interface Statement {
  text: string;
  values?: unknown[];
}

function sql(text: string, ...values: unknown[]): Statement {
  return { text, values };
}

interface Refusal {
  code: string;
  constraint: string;
}

/**
 * Runs the statements in turn on one connection to `address`, each on its own, and returns the refusal of
 * the last one. Fails the test when the last statement is not refused; an earlier one that fails is an
 * error of the test.
 */
async function refusal(address: string, ...statements: Statement[]): Promise<Refusal> {
  return withClient(address, async (client) => {
    for (const [index, statement] of statements.entries()) {
      try {
        await client.query(statement.text, statement.values);
      } catch (error) {
        if (index !== statements.length - 1) throw error;
        const fields = error as { code?: unknown; constraint?: unknown };
        return {
          code: typeof fields.code === 'string' ? fields.code : 'no-code',
          constraint: typeof fields.constraint === 'string' ? fields.constraint : '',
        };
      }
    }
    throw new Error('the last statement was not refused');
  });
}

/** Runs the statements in turn on one connection to `address`; any refusal is an error of the test. */
async function run(address: string, ...statements: Statement[]): Promise<void> {
  await withClient(address, async (client) => {
    for (const statement of statements) await client.query(statement.text, statement.values);
  });
}

function freshKey(): string {
  counter += 1;
  return `t${counter}`;
}

async function newPage(): Promise<{ id: string; key: string }> {
  const key = freshKey();
  const id = await withClient(database.urls.admin, (client) =>
    idOf(client, `insert into page (key) values ($1) returning id`, [key]),
  );
  return { id, key };
}

/** A page with a published revision, number 1, put in through the superuser. */
async function publishedRevision(): Promise<{ pageId: string; revisionId: string }> {
  const page = await newPage();
  const revisionId = await withClient(database.urls.admin, (client) =>
    idOf(
      client,
      `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
       values ($1, 1, 'published', '[]'::jsonb, $2, now(), $2) returning id`,
      [page.id, person],
    ),
  );
  return { pageId: page.id, revisionId };
}

async function draftRevision(): Promise<{ pageId: string; revisionId: string }> {
  const page = await newPage();
  const revisionId = await withClient(database.urls.admin, (client) =>
    idOf(
      client,
      `insert into page_revision (page_id, number, blocks, created_by) values ($1, 1, '[]'::jsonb, $2) returning id`,
      [page.id, person],
    ),
  );
  return { pageId: page.id, revisionId };
}

function revisionInsert(
  pageId: string,
  extra: { blocks?: string; status?: string; at?: boolean; by?: boolean } = {},
): Statement {
  return sql(
    `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
     values ($1, 1, $2, $3::jsonb, $4, $5, $6)`,
    pageId,
    extra.status ?? 'draft',
    extra.blocks ?? '[]',
    person,
    extra.at === true ? new Date() : null,
    extra.by === true ? person : null,
  );
}

// ---------------------------------------------------------------------------------------------------------
// 23
// ---------------------------------------------------------------------------------------------------------

describe('a published revision', () => {
  test.each<Role>(['admin', 'migrator', 'app'])('cannot be updated by %s', async (role) => {
    const { revisionId } = await publishedRevision();
    const refused = await refusal(
      url(role),
      sql(`update page_revision set blocks = '[{}]'::jsonb where id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });

  test.each<Role>(['admin', 'migrator', 'app'])('cannot be deleted by %s', async (role) => {
    const { revisionId } = await publishedRevision();
    const refused = await refusal(
      url(role),
      sql(`delete from page_revision where id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });

  test.each<Role>(['admin', 'migrator'])(
    'is still there after %s tried to remove it',
    async (role) => {
      const { revisionId } = await publishedRevision();
      await refusal(url(role), sql(`delete from page_revision where id = $1`, revisionId));
      const rows = await withClient(database.urls.admin, (client) =>
        client.query(`select 1 from page_revision where id = $1`, [revisionId]),
      );
      expect(rows.rows).toHaveLength(1);
    },
  );
});

describe('a truncate', () => {
  // `cascade` for the two tables that others refer to: the engine refuses a truncate of a table that a
  // foreign key names before it fires a trigger. The table named first has its trigger fired first.
  test.each<Role>(['admin', 'migrator'])('of page_revision is refused for %s', async (role) => {
    await publishedRevision();
    const refused = await refusal(url(role), sql('truncate page_revision cascade'));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });

  test.each<Role>(['admin', 'migrator'])(
    'of page_revision_media is refused for %s',
    async (role) => {
      const refused = await refusal(url(role), sql('truncate page_revision_media'));
      expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_media_guard' });
    },
  );

  test.each<Role>(['admin', 'migrator'])('of page is refused for %s', async (role) => {
    await newPage();
    const refused = await refusal(url(role), sql('truncate page cascade'));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_guard' });
  });
});

describe('a page', () => {
  test.each<Role>(['admin', 'migrator'])('is never renamed, not even by %s', async (role) => {
    const { id } = await newPage();
    const refused = await refusal(
      url(role),
      sql(`update page set key = 'renamed' where id = $1`, id),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_guard' });
  });

  test.each<Role>(['admin', 'migrator'])('is never removed, not even by %s', async (role) => {
    const { id } = await newPage();
    const refused = await refusal(url(role), sql(`delete from page where id = $1`, id));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_guard' });
  });

  test.each(['Home', '1abc', 'a_b', 'a b', '', 'a'.repeat(41), '-a'])(
    'with the key %j is refused as out of form',
    async (key) => {
      const refused = await refusal(url('admin'), sql(`insert into page (key) values ($1)`, key));
      expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_key_check' });
    },
  );

  test('with a key of 40 letters in the right form is accepted', async () => {
    await run(url('admin'), sql(`insert into page (key) values ($1)`, `k${'a-'.repeat(19)}z`));
  });

  test('is made once for a key: a second row with the same key is refused', async () => {
    const { key } = await newPage();
    const refused = await refusal(url('admin'), sql(`insert into page (key) values ($1)`, key));
    expect(refused.code).toBe(UNIQUE_VIOLATION);
  });
});

describe('the revisions of a page', () => {
  test('refuse a second draft of one page', async () => {
    const { pageId } = await draftRevision();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by) values ($1, 2, '[]'::jsonb, $2)`,
        pageId,
        person,
      ),
    );
    expect(refused).toEqual({ code: UNIQUE_VIOLATION, constraint: 'page_revision_one_draft' });
  });

  test('accept a draft next to published revisions', async () => {
    const { pageId } = await publishedRevision();
    await run(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by) values ($1, 2, '[]'::jsonb, $2)`,
        pageId,
        person,
      ),
    );
  });

  test('refuse a published row without published_at', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      revisionInsert(page.id, { status: 'published', by: true }),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_published' });
  });

  test('refuse a published row without published_by', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      revisionInsert(page.id, { status: 'published', at: true }),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_published' });
  });

  test('refuse a draft that has published_at', async () => {
    const page = await newPage();
    const refused = await refusal(url('admin'), revisionInsert(page.id, { at: true }));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_published' });
  });

  test('accept a published row with published_at and published_by', async () => {
    const page = await newPage();
    await run(url('admin'), revisionInsert(page.id, { status: 'published', at: true, by: true }));
  });

  test.each([
    ['an object', '{}'],
    ['a string', '"text"'],
    ['null', 'null'],
    ['a number', '3'],
    ['31 elements', JSON.stringify(Array.from({ length: 31 }, () => ({})))],
  ])('refuse blocks that are %s', async (_name, blocks) => {
    const page = await newPage();
    const refused = await refusal(url('admin'), revisionInsert(page.id, { blocks }));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_blocks' });
  });

  test('accept blocks of 30 elements', async () => {
    const page = await newPage();
    await run(
      url('admin'),
      revisionInsert(page.id, { blocks: JSON.stringify(Array.from({ length: 30 }, () => ({}))) }),
    );
  });

  test('refuse blocks whose text is above 262 144 bytes', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      revisionInsert(page.id, { blocks: JSON.stringify(['x'.repeat(262_200)]) }),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_blocks' });
  });

  // The review's ruling 7 (docs/slices/P1-04.md, "As built, and after the review"): the column's limit at
  // its value and one beyond. The column reads the text of the jsonb, `["` and `"]` around one string of
  // ASCII letters, so the string is the limit less four bytes.
  test('accept blocks whose text is exactly 262 144 bytes', async () => {
    const page = await newPage();
    const blocks = JSON.stringify(['x'.repeat(BLOCKS_COLUMN_MAX_BYTES - 4)]);
    await run(url('admin'), revisionInsert(page.id, { blocks }));
    const size = await withClient(database.urls.admin, (client) =>
      client.query<{ size: number }>(
        `select octet_length(blocks::text) as size from page_revision where page_id = $1`,
        [page.id],
      ),
    );
    expect(size.rows).toEqual([{ size: BLOCKS_COLUMN_MAX_BYTES }]);
  });

  test('refuse blocks whose text is 262 145 bytes', async () => {
    const page = await newPage();
    const blocks = JSON.stringify(['x'.repeat(BLOCKS_COLUMN_MAX_BYTES - 3)]);
    const refused = await refusal(url('admin'), revisionInsert(page.id, { blocks }));
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_blocks' });
  });

  test('refuse a number below 1', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by) values ($1, 0, '[]'::jsonb, $2)`,
        page.id,
        person,
      ),
    );
    expect(refused.code).toBe(CHECK_VIOLATION);
  });

  test.each([
    ['number', 'number = 9'],
    ['author', `created_by = '${randomUUID()}'`],
    ['page', `page_id = '${randomUUID()}'`],
  ])('refuse a change of the %s of a draft', async (_name, assignment) => {
    const { revisionId } = await draftRevision();
    const refused = await refusal(
      url('admin'),
      sql(
        `update page_revision set ${assignment}, version = version + 1 where id = $1`,
        revisionId,
      ),
    );
    expect(refused.code).toBe(CHECK_VIOLATION);
    expect(refused.constraint).toBe('page_revision_guard');
  });

  test('let the blocks of a draft change with the version raised by one', async () => {
    const { revisionId } = await draftRevision();
    await run(
      url('app'),
      sql(
        `update page_revision set blocks = '[{}]'::jsonb, version = version + 1, updated_at = now() where id = $1`,
        revisionId,
      ),
    );
  });

  test('let a draft be deleted', async () => {
    const { revisionId } = await draftRevision();
    await run(url('app'), sql(`delete from page_revision where id = $1`, revisionId));
  });
});

describe('the pictures of a revision', () => {
  test('refuse an insert for a published revision', async () => {
    const { revisionId } = await publishedRevision();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        imageId,
      ),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_media_guard' });
  });

  test('refuse a delete for a published revision', async () => {
    const { revisionId } = await draftRevision();
    await run(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        imageId,
      ),
    );
    // The draft is published through the one change of a draft that the guard of the revision allows.
    await run(
      url('admin'),
      sql(
        `update page_revision set status = 'published', published_at = now(), published_by = $2,
                version = version + 1 where id = $1`,
        revisionId,
        person,
      ),
    );
    const refused = await refusal(
      url('admin'),
      sql(`delete from page_revision_media where revision_id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_media_guard' });
  });

  test('accept an insert and a delete for a draft', async () => {
    const { revisionId } = await draftRevision();
    await run(
      url('app'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        imageId,
      ),
      sql(`delete from page_revision_media where revision_id = $1`, revisionId),
    );
  });

  test('refuse a change of a row', async () => {
    const { revisionId } = await draftRevision();
    await run(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        imageId,
      ),
    );
    const refused = await refusal(
      url('admin'),
      sql(`update page_revision_media set asset_id = asset_id where revision_id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_media_guard' });
  });

  test('go with the draft when it is deleted', async () => {
    const { revisionId } = await draftRevision();
    await run(
      url('app'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        imageId,
      ),
      sql(`delete from page_revision where id = $1`, revisionId),
    );
    const rows = await withClient(database.urls.admin, (client) =>
      client.query(`select 1 from page_revision_media where revision_id = $1`, [revisionId]),
    );
    expect(rows.rows).toHaveLength(0);
  });

  test('name an asset that exists: an id of no asset is refused by the foreign key', async () => {
    const { revisionId } = await draftRevision();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        randomUUID(),
      ),
    );
    expect(refused.code).toBe('23503');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 25
// ---------------------------------------------------------------------------------------------------------

interface ColumnRights {
  name: string;
  select: boolean;
  insert: boolean;
  update: boolean;
  references: boolean;
}

async function columnRights(role: string, table: string): Promise<ColumnRights[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<ColumnRights>(
      `select a.attname as name,
              has_column_privilege($1, c.oid, a.attnum, 'SELECT') as select,
              has_column_privilege($1, c.oid, a.attnum, 'INSERT') as insert,
              has_column_privilege($1, c.oid, a.attnum, 'UPDATE') as update,
              has_column_privilege($1, c.oid, a.attnum, 'REFERENCES') as references
         from pg_attribute a
         join pg_class c on c.oid = a.attrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname = $2 and a.attnum > 0 and not a.attisdropped
        order by a.attname`,
      [role, table],
    );
    return result.rows;
  });
}

async function tableRights(role: string, table: string): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const held: string[] = [];
    for (const privilege of [
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'TRUNCATE',
      'REFERENCES',
      'TRIGGER',
    ]) {
      const result = await client.query<{ held: boolean }>(
        `select has_table_privilege($1, $2, $3) as held`,
        [role, table, privilege],
      );
      if (result.rows[0]?.held === true) held.push(privilege);
    }
    return held;
  });
}

function columnsWith(
  rights: ColumnRights[],
  privilege: 'select' | 'insert' | 'update' | 'references',
): string[] {
  return rights
    .filter((column) => column[privilege])
    .map((column) => column.name)
    .sort();
}

describe('the rights of app_rw', () => {
  test('on page: select, and insert of the key only', async () => {
    const rights = await columnRights('app_rw', 'page');
    expect(columnsWith(rights, 'select')).toEqual(['created_at', 'id', 'key']);
    expect(columnsWith(rights, 'insert')).toEqual(['key']);
    expect(columnsWith(rights, 'update')).toEqual([]);
    expect(columnsWith(rights, 'references')).toEqual([]);
    expect(await tableRights('app_rw', 'page')).toEqual(['SELECT']);
  });

  test('on page_revision: select, delete, insert of four columns and update of six', async () => {
    const rights = await columnRights('app_rw', 'page_revision');
    expect(columnsWith(rights, 'select')).toHaveLength(rights.length);
    expect(columnsWith(rights, 'insert')).toEqual(['blocks', 'created_by', 'number', 'page_id']);
    expect(columnsWith(rights, 'update')).toEqual([
      'blocks',
      'published_at',
      'published_by',
      'status',
      'updated_at',
      'version',
    ]);
    expect(columnsWith(rights, 'references')).toEqual([]);
    expect(await tableRights('app_rw', 'page_revision')).toEqual(['SELECT', 'DELETE']);
  });

  test('on page_revision_media: select, insert and delete, no update', async () => {
    const rights = await columnRights('app_rw', 'page_revision_media');
    expect(columnsWith(rights, 'update')).toEqual([]);
    expect(columnsWith(rights, 'references')).toEqual([]);
    expect(await tableRights('app_rw', 'page_revision_media')).toEqual([
      'SELECT',
      'INSERT',
      'DELETE',
    ]);
  });

  test('cannot update the number of a revision', async () => {
    const { revisionId } = await draftRevision();
    const refused = await refusal(
      url('app'),
      sql(`update page_revision set number = 5 where id = $1`, revisionId),
    );
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('cannot update the author of a revision', async () => {
    const { revisionId } = await draftRevision();
    const refused = await refusal(
      url('app'),
      sql(`update page_revision set created_by = $2 where id = $1`, revisionId, person),
    );
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('cannot give the status or the time of a new revision', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('app'),
      sql(
        `insert into page_revision (page_id, number, status, blocks, created_by) values ($1, 1, 'draft', '[]'::jsonb, $2)`,
        page.id,
        person,
      ),
    );
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('cannot rename or remove a page', async () => {
    const { id } = await newPage();
    expect(
      (await refusal(url('app'), sql(`update page set key = 'x' where id = $1`, id))).code,
    ).toBe(INSUFFICIENT_PRIVILEGE);
    expect((await refusal(url('app'), sql(`delete from page where id = $1`, id))).code).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });

  test('cannot empty any of the three tables', async () => {
    for (const table of TABLE_NAMES) {
      const refused = await refusal(url('app'), sql(`truncate ${table}`));
      expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
    }
  });

  test('can make a page by its key and a draft by its page, number, blocks and author', async () => {
    const key = freshKey();
    await run(
      url('app'),
      sql(`insert into page (key) values ($1)`, key),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by)
         select id, 1, '[]'::jsonb, $2 from page where key = $1`,
        key,
        person,
      ),
    );
  });
});

// The worker reads page and page_revision since docs/slices/P1-12.md, ruling 15
// (0024_application_review.sql): a season's readiness asks whether the privacy notice is published. Since
// docs/slices/P2-10.md (0041_page_schedule_season_clone.sql) it marks a scheduled draft published, by
// column: the job of scheduled publications. 0041 also let it read page_revision_media, which no job reads;
// 0073_money_content_rules.sql revoked that (hardening review H5, P2-10.2).
const WORKER_READS: readonly string[] = ['page', 'page_revision'];
const WORKER_UPDATES: Readonly<Record<string, readonly string[]>> = {
  page_revision: ['published_at', 'published_by', 'status', 'updated_at', 'version'],
};

describe('the rights of the other roles', () => {
  test.each<[Role, string]>(
    (['worker', 'web'] as const).flatMap((role) =>
      TABLE_NAMES.filter((table) => role !== 'worker' || !WORKER_READS.includes(table)).map(
        (table) => [role, table] as [Role, string],
      ),
    ),
  )('%s cannot select %s', async (role, table) => {
    const refused = await refusal(url(role), sql(`select * from ${table}`));
    expect(refused.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test.each(WORKER_READS)(
    'worker may select %s and nothing more of the whole table (P1-12, ruling 15; P2-10)',
    async (table) => {
      await run(url('worker'), sql(`select * from ${table}`));
      expect(await tableRights('worker_rw', table)).toEqual(['SELECT']);
    },
  );

  test.each<Role>(['worker', 'web'])(
    '%s has no write right on the three tables but the marking of a scheduled draft',
    async (role) => {
      const name = role === 'worker' ? 'worker_rw' : 'web_ro';
      for (const table of TABLE_NAMES) {
        expect(await tableRights(name, table)).toEqual(
          role === 'worker' && WORKER_READS.includes(table) ? ['SELECT'] : [],
        );
        const rights = await columnRights(name, table);
        expect([columnsWith(rights, 'insert'), columnsWith(rights, 'update')]).toEqual([
          [],
          role === 'worker' ? [...(WORKER_UPDATES[table] ?? [])] : [],
        ]);
        // A right to select the whole table reads as a right on each of its columns.
        if (!(role === 'worker' && WORKER_READS.includes(table))) {
          expect(columnsWith(rights, 'select')).toEqual([]);
        }
      }
    },
  );

  test('web_ro may select the view page_public', async () => {
    await run(url('web'), sql('select key, blocks, published_at from page_public'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// 27
// ---------------------------------------------------------------------------------------------------------

interface Column {
  name: string;
  type: string;
  nullable: boolean;
}

async function columnsInDatabase(table: string): Promise<Column[]> {
  return withClient(database.urls.admin, async (client) => {
    const found = await client.query<Column>(
      `select a.attname as name, format_type(a.atttypid, a.atttypmod) as type, not a.attnotnull as nullable
         from pg_attribute a
        where a.attrelid = ('public.' || quote_ident($1))::regclass and a.attnum > 0 and not a.attisdropped
        order by a.attname`,
      [table],
    );
    return found.rows;
  });
}

describe('the classes of the tables', () => {
  test.each(TABLE_NAMES)('%s is class C1', (table) => {
    expect(TABLE_CLASSES[table]).toBe('C1');
  });

  test.each(TABLE_NAMES)('%s has no row security, enabled or forced', async (table) => {
    const row = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ enabled: boolean; forced: boolean }>(
        `select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class
          where oid = ('public.' || quote_ident($1))::regclass`,
        [table],
      );
      return result.rows[0];
    });
    expect(row).toEqual({ enabled: false, forced: false });
  });

  test.each(TABLE_NAMES)('%s is described by Drizzle', (table) => {
    expect(Object.keys(TABLES)).toContain(table);
  });

  test.each(TABLE_NAMES)('Drizzle and the database agree on the columns of %s', async (table) => {
    const described: Column[] = getTableConfig(TABLES[table])
      .columns.map((column) => ({
        name: column.name,
        type: column.getSQLType(),
        nullable: !column.notNull,
      }))
      .sort((one, other) => (one.name < other.name ? -1 : 1));

    expect(getTableConfig(TABLES[table]).name).toBe(table);
    expect(described).toEqual(await columnsInDatabase(table));
  });
});
