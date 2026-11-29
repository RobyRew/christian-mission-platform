import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient, type Client } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { deleteAsset } from '../../media/src/assets.ts';
import { directoryStore } from '../../media/src/store.ts';
import { PAGE_KEYS, type Block, type PageKey } from '../src/blocks.ts';
import { FACTS_COUNT } from '../src/limits.ts';
import { ContentError } from '../src/errors.ts';
import {
  currentRevision,
  discardDraft,
  getDraft,
  getRevision,
  history,
  listPages,
  openDraft,
  restoreRevision,
  saveDraft,
} from '../src/store.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const FOREIGN_KEY_VIOLATION = '23503';
const HASH = 'a'.repeat(64);

let database: Migrated;
let person: string;
let imageA: string;
let imageB: string;
let imageC: string;
let pdf: string;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    person = await insertPerson(client);
    imageA = await insertImage(client);
    imageB = await insertImage(client);
    imageC = await insertImage(client);
    pdf = await insertPdf(client);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Rows put in through the superuser
// ---------------------------------------------------------------------------------------------------------

async function insertPerson(client: Client): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
  );
  return rowId(result.rows);
}

function rowId(rows: { id: string }[]): string {
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row.id;
}

async function insertImage(client: Client): Promise<string> {
  const variants = [{ format: 'avif', width: 320, height: 160, bytes: 1000 }];
  const result = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
     values ('image', 'image/png', $1, 10, 1000, 500, 'ready', $2::jsonb, now())
     returning id`,
    [HASH, JSON.stringify(variants)],
  );
  return rowId(result.rows);
}

async function insertPdf(client: Client): Promise<string> {
  const result = await client.query<{ id: string }>(
    `insert into media_asset (kind, content_type, hash, byte_size, state)
     values ('pdf', 'application/pdf', $1, 10, 'ready')
     returning id`,
    [HASH],
  );
  return rowId(result.rows);
}

// ---------------------------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------------------------

function blockKey(n: number): string {
  return `b${n.toString(36).padStart(10, '0')}`;
}

function asBlock(value: unknown): Block {
  return value as Block;
}

function richText(n: number, en = 'Hello'): Block {
  return asBlock({ key: blockKey(n), type: 'rich_text', body: { en } });
}

function hero(n: number, asset?: string): Block {
  return asBlock({
    key: blockKey(n),
    type: 'hero',
    headline: { en: 'Welcome' },
    ...(asset === undefined ? {} : { picture: { asset, alt: { en: 'A field' } } }),
  });
}

// ---------------------------------------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------------------------------------

/**
 * Runs `work` on one superuser connection inside a transaction that is rolled back, acting as `app_rw`: the
 * rows a test writes never reach another test. A fixture the application may not write is put in with
 * `asSuperuser`.
 */
async function rolledBack<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await client.query('set local role app_rw');
      return await work(client);
    } finally {
      await client.query('rollback').catch(() => undefined);
    }
  });
}

async function asSuperuser<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query('reset role');
  try {
    return await work();
  } finally {
    await client.query('set local role app_rw');
  }
}

/** A published revision written as a superuser, without the store. */
async function seedPublished(
  client: Client,
  key: string,
  number: number,
  blocks: unknown[],
): Promise<void> {
  await asSuperuser(client, async () => {
    await client.query(`insert into page (key) values ($1) on conflict (key) do nothing`, [key]);
    await client.query(
      `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
       select id, $2, 'published', $3::jsonb, $4, now(), $4 from page where key = $1`,
      [key, number, JSON.stringify(blocks), person],
    );
  });
}

async function mediaOf(client: Client, revisionId: string): Promise<string[]> {
  const result = await client.query<{ asset_id: string }>(
    `select asset_id from page_revision_media where revision_id = $1 order by asset_id`,
    [revisionId],
  );
  return result.rows.map((row) => row.asset_id);
}

const KEY: PageKey = 'home';

// ---------------------------------------------------------------------------------------------------------

describe('listPages', () => {
  test('gives one entry per page key, in the order of PAGE_KEYS', async () => {
    const pages = await rolledBack((client) => listPages(client));
    expect(pages.map((page) => page.key)).toEqual([...PAGE_KEYS]);
  });

  test('gives no current revision and no draft for a page that was never written', async () => {
    const pages = await rolledBack((client) => listPages(client));
    expect(pages.every((page) => page.current === null && page.draft === null)).toBe(true);
  });

  test('gives the draft of a page that has only a draft, with its last change', async () => {
    const pages = await rolledBack(async (client) => {
      await openDraft(client, { key: KEY, personId: person });
      return listPages(client);
    });
    const entry = pages.find((page) => page.key === KEY);
    expect(entry?.current).toBeNull();
    expect(entry?.draft?.updatedAt).toBeInstanceOf(Date);
  });

  test('gives the number and time of the current revision of a published page', async () => {
    const pages = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      await seedPublished(client, KEY, 2, [richText(2)]);
      return listPages(client);
    });
    const entry = pages.find((page) => page.key === KEY);
    expect(entry?.current?.number).toBe(2);
    expect(entry?.current?.publishedAt).toBeInstanceOf(Date);
    expect(entry?.draft).toBeNull();
  });
});

describe('reading a page', () => {
  test('getDraft gives null for a page without a draft', async () => {
    expect(await rolledBack((client) => getDraft(client, KEY))).toBeNull();
  });

  // Every reading of a revision gives `leftOut` (the review's ruling 5 as the lead extended it): it is
  // empty here, where the library wrote the row. `openDraft` adds `notCarried` (ruling 23).
  test('getDraft gives the draft of the page', async () => {
    const draft = await rolledBack(async (client) => {
      const opened = await openDraft(client, { key: KEY, personId: person });
      return { opened, read: await getDraft(client, KEY) };
    });
    const { notCarried, ...revision } = draft.opened;
    expect(notCarried).toEqual([]);
    expect(draft.opened.leftOut).toEqual([]);
    expect(draft.read).toEqual(revision);
  });

  test('getRevision gives a published revision by its number', async () => {
    const revision = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'One')]);
      await seedPublished(client, KEY, 2, [richText(2, 'Two')]);
      return getRevision(client, KEY, 1);
    });
    expect(revision).toMatchObject({
      pageKey: KEY,
      number: 1,
      status: 'published',
      blocks: [richText(1, 'One')],
    });
    expect(revision?.publishedAt).toBeInstanceOf(Date);
  });

  test('getRevision gives null for a number the page does not have', async () => {
    const revision = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      return getRevision(client, KEY, 7);
    });
    expect(revision).toBeNull();
  });

  test('currentRevision gives the published revision of the highest number', async () => {
    const revision = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'One')]);
      await seedPublished(client, KEY, 2, [richText(2, 'Two')]);
      await openDraft(client, { key: KEY, personId: person });
      return currentRevision(client, KEY);
    });
    expect(revision?.number).toBe(2);
    expect(revision?.status).toBe('published');
    expect(revision?.blocks).toEqual([richText(2, 'Two')]);
  });

  test('currentRevision gives null for a page that has only a draft', async () => {
    const revision = await rolledBack(async (client) => {
      await openDraft(client, { key: KEY, personId: person });
      return currentRevision(client, KEY);
    });
    expect(revision).toBeNull();
  });

  // Corrected by the lead (the review's ruling 5 as extended, docs/slices/P1-04.md): this test expected
  // `invalid`. A reading that refuses such a row locks a page out of its own history and of its draft, so
  // a reading carries the blocks that pass and names the others.
  // A type the library does not have is named with an empty text (ruling 22).
  test('a stored row whose blocks fail is read without them, and names them', async () => {
    const revision = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [{ key: blockKey(1), type: 'carousel' }]);
      return getRevision(client, KEY, 1);
    });
    expect(revision?.blocks).toEqual([]);
    expect(revision?.leftOut).toEqual([{ key: blockKey(1), type: '' }]);
  });

  test('a key outside PAGE_KEYS is not_found before any query is sent', async () => {
    const silent = {
      query: () => Promise.reject(new Error('a query was sent')),
    };
    const outside = 'nowhere' as PageKey;
    await expect(getDraft(silent, outside)).rejects.toMatchObject({ code: 'not_found' });
    await expect(currentRevision(silent, outside)).rejects.toMatchObject({ code: 'not_found' });
    await expect(openDraft(silent, { key: outside, personId: person })).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('history', () => {
  test('gives the published revisions newest first, with number and time only', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      await seedPublished(client, KEY, 2, [richText(2)]);
      await seedPublished(client, KEY, 3, [richText(3)]);
      await openDraft(client, { key: KEY, personId: person });
      return history(client, KEY);
    });
    expect(found).toEqual([
      { number: 3, publishedAt: expect.any(Date) as unknown },
      { number: 2, publishedAt: expect.any(Date) as unknown },
      { number: 1, publishedAt: expect.any(Date) as unknown },
    ]);
  });

  test('gives nothing for a page with no published revision', async () => {
    expect(await rolledBack((client) => history(client, KEY))).toEqual([]);
  });
});

describe('openDraft', () => {
  test('on a new key makes the page and draft number 1 with no blocks', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const pages = await client.query(`select 1 from page where key = $1`, [KEY]);
      return { draft, pages: pages.rows.length };
    });
    expect(found.pages).toBe(1);
    expect(found.draft).toMatchObject({
      pageKey: KEY,
      number: 1,
      status: 'draft',
      version: 1,
      blocks: [],
      publishedAt: null,
    });
    expect(found.draft.createdAt).toBeInstanceOf(Date);
    expect(found.draft.updatedAt).toBeInstanceOf(Date);
  });

  test('called again returns the same draft', async () => {
    const found = await rolledBack(async (client) => {
      const first = await openDraft(client, { key: KEY, personId: person });
      const second = await openDraft(client, { key: KEY, personId: person });
      return { first, second };
    });
    expect(found.second).toEqual(found.first);
  });

  test('called again makes no second draft row', async () => {
    const drafts = await rolledBack(async (client) => {
      await openDraft(client, { key: KEY, personId: person });
      await openDraft(client, { key: KEY, personId: person });
      const result = await client.query(
        `select 1 from page_revision r join page p on p.id = r.page_id where p.key = $1`,
        [KEY],
      );
      return result.rows.length;
    });
    expect(drafts).toBe(1);
  });

  test('after a publication makes the next number holding the current blocks', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'One')]);
      await seedPublished(client, KEY, 2, [richText(2, 'Two')]);
      return openDraft(client, { key: KEY, personId: person });
    });
    expect(draft).toMatchObject({ number: 3, status: 'draft', version: 1 });
    expect(draft.blocks).toEqual([richText(2, 'Two')]);
  });

  test('refuses a person id that is no person with the foreign key, and passes that error on', async () => {
    const error = await rolledBack((client) =>
      openDraft(client, { key: KEY, personId: randomUUID() }).catch((caught: unknown) => caught),
    );
    expect(error).toMatchObject({ code: FOREIGN_KEY_VIOLATION });
  });
});

describe('saveDraft', () => {
  test('with an expected that is not the draft version is refused with stale', async () => {
    const error = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      return saveDraft(client, {
        key: KEY,
        blocks: [richText(1)],
        expected: draft.version + 1,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({ code: 'stale' });
  });

  test('refused with stale, changes nothing', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, imageA)],
        expected: draft.version,
        personId: person,
      });
      const before = await getDraft(client, KEY);
      await saveDraft(client, {
        key: KEY,
        blocks: [richText(2)],
        expected: 99,
        personId: person,
      }).catch(() => undefined);
      return { before, after: await getDraft(client, KEY), media: await mediaOf(client, draft.id) };
    });
    expect(found.after).toEqual(found.before);
    expect(found.media).toEqual([imageA]);
  });

  test('with the right expected writes the blocks', async () => {
    const saved = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      await saveDraft(client, {
        key: KEY,
        blocks: [richText(1, 'Saved')],
        expected: draft.version,
        personId: person,
      });
      return getDraft(client, KEY);
    });
    expect(saved?.blocks).toEqual([richText(1, 'Saved')]);
  });

  test('with the right expected raises the version by one', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const saved = await saveDraft(client, {
        key: KEY,
        blocks: [richText(1)],
        expected: draft.version,
        personId: person,
      });
      return {
        before: draft.version,
        saved: saved.version,
        read: (await getDraft(client, KEY))?.version,
      };
    });
    expect(found.saved).toBe(found.before + 1);
    expect(found.read).toBe(found.before + 1);
  });

  test('writes the draft rows of page_revision_media', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, imageA), richText(2)],
        expected: draft.version,
        personId: person,
      });
      return mediaOf(client, draft.id);
    });
    expect(found).toEqual([imageA]);
  });

  test('a second save with other pictures replaces those rows', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const first = await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, imageA)],
        expected: draft.version,
        personId: person,
      });
      await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, imageB)],
        expected: first.version,
        personId: person,
      });
      return mediaOf(client, draft.id);
    });
    expect(found).toEqual([imageB]);
  });

  test('a save carrying the version of the first save is then stale', async () => {
    const error = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const first = await saveDraft(client, {
        key: KEY,
        blocks: [richText(1)],
        expected: draft.version,
        personId: person,
      });
      await saveDraft(client, {
        key: KEY,
        blocks: [richText(2)],
        expected: first.version,
        personId: person,
      });
      return saveDraft(client, {
        key: KEY,
        blocks: [richText(3)],
        expected: first.version,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'stale' });
  });

  test('a draft may hold a block that publishing would refuse, such as a hero with a blank headline', async () => {
    const saved = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const blank = asBlock({ key: blockKey(1), type: 'hero', headline: { en: '' } });
      await saveDraft(client, {
        key: KEY,
        blocks: [blank],
        expected: draft.version,
        personId: person,
      });
      return getDraft(client, KEY);
    });
    expect(saved?.blocks).toHaveLength(1);
  });

  test('blocks with an unknown field are refused with invalid, naming where', async () => {
    const error = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const odd = asBlock({
        key: blockKey(1),
        type: 'rich_text',
        body: { en: 'x' },
        colour: 'red',
      });
      return saveDraft(client, {
        key: KEY,
        blocks: [odd],
        expected: draft.version,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({ code: 'invalid' });
    expect((error as ContentError).errors?.length).toBeGreaterThan(0);
  });

  test('refused as invalid, leaves the draft as it was', async () => {
    const found = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      const odd = asBlock({ key: blockKey(1), type: 'carousel' });
      await saveDraft(client, {
        key: KEY,
        blocks: [odd],
        expected: draft.version,
        personId: person,
      }).catch(() => undefined);
      return { draft, after: await getDraft(client, KEY) };
    });
    const { notCarried, ...revision } = found.draft;
    expect(notCarried).toEqual([]);
    expect(found.draft.leftOut).toEqual([]);
    expect(found.after).toEqual(revision);
  });

  test('on a page without a draft is refused with no_draft', async () => {
    const error = await rolledBack((client) =>
      saveDraft(client, {
        key: KEY,
        blocks: [richText(1)],
        expected: 1,
        personId: person,
      }).catch((caught: unknown) => caught),
    );
    expect(error).toMatchObject({ code: 'no_draft' });
  });
});

describe('saveDraft naming an asset that is no image', () => {
  test('a PDF is refused with invalid, naming the block and its picture field', async () => {
    const error = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      return saveDraft(client, {
        key: KEY,
        blocks: [hero(1, pdf)],
        expected: draft.version,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'invalid' });
    const errors = (error as ContentError).errors ?? [];
    expect(
      errors.some((entry) => entry.block === blockKey(1) && entry.field.includes('picture')),
    ).toBe(true);
  });

  test('an id that is no asset is refused with invalid', async () => {
    const error = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      return saveDraft(client, {
        key: KEY,
        blocks: [hero(1, randomUUID())],
        expected: draft.version,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'invalid' });
  });

  test('either refusal leaves no row of page_revision_media', async () => {
    const media = await rolledBack(async (client) => {
      const draft = await openDraft(client, { key: KEY, personId: person });
      await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, pdf)],
        expected: draft.version,
        personId: person,
      }).catch(() => undefined);
      return mediaOf(client, draft.id);
    });
    expect(media).toEqual([]);
  });
});

describe('deleteAsset of an image a draft uses', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'content-store-'));
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test('is refused with in_use and the asset stays', async () => {
    // Committed on its own page key: the guard of `page` never lets a page row be removed.
    const key: PageKey = 'terms';
    await withClient(database.urls.app, async (client) => {
      await client.query('begin');
      const draft = await openDraft(client, { key, personId: person });
      await saveDraft(client, {
        key,
        blocks: [hero(1, imageC)],
        expected: draft.version,
        personId: person,
      });
      await client.query('commit');
    });
    const privateRoot = join(root, 'private');
    const publicRoot = join(root, 'public');
    await mkdir(privateRoot);
    await mkdir(publicRoot);
    const stores = { private: directoryStore(privateRoot), public: directoryStore(publicRoot) };

    const error = await withClient(database.urls.app, (client) =>
      deleteAsset({ client, stores, id: imageC }).catch((caught: unknown) => caught),
    );

    expect(error).toMatchObject({ name: 'AssetError', code: 'in_use' });
    const rows = await withClient(database.urls.admin, (client) =>
      client.query(`select 1 from media_asset where id = $1`, [imageC]),
    );
    expect(rows.rows).toHaveLength(1);
  });
});

describe('discardDraft', () => {
  test('with the right expected deletes the draft', async () => {
    const draft = await rolledBack(async (client) => {
      const opened = await openDraft(client, { key: KEY, personId: person });
      await discardDraft(client, { key: KEY, expected: opened.version });
      return getDraft(client, KEY);
    });
    expect(draft).toBeNull();
  });

  test('takes the media rows of the draft with it', async () => {
    const media = await rolledBack(async (client) => {
      const opened = await openDraft(client, { key: KEY, personId: person });
      const saved = await saveDraft(client, {
        key: KEY,
        blocks: [hero(1, imageA)],
        expected: opened.version,
        personId: person,
      });
      await discardDraft(client, { key: KEY, expected: saved.version });
      return mediaOf(client, opened.id);
    });
    expect(media).toEqual([]);
  });

  test('with an expected that is not the draft version is refused with stale and keeps the draft', async () => {
    const found = await rolledBack(async (client) => {
      const opened = await openDraft(client, { key: KEY, personId: person });
      const error = await discardDraft(client, { key: KEY, expected: opened.version + 3 }).catch(
        (caught: unknown) => caught,
      );
      return { error, draft: await getDraft(client, KEY) };
    });
    expect(found.error).toMatchObject({ code: 'stale' });
    expect(found.draft).not.toBeNull();
  });

  test('leaves the published revisions as they were', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      await discardDraft(client, { key: KEY, expected: opened.version });
      return currentRevision(client, KEY);
    });
    expect(found?.number).toBe(1);
  });

  test('on a page without a draft is refused with no_draft', async () => {
    const error = await rolledBack((client) =>
      discardDraft(client, { key: KEY, expected: 1 }).catch((caught: unknown) => caught),
    );
    expect(error).toMatchObject({ code: 'no_draft' });
  });
});

describe('restoreRevision', () => {
  test('writes the blocks of the published revision into the existing draft', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'Old')]);
      await seedPublished(client, KEY, 2, [richText(2, 'New')]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      return restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version,
        personId: person,
      });
    });
    expect(draft.status).toBe('draft');
    expect(draft.number).toBe(3);
    expect(draft.blocks).toEqual([richText(1, 'Old')]);
  });

  test('raises the version of the draft by one', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      const restored = await restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version,
        personId: person,
      });
      return { before: opened.version, after: restored.version };
    });
    expect(found.after).toBe(found.before + 1);
  });

  test('opens a draft when there is none', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'Old')]);
      await seedPublished(client, KEY, 2, [richText(2, 'New')]);
      return restoreRevision(client, { key: KEY, number: 1, expected: 1, personId: person });
    });
    expect(draft.status).toBe('draft');
    expect(draft.number).toBe(3);
    expect(draft.blocks).toEqual([richText(1, 'Old')]);
  });

  test('writes the media rows of the restored blocks into the draft', async () => {
    const media = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [hero(1, imageB)]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      await restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version,
        personId: person,
      });
      return mediaOf(client, opened.id);
    });
    expect(media).toEqual([imageB]);
  });

  test('changes nothing else: the published revision is as it was', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'Old')]);
      const before = await getRevision(client, KEY, 1);
      const opened = await openDraft(client, { key: KEY, personId: person });
      await restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version,
        personId: person,
      });
      return { before, after: await getRevision(client, KEY, 1) };
    });
    expect(found.after).toEqual(found.before);
  });

  test('of a number that is not published is not_found', async () => {
    const error = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      return restoreRevision(client, {
        key: KEY,
        number: opened.number,
        expected: opened.version,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'not_found' });
  });

  test('of a number the page never had is not_found', async () => {
    const error = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      return restoreRevision(client, {
        key: KEY,
        number: 40,
        expected: 1,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'not_found' });
  });

  test('with an expected that is not the draft version is refused with stale', async () => {
    const error = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1)]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      return restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version + 4,
        personId: person,
      }).catch((caught: unknown) => caught);
    });
    expect(error).toMatchObject({ code: 'stale' });
  });
});

// The review's ruling 5 (docs/slices/P1-04.md, "As built, and after the review"): opening a draft over a
// published revision holding a block the library now refuses carries the blocks that pass and names in
// `notCarried` the key and the type of each block it did not carry (ruling 23); the type `carousel` is not
// the library's, and is named with an empty text (ruling 22).
describe('a published revision holding a block the library refuses', () => {
  const refused = { key: blockKey(2), type: 'carousel', slides: [] };
  const stored = [richText(1, 'Kept'), refused, richText(3, 'Also kept')];

  test('openDraft carries the blocks that pass and names the one it left out', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, stored);
      return openDraft(client, { key: KEY, personId: person });
    });
    expect(draft.blocks).toEqual([richText(1, 'Kept'), richText(3, 'Also kept')]);
    expect(draft.notCarried).toEqual([{ key: blockKey(2), type: '' }]);
    expect(draft.leftOut).toEqual([]);
  });

  test('openDraft gives an empty notCarried for a new page, a page whose blocks pass, and a draft that exists', async () => {
    const found = await rolledBack(async (client) => {
      const fresh = await openDraft(client, { key: KEY, personId: person });
      const again = await openDraft(client, { key: KEY, personId: person });
      await seedPublished(client, 'about', 1, [richText(1)]);
      const passing = await openDraft(client, { key: 'about', personId: person });
      return { fresh, again, passing };
    });
    expect(found.fresh.notCarried).toEqual([]);
    expect(found.again.notCarried).toEqual([]);
    expect(found.passing.notCarried).toEqual([]);
    expect(found.passing.blocks).toEqual([richText(1)]);
  });

  test('restoreRevision carries the blocks that pass and names the one it left out', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, stored);
      await seedPublished(client, KEY, 2, [richText(4, 'Newer')]);
      const opened = await openDraft(client, { key: KEY, personId: person });
      const restored = await restoreRevision(client, {
        key: KEY,
        number: 1,
        expected: opened.version,
        personId: person,
      });
      return { opened, restored, read: await getDraft(client, KEY) };
    });
    expect(found.opened.notCarried).toEqual([]);
    expect(found.restored.blocks).toEqual([richText(1, 'Kept'), richText(3, 'Also kept')]);
    expect(found.restored.notCarried).toEqual([{ key: blockKey(2), type: '' }]);
    expect(found.restored.leftOut).toEqual([]);
    expect(found.read?.blocks).toEqual(found.restored.blocks);
  });

  test('restoreRevision without a draft names only what the restored revision left out', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, [richText(1, 'Old')]);
      await seedPublished(client, KEY, 2, stored);
      return restoreRevision(client, { key: KEY, number: 1, expected: 1, personId: person });
    });
    expect(draft.blocks).toEqual([richText(1, 'Old')]);
    expect(draft.notCarried).toEqual([]);
  });
});

// The review's ruling 23: a published revision is read as the public site reads it, each stored block
// on its own in `publish` mode, while a draft is filled from it in `draft` mode.
describe('a published revision holding a facts block with fewer items than a publication takes', () => {
  const facts = {
    key: blockKey(2),
    type: 'facts',
    items: [{ label: { en: 'Founded' }, value: { en: '1990' } }],
  };
  const stored = [richText(1, 'Kept'), facts];

  test('holds fewer items than FACTS_COUNT.min', () => {
    expect(facts.items.length).toBeLessThan(FACTS_COUNT.min);
  });

  test('is read by getRevision and currentRevision without that block, and with it in leftOut', async () => {
    const found = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, stored);
      return {
        numbered: await getRevision(client, KEY, 1),
        current: await currentRevision(client, KEY),
      };
    });
    for (const revision of [found.numbered, found.current]) {
      expect(revision?.blocks).toEqual([richText(1, 'Kept')]);
      expect(revision?.leftOut).toEqual([{ key: blockKey(2), type: 'facts' }]);
    }
  });

  test('is carried whole by openDraft, which draft mode takes, with an empty notCarried', async () => {
    const draft = await rolledBack(async (client) => {
      await seedPublished(client, KEY, 1, stored);
      return openDraft(client, { key: KEY, personId: person });
    });
    expect(draft.blocks).toEqual([richText(1, 'Kept'), facts]);
    expect(draft.notCarried).toEqual([]);
    expect(draft.leftOut).toEqual([]);
  });
});
