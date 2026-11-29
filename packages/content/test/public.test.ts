import { describe, expect, test } from 'vitest';

import type { PageKey } from '../src/blocks.ts';
import { readPublishedPage } from '../src/public.ts';

const ASSET = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const OTHER_ASSET = 'fedcba98-7654-4321-8fed-cba987654321';
const COPY = 'a'.repeat(32);

function hero(asset: string): unknown {
  return {
    key: 'b0000000001',
    type: 'hero',
    headline: { en: 'Welcome' },
    picture: { asset, alt: { en: 'A field' } },
  };
}

function variant(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'avif',
    width: 320,
    height: 160,
    bytes: 1000,
    public_name: `${COPY}.avif`,
    ...extra,
  };
}

function mediaRow(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: ASSET, kind: 'image', width: 1000, height: 500, variants: [variant()], ...extra };
}

/** A client answering `page_public` with one row of the given blocks and `media_public` with the given rows. */
function stub(
  blocks: unknown[],
  media: unknown[],
): { client: Parameters<typeof readPublishedPage>[0]; sent: string[] } {
  const sent: string[] = [];
  const client = {
    query: (text: string): Promise<{ rows: unknown[]; rowCount: number }> => {
      sent.push(text);
      const rows = text.includes('page_public')
        ? [{ blocks, published_at: new Date('2026-02-01T10:00:00.000Z') }]
        : text.includes('media_public')
          ? media
          : [];
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  return { client, sent };
}

async function imagesOf(media: unknown[], asset: string = ASSET): Promise<Map<string, unknown>> {
  const { client } = stub([hero(asset)], media);
  const page = await readPublishedPage(client, 'home');
  if (page === null) throw new Error('no page');
  return page.images;
}

describe('readPublishedPage without a database', () => {
  test.each(['nope', '', 'Home', 'home '])(
    'answers null and sends nothing for the key %j',
    async (key) => {
      const { client, sent } = stub([], []);
      expect(await readPublishedPage(client, key as PageKey)).toBeNull();
      expect(sent).toEqual([]);
    },
  );

  test('gives an image of a row with one public variant', async () => {
    const images = await imagesOf([mediaRow()]);
    expect(images.get(ASSET)).toEqual({
      id: ASSET,
      width: 1000,
      height: 500,
      variants: [{ format: 'avif', width: 320, height: 160, name: `${COPY}.avif` }],
    });
  });

  test('leaves out a row whose kind is pdf', async () => {
    expect((await imagesOf([mediaRow({ kind: 'pdf' })])).size).toBe(0);
  });

  test.each([
    ['no public_name', [variant({ public_name: undefined })]],
    ['an empty list', []],
    ['no list', null],
    ['an object, no list', { 0: variant() }],
  ])('leaves out an image whose variants are %s', async (_name, variants) => {
    expect((await imagesOf([mediaRow({ variants })])).size).toBe(0);
  });

  test('keeps of two variants only the one with a public_name', async () => {
    const named = variant({ width: 640, public_name: `${COPY}.webp`, format: 'webp' });
    const unnamed = variant({ public_name: undefined });
    const image = (await imagesOf([mediaRow({ variants: [unnamed, named] })])).get(ASSET) as {
      variants: unknown[];
    };
    expect(image.variants).toEqual([
      { format: 'webp', width: 640, height: 160, name: `${COPY}.webp` },
    ]);
  });

  test.each([
    ['a format that is not avif or webp', { format: 'png' }],
    ['a width that is no number', { width: '320' }],
    ['a height that is no number', { height: null }],
  ])('leaves out a variant with %s', async (_name, change) => {
    const good = variant({ width: 640, public_name: `${'b'.repeat(32)}.avif` });
    const image = (await imagesOf([mediaRow({ variants: [variant(change), good] })])).get(
      ASSET,
    ) as {
      variants: { width: number }[];
    };
    expect(image.variants.map((item) => item.width)).toEqual([640]);
  });

  test.each([
    ['width', { width: null }],
    ['height', { height: null }],
  ])('leaves out an image without %s', async (_name, change) => {
    expect((await imagesOf([mediaRow(change)])).size).toBe(0);
  });

  test('finds an image whose row writes the id in capitals, under the id of the block', async () => {
    const images = await imagesOf([mediaRow({ id: ASSET.toUpperCase() })]);
    expect([...images.keys()]).toEqual([ASSET]);
    expect(images.get(ASSET)).toMatchObject({ id: ASSET });
  });

  test('finds the image of a block that writes the id in capitals, under the id in lower case', async () => {
    const images = await imagesOf([mediaRow()], ASSET.toUpperCase());
    expect([...images.keys()]).toEqual([ASSET]);
    expect(images.has(ASSET.toUpperCase())).toBe(false);
  });

  test('gives no image to an id that no row answers', async () => {
    expect((await imagesOf([mediaRow({ id: OTHER_ASSET })])).size).toBe(0);
  });

  test('reads page_public and media_public and names no table', async () => {
    const { client, sent } = stub([hero(ASSET)], [mediaRow()]);
    await readPublishedPage(client, 'home');
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('page_public');
    expect(sent[1]).toContain('media_public');
    for (const text of sent) {
      expect(text).not.toMatch(/\bpage\b/);
      expect(text).not.toContain('page_revision');
      expect(text).not.toContain('media_asset');
    }
  });
});

// The review's ruling 22 (docs/slices/P1-04.md, "As built, and after the review"): a block left out is
// named by its type only when the type is one of the library's.
describe('readPublishedPage: the name of a block it leaves out', () => {
  test('a hero whose headline is blank is left out and named with its type', async () => {
    const blank = { key: 'b0000000002', type: 'hero', headline: { en: '' } };
    const { client } = stub([blank], []);
    const page = await readPublishedPage(client, 'home');
    expect(page?.blocks).toEqual([]);
    expect(page?.skipped).toEqual([{ key: 'b0000000002', type: 'hero' }]);
  });

  test('a block of a type the library does not have is named with an empty type', async () => {
    const { client } = stub([{ key: 'b0000000003', type: 'carousel' }], []);
    const page = await readPublishedPage(client, 'home');
    expect(page?.skipped).toEqual([{ key: 'b0000000003', type: '' }]);
  });
});
