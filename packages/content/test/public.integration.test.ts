import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient, type Client } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import type { Block, PageKey } from '../src/blocks.ts';
import { readPublishedPage } from '../src/public.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;
type Published = Awaited<ReturnType<typeof readPublishedPage>>;

const LONG_TIMEOUT = 60_000;
const HASH = 'a'.repeat(64);
const SECOND_PUBLISHED = new Date('2026-03-01T10:00:00.000Z');

let database: Migrated;
let person: string;
let publicImage: string;
let unusedPublicImage: string;
let privateImage: string;

beforeAll(async () => {
  database = await migratedDatabase();
  await withClient(database.urls.admin, async (client) => {
    person = await idOf(
      client,
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    publicImage = await insertImage(client, 'c'.repeat(32), true);
    unusedPublicImage = await insertImage(client, 'd'.repeat(32), true);
    privateImage = await insertImage(client, 'e'.repeat(32), false);
    await seedHome(client);
    await insertRevision(client, 'about', 1, 'draft', [richText(1, 'Only a draft')]);
    await insertRevision(client, 'resources', 1, 'published', [richText(1, 'No pictures')]);
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Rows put in through the superuser
// ---------------------------------------------------------------------------------------------------------

async function idOf(client: Client, text: string, values: unknown[] = []): Promise<string> {
  const result = await client.query<{ id: string }>(text, values);
  const [row] = result.rows;
  if (row === undefined) throw new Error('no row');
  return row.id;
}

async function insertImage(client: Client, copy: string, published: boolean): Promise<string> {
  const variant = {
    format: 'avif',
    width: 320,
    height: 160,
    bytes: 1000,
    ...(published ? { public_name: `${copy}.avif` } : {}),
  };
  return idOf(
    client,
    `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                              processed_at, visibility, published_at)
     values ('image', 'image/png', $1, 10, 1000, 500, 'ready', $2::jsonb, now(), $3,
             case when $3 = 'public' then now() end)
     returning id`,
    [HASH, JSON.stringify([variant]), published ? 'public' : 'private'],
  );
}

async function insertRevision(
  client: Client,
  key: string,
  number: number,
  status: 'draft' | 'published',
  blocks: unknown[],
  publishedAt: Date = new Date('2026-02-01T10:00:00.000Z'),
): Promise<void> {
  await client.query(`insert into page (key) values ($1) on conflict (key) do nothing`, [key]);
  const published = status === 'published';
  await client.query(
    `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
     select id, $2, $3, $4::jsonb, $5, $6, $7 from page where key = $1`,
    [
      key,
      number,
      status,
      JSON.stringify(blocks),
      person,
      published ? publishedAt : null,
      published ? person : null,
    ],
  );
}

function blockKey(n: number): string {
  return `b${n.toString(36).padStart(10, '0')}`;
}

function richText(n: number, en: string): unknown {
  return { key: blockKey(n), type: 'rich_text', body: { en } };
}

function picture(asset: string): unknown {
  return { asset, alt: { en: 'A field' } };
}

const HERO = (): unknown => ({
  key: blockKey(1),
  type: 'hero',
  headline: { en: 'Welcome' },
  picture: picture(publicImage),
});
const PEOPLE = (): unknown => ({
  key: blockKey(5),
  type: 'people',
  people: [{ name: 'Anna Example', role: { en: 'Leader' }, picture: picture(privateImage) }],
});
const BROKEN_BODY = { key: blockKey(3), type: 'rich_text', body: 'a string, not translated text' };
const BROKEN_TYPE = { key: blockKey(4), type: 'carousel' };

/** The page `home`: an older revision, the current one with good and bad blocks, and a draft. */
async function seedHome(client: Client): Promise<void> {
  await insertRevision(client, 'home', 1, 'published', [richText(1, 'Older revision')]);
  await insertRevision(
    client,
    'home',
    2,
    'published',
    [HERO(), richText(2, 'Current'), BROKEN_BODY, BROKEN_TYPE, PEOPLE()],
    SECOND_PUBLISHED,
  );
  await insertRevision(client, 'home', 3, 'draft', [richText(1, 'Draft only')]);
}

// ---------------------------------------------------------------------------------------------------------

interface Recorded {
  queries: string[];
}

/** Reads a page as `web_ro`, noting the text of every statement sent. */
async function readAsWeb(key: PageKey): Promise<{ page: Published } & Recorded> {
  return withClient(database.urls.web, async (client) => {
    const queries: string[] = [];
    const recording = {
      query: (text: string, values?: unknown[]) => {
        queries.push(text);
        return client.query(text, values);
      },
    };
    const page = await readPublishedPage(recording, key);
    return { page, queries };
  });
}

describe('readPublishedPage as web_ro', () => {
  let home: Published;
  let queries: string[];

  beforeAll(async () => {
    const read = await readAsWeb('home');
    home = read.page;
    queries = read.queries;
  }, LONG_TIMEOUT);

  test('gives the key of the page', () => {
    expect(home?.key).toBe('home');
  });

  test('gives the time of the current published revision', () => {
    expect(home?.publishedAt.getTime()).toBe(SECOND_PUBLISHED.getTime());
  });

  test('gives the blocks of the published revision of the highest number, not an older one', () => {
    expect(home?.blocks.some((block) => JSON.stringify(block).includes('Older revision'))).toBe(
      false,
    );
    expect(home?.blocks.some((block) => JSON.stringify(block).includes('Current'))).toBe(true);
  });

  test('never gives the blocks of a draft', () => {
    expect(JSON.stringify(home?.blocks)).not.toContain('Draft only');
  });

  test('gives the blocks that pass, in their order', () => {
    expect(home?.blocks).toEqual([HERO(), richText(2, 'Current'), PEOPLE()] as Block[]);
  });

  test("puts a stored block that fails in skipped, with its key, and its type when it is the library's", () => {
    expect(home?.skipped).toEqual([
      { key: blockKey(3), type: 'rich_text' },
      { key: blockKey(4), type: '' },
    ]);
  });

  test('gives the public picture that the blocks use', () => {
    expect([...(home?.images.keys() ?? [])]).toContain(publicImage);
  });

  test('gives no picture that is still private, though a block names it', () => {
    expect(home?.images.has(privateImage)).toBe(false);
  });

  test('gives no public picture that no block uses', () => {
    expect(home?.images.has(unusedPublicImage)).toBe(false);
  });

  test('sends one query on page_public and one on media_public', () => {
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('page_public');
    expect(queries[1]).toContain('media_public');
  });

  test('reads no table: its statements name neither a page table nor media_asset', () => {
    for (const text of queries) {
      const bare = text.replaceAll('page_public', '').replaceAll('media_public', '');
      expect(bare).not.toMatch(/\bpage\b|page_revision|media_asset/);
    }
  });
});

describe('readPublishedPage of other pages', () => {
  test('gives null for a page with only a draft', async () => {
    expect((await readAsWeb('about')).page).toBeNull();
  });

  test('gives null for a page that was never written', async () => {
    expect((await readAsWeb('mission')).page).toBeNull();
  });

  test('gives an empty map of pictures for a page whose blocks use none', async () => {
    const { page } = await readAsWeb('resources');
    expect(page?.images.size).toBe(0);
    expect(page?.blocks).toEqual([richText(1, 'No pictures')] as Block[]);
    expect(page?.skipped).toEqual([]);
  });
});

describe('the view page_public', () => {
  test('has the columns key, blocks and published_at and no other', async () => {
    const names = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ name: string }>(
        `select a.attname as name from pg_attribute a
          where a.attrelid = 'public.page_public'::regclass and a.attnum > 0 and not a.attisdropped
          order by a.attname`,
      );
      return result.rows.map((row) => row.name);
    });
    expect(names).toEqual(['blocks', 'key', 'published_at']);
  });

  test('holds one row for a page, the current published revision, and none for a page with a draft only', async () => {
    const rows = await withClient(database.urls.web, async (client) => {
      const result = await client.query<{ key: string }>(
        `select key from page_public order by key`,
      );
      return result.rows.map((row) => row.key);
    });
    expect(rows).toEqual(['home', 'resources']);
  });
});
