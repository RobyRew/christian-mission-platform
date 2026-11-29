import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient, type Client } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Role = 'admin' | 'app';

const LONG_TIMEOUT = 60_000;
const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

let database: Migrated;
let person: string;
let counter = 0;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    person = await idOf(
      client,
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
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
  return `r${counter}`;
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

/** A ready image of its own, so that a test never depends on the asset of another. */
async function newAsset(): Promise<string> {
  const hash = `${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`;
  return withClient(database.urls.admin, (client) =>
    idOf(
      client,
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
       values ('image', 'image/png', $1, 10, 1000, 500, 'ready',
         '[{"format":"avif","width":320,"height":160,"bytes":1000}]'::jsonb, now())
       returning id`,
      [hash],
    ),
  );
}

// ---------------------------------------------------------------------------------------------------------
// 1 to 4
// ---------------------------------------------------------------------------------------------------------

describe('the version of a draft', () => {
  test.each<[Role, string, string]>([
    ['admin', 'unchanged', 'version = version'],
    ['admin', 'raised by two', 'version = version + 2'],
    ['admin', 'lowered by one', 'version = version - 1'],
    ['app', 'unchanged', 'version = version'],
    ['app', 'raised by two', 'version = version + 2'],
    ['app', 'lowered by one', 'version = version - 1'],
  ])('is refused for %s when it is %s', async (role, _name, assignment) => {
    const { revisionId } = await draftRevision();
    // Two writes, each raising the version by one, so that a version lowered by one is still a valid number.
    await run(
      url('admin'),
      sql(`update page_revision set version = version + 1 where id = $1`, revisionId),
      sql(`update page_revision set version = version + 1 where id = $1`, revisionId),
    );
    const refused = await refusal(
      url(role),
      sql(
        `update page_revision set blocks = '[{}]'::jsonb, ${assignment} where id = $1`,
        revisionId,
      ),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });
});

describe('an insert of a revision', () => {
  test("with the status 'archived' is refused", async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, status, blocks, created_by) values ($1, 1, 'archived', '[]'::jsonb, $2)`,
        page.id,
        person,
      ),
    );
    expect(refused.code).toBe(CHECK_VIOLATION);
  });

  test('with the version 0 is refused', async () => {
    const page = await newPage();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by, version) values ($1, 1, '[]'::jsonb, $2, 0)`,
        page.id,
        person,
      ),
    );
    expect(refused.code).toBe(CHECK_VIOLATION);
  });

  test('with the number of a published revision of the same page is refused', async () => {
    const { pageId } = await publishedRevision();
    const refused = await refusal(
      url('admin'),
      sql(
        `insert into page_revision (page_id, number, blocks, created_by) values ($1, 1, '[]'::jsonb, $2)`,
        pageId,
        person,
      ),
    );
    expect(refused.code).toBe(UNIQUE_VIOLATION);
    expect(refused.constraint).toBe('page_revision_number');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 5
// ---------------------------------------------------------------------------------------------------------

describe('the view page_public', () => {
  test('is a security barrier', async () => {
    const result = await withClient(database.urls.admin, (client) =>
      client.query<{ reloptions: string[] | null }>(
        `select reloptions from pg_class where oid = 'public.page_public'::regclass`,
      ),
    );
    expect(result.rows[0]?.reloptions).toContain('security_barrier=true');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 6
// ---------------------------------------------------------------------------------------------------------

describe('in a session that replays changes', () => {
  const REPLICA = sql('set session_replication_role = replica');

  test('an update of a published revision is refused', async () => {
    const { revisionId } = await publishedRevision();
    const refused = await refusal(
      url('admin'),
      REPLICA,
      sql(`update page_revision set blocks = '[{}]'::jsonb where id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });

  test('a delete of a published revision is refused', async () => {
    const { revisionId } = await publishedRevision();
    const refused = await refusal(
      url('admin'),
      REPLICA,
      sql(`delete from page_revision where id = $1`, revisionId),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_guard' });
  });

  test('an update of the key of a page is refused', async () => {
    const { id } = await newPage();
    const refused = await refusal(
      url('admin'),
      REPLICA,
      sql(`update page set key = 'renamed' where id = $1`, id),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_guard' });
  });

  test('an insert into page_revision_media for a published revision is refused', async () => {
    const { revisionId } = await publishedRevision();
    const assetId = await newAsset();
    const refused = await refusal(
      url('admin'),
      REPLICA,
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        assetId,
      ),
    );
    expect(refused).toEqual({ code: CHECK_VIOLATION, constraint: 'page_revision_media_guard' });
  });

  test('the six triggers of the three tables are enabled always', async () => {
    const result = await withClient(database.urls.admin, (client) =>
      client.query<{ name: string; enabled: string }>(
        `select tgname as name, tgenabled as enabled from pg_trigger
          where tgrelid in ('public.page'::regclass, 'public.page_revision'::regclass,
                            'public.page_revision_media'::regclass)
            and not tgisinternal
          order by tgname`,
      ),
    );
    expect(result.rows).toEqual([
      { name: 'page_guard_row', enabled: 'A' },
      { name: 'page_guard_truncate', enabled: 'A' },
      { name: 'page_revision_guard_row', enabled: 'A' },
      { name: 'page_revision_guard_truncate', enabled: 'A' },
      { name: 'page_revision_media_guard_row', enabled: 'A' },
      { name: 'page_revision_media_guard_truncate', enabled: 'A' },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 7
// ---------------------------------------------------------------------------------------------------------

describe('a media asset that a revision names', () => {
  test("cannot be deleted while a draft's revision names it", async () => {
    const { revisionId } = await draftRevision();
    const assetId = await newAsset();
    await run(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        assetId,
      ),
    );
    const refused = await refusal(
      url('admin'),
      sql(`delete from media_asset where id = $1`, assetId),
    );
    expect(refused.code).toBe(FOREIGN_KEY_VIOLATION);
  });

  test('cannot be deleted while a published revision names it', async () => {
    const { revisionId } = await draftRevision();
    const assetId = await newAsset();
    await run(
      url('admin'),
      sql(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        revisionId,
        assetId,
      ),
      sql(
        `update page_revision set status = 'published', published_at = now(), published_by = $2,
                version = version + 1 where id = $1`,
        revisionId,
        person,
      ),
    );
    const refused = await refusal(
      url('admin'),
      sql(`delete from media_asset where id = $1`, assetId),
    );
    expect(refused.code).toBe(FOREIGN_KEY_VIOLATION);
  });
});
