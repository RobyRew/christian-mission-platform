import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const CHECK_VIOLATION = '23514';
const INSUFFICIENT_PRIVILEGE = '42501';
const HASH = 'a'.repeat(64);
const COPY = 'b'.repeat(32);

type Columns = Record<string, unknown>;

let database: Migrated;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await withClient(database.urls.admin, (client) => client.query('delete from media_asset'));
});

function variant(extra: Columns = {}): Columns {
  return { format: 'avif', width: 320, height: 160, bytes: 1000, ...extra };
}

function row(columns: Columns): Columns {
  return {
    kind: 'image',
    content_type: 'image/png',
    hash: HASH,
    byte_size: 10,
    state: 'pending',
    ...columns,
  };
}

// A ready image 1000 pixels wide with one variant of 320.
function readyImage(columns: Columns = {}): Columns {
  return row({
    state: 'ready',
    width: 1000,
    height: 500,
    variants: [variant()],
    processed_at: new Date(),
    ...columns,
  });
}

function publicImage(columns: Columns = {}): Columns {
  return readyImage({
    visibility: 'public',
    published_at: new Date(),
    variants: [variant({ public_name: `${COPY}.avif` })],
    ...columns,
  });
}

function readyPdf(columns: Columns = {}): Columns {
  return row({ kind: 'pdf', content_type: 'application/pdf', state: 'ready', ...columns });
}

function publicPdf(columns: Columns = {}): Columns {
  return readyPdf({
    visibility: 'public',
    published_at: new Date(),
    public_name: `${COPY}.pdf`,
    ...columns,
  });
}

function insertion(columns: Columns): { text: string; values: unknown[] } {
  const names = Object.keys(columns);
  const values = names.map((name) => {
    const value = columns[name];
    return name === 'variants' ? JSON.stringify(value) : value;
  });
  const marks = names.map((name, index) =>
    name === 'variants' ? `$${String(index + 1)}::jsonb` : `$${String(index + 1)}`,
  );
  return {
    text: `insert into media_asset (${names.join(', ')}) values (${marks.join(', ')}) returning id`,
    values,
  };
}

async function insertAs(url: string, columns: Columns): Promise<string> {
  const { text, values } = insertion(columns);
  return withClient(url, async (client) => {
    const inserted = await client.query<{ id: string }>(text, values);
    return inserted.rows[0]?.id ?? '';
  });
}

interface Refusal {
  code: string;
  constraint: string | undefined;
}

// What the error of a statement says; fails the test when the statement succeeds.
async function refusal(url: string, text: string, values: unknown[] = []): Promise<Refusal> {
  try {
    await withClient(url, (client) => client.query(text, values));
  } catch (error) {
    const found = error as { code?: string; constraint?: string };
    return { code: found.code ?? 'no-code', constraint: found.constraint };
  }
  throw new Error(`the statement was not refused: ${text}`);
}

async function refusedInsert(columns: Columns): Promise<Refusal> {
  const { text, values } = insertion(columns);
  return refusal(database.urls.app, text, values);
}

describe('media_asset checks', () => {
  test('accepts the valid rows the refusals below are made from', async () => {
    const accepted = [
      row({}),
      row({ name: 'a'.repeat(200) }),
      readyImage(),
      readyImage({ variants: [variant(), variant({ format: 'webp' }), variant({ width: 640 })] }),
      publicImage(),
      readyPdf(),
      publicPdf(),
      row({ state: 'failed', failure: 'decode', processed_at: new Date() }),
      row({ state: 'failed', failure: 'pixels', processed_at: new Date() }),
    ];
    for (const columns of accepted) {
      expect(await insertAs(database.urls.app, columns)).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  const cases: [string, () => Columns][] = [
    ['a kind outside the list', () => row({ kind: 'video' })],
    ['a content type outside the list', () => row({ content_type: 'image/gif' })],
    ['a state outside the list', () => row({ state: 'queued' })],
    ['a failure outside the list', () => row({ state: 'failed', failure: 'oops' })],
    ['a visibility outside the list', () => readyImage({ visibility: 'hidden' })],
    ['an image type with kind pdf', () => readyPdf({ content_type: 'image/png' })],
    ['a PDF type with kind image', () => row({ content_type: 'application/pdf' })],
    ['a hash in capitals', () => row({ hash: 'A'.repeat(64) })],
    ['a hash of 63 characters', () => row({ hash: 'a'.repeat(63) })],
    ['a byte size of 0', () => row({ byte_size: 0 })],
    ['a name with a line feed', () => row({ name: 'one\ntwo' })],
    ['a name of 201 characters', () => row({ name: 'a'.repeat(201) })],
    ['a name with a slash', () => row({ name: 'one/two' })],
    ['a failed row without a failure', () => row({ state: 'failed' })],
    ['a ready row with a failure', () => readyImage({ failure: 'decode' })],
    ['a pending PDF', () => readyPdf({ state: 'pending' })],
    [
      'a public asset that is not ready',
      () => row({ visibility: 'public', published_at: new Date() }),
    ],
    ['a public asset without published_at', () => publicImage({ published_at: null })],
    ['a private asset with published_at', () => readyImage({ published_at: new Date() })],
    ['a ready image without dimensions', () => readyImage({ width: null, height: null })],
    ['a ready image with a width and no height', () => readyImage({ height: null })],
    ['a ready image without variants', () => readyImage({ variants: [] })],
    ['a pending image with dimensions', () => row({ width: 100, height: 100 })],
    ['a pending image with a variant', () => row({ variants: [variant()] })],
    ['a PDF with a variant', () => readyPdf({ variants: [variant()] })],
    ['a PDF with dimensions', () => readyPdf({ width: 10, height: 10 })],
    ['a variant wider than the source', () => readyImage({ variants: [variant({ width: 1290 })] })],
    [
      'a variant with an unknown format',
      () => readyImage({ variants: [variant({ format: 'gif' })] }),
    ],
    ['a variant with an unknown key', () => readyImage({ variants: [variant({ extra: 1 })] })],
    ['a variant with a height of 0', () => readyImage({ variants: [variant({ height: 0 })] })],
    ['a variant with a fractional size', () => readyImage({ variants: [variant({ bytes: 1.5 })] })],
    ['a variant that is not an object', () => readyImage({ variants: [7] })],
    [
      'a variant with a public name of another format',
      () => publicImage({ variants: [variant({ public_name: `${COPY}.webp` })] }),
    ],
    [
      'a variant with a public name that is not a hash',
      () => publicImage({ variants: [variant({ public_name: 'photo.avif' })] }),
    ],
    [
      'two variants of one format and width',
      () => readyImage({ variants: [variant(), variant({ height: 161 })] }),
    ],
    [
      'more than twelve variants',
      () =>
        readyImage({
          variants: Array.from({ length: 13 }, (_, index) => variant({ width: index + 1 })),
        }),
    ],
    ['a private PDF with a public name', () => readyPdf({ public_name: `${COPY}.pdf` })],
    [
      'a private image with a variant that has a public name',
      () => readyImage({ variants: [variant({ public_name: `${COPY}.avif` })] }),
    ],
    ['a public PDF without a public name', () => publicPdf({ public_name: null })],
    ['an image with a public name of its own', () => publicImage({ public_name: `${COPY}.pdf` })],
    [
      'a public image with a variant without a public name',
      () => publicImage({ variants: [variant()] }),
    ],
  ];

  test.each(cases)('refuses %s', async (_name, build) => {
    expect((await refusedInsert(build())).code).toBe(CHECK_VIOLATION);
  });

  test.each<[string, Columns]>([
    ['media_asset_type', readyPdf({ content_type: 'image/png' })],
    ['media_asset_failure', row({ state: 'failed' })],
    ['media_asset_pdf', readyPdf({ state: 'pending' })],
    ['media_asset_image', readyImage({ variants: [] })],
    ['media_asset_public_ready', row({ visibility: 'public', published_at: new Date() })],
    ['media_asset_published', publicImage({ published_at: null })],
    ['media_asset_variants', readyImage({ variants: [variant({ width: 1290 })] })],
    ['media_asset_names', readyImage({ variants: [variant({ public_name: `${COPY}.avif` })] })],
    ['media_asset_dimensions', readyImage({ height: null })],
    ['media_asset_public_name_pdf', publicImage({ public_name: `${COPY}.pdf` })],
  ])('reports the constraint %s', async (constraint, columns) => {
    expect((await refusedInsert(columns)).constraint).toBe(constraint);
  });
});

describe('rights on media_asset', () => {
  test('app_rw inserts, selects, updates and deletes', async () => {
    const id = await insertAs(database.urls.app, row({}));

    await withClient(database.urls.app, async (client) => {
      const found = await client.query('select id from media_asset where id = $1', [id]);
      expect(found.rows).toHaveLength(1);
      await client.query(`update media_asset set name = 'renamed.png' where id = $1`, [id]);
      await client.query(
        `update media_asset
            set state = 'ready', width = 100, height = 100,
                variants = '[{"format":"webp","width":100,"height":100,"bytes":5}]'::jsonb
          where id = $1`,
        [id],
      );
      await client.query(
        `update media_asset
            set visibility = 'public', published_at = now(),
                variants = $2::jsonb
          where id = $1`,
        [
          id,
          JSON.stringify([
            { format: 'webp', width: 100, height: 100, bytes: 5, public_name: `${COPY}.webp` },
          ]),
        ],
      );
      const deleted = await client.query('delete from media_asset where id = $1', [id]);
      expect(deleted.rowCount).toBe(1);
    });
  });

  test('worker_rw selects and updates what processing writes, and no more', async () => {
    const id = await insertAs(database.urls.app, row({}));

    await withClient(database.urls.worker, async (client) => {
      const found = await client.query('select * from media_asset where id = $1', [id]);
      expect(found.rows).toHaveLength(1);
      const updated = await client.query(
        `update media_asset
            set state = 'ready', width = 100, height = 100, failure = null, processed_at = now(),
                variants = '[{"format":"webp","width":100,"height":100,"bytes":5}]'::jsonb
          where id = $1`,
        [id],
      );
      expect(updated.rowCount).toBe(1);
    });
    const state = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ state: string }>(
        'select state from media_asset where id = $1',
        [id],
      );
      return result.rows[0]?.state;
    });
    expect(state).toBe('ready');

    const insert = insertion(row({}));
    expect((await refusal(database.urls.worker, insert.text, insert.values)).code).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(
      (await refusal(database.urls.worker, 'delete from media_asset where id = $1', [id])).code,
    ).toBe(INSUFFICIENT_PRIVILEGE);
    expect(
      (
        await refusal(
          database.urls.worker,
          `update media_asset set visibility = 'public', published_at = now() where id = $1`,
          [id],
        )
      ).code,
    ).toBe(INSUFFICIENT_PRIVILEGE);
    expect(
      (
        await refusal(database.urls.worker, 'update media_asset set hash = $2 where id = $1', [
          id,
          'c'.repeat(64),
        ])
      ).code,
    ).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('web_ro cannot select the table', async () => {
    await insertAs(database.urls.app, row({}));

    expect((await refusal(database.urls.web, 'select id from media_asset')).code).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect((await refusal(database.urls.web, 'select count(*) from media_asset')).code).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
  });
});

describe('the view media_public', () => {
  test('gives web_ro exactly the public, ready assets', async () => {
    const publicImageId = await insertAs(database.urls.app, publicImage());
    const publicPdfId = await insertAs(database.urls.app, publicPdf());
    await insertAs(database.urls.app, readyImage());
    await insertAs(database.urls.app, readyPdf());
    await insertAs(database.urls.app, row({}));
    await insertAs(database.urls.app, row({ state: 'failed', failure: 'decode' }));

    const seen = await withClient(database.urls.web, async (client) => {
      const result = await client.query<{ id: string; public_name: string | null }>(
        'select * from media_public',
      );
      return result.rows;
    });

    expect(seen.map((found) => found.id).sort()).toEqual([publicImageId, publicPdfId].sort());
    expect(seen.find((found) => found.id === publicPdfId)?.public_name).toBe(`${COPY}.pdf`);
  });

  test('has the columns id, kind, content_type, width, height, variants and public_name only', async () => {
    const fields = await withClient(database.urls.web, async (client) => {
      const result = await client.query('select * from media_public');
      return result.fields.map((field) => field.name);
    });

    expect([...fields].sort()).toEqual(
      ['content_type', 'height', 'id', 'kind', 'public_name', 'variants', 'width'].sort(),
    );
  });

  test('shows the variants with the names of their public copies', async () => {
    const id = await insertAs(database.urls.app, publicImage());

    const found = await withClient(database.urls.web, async (client) => {
      const result = await client.query<{ variants: Columns[] }>(
        'select variants from media_public where id = $1',
        [id],
      );
      return result.rows[0];
    });

    expect(found?.variants).toEqual([variant({ public_name: `${COPY}.avif` })]);
  });
});
