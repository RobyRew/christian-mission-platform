import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { originalKey } from '../src/assets.ts';
import { MAX_IMAGE_BYTES } from '../src/kinds.ts';
import { type BlobStore, directoryStore } from '../src/store.ts';
import { acceptUpload } from '../src/upload.ts';
import { orientedJpeg, plainPdf } from './support/images.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const FOREIGN_KEY_VIOLATION = '23503';
const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const GIF_SIGNATURE = new TextEncoder().encode('GIF89a');
const CHUNK = 65_536;

interface AssetRow {
  id: string;
  kind: string;
  content_type: string;
  hash: string;
  byte_size: string;
  name: string | null;
  width: number | null;
  height: number | null;
  state: string;
  failure: string | null;
  variants: unknown[];
  uploaded_by: string | null;
}

let database: Migrated;
let root: string;
let store: BlobStore;
let storeRoot: string;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'media-upload-'));
  storeRoot = join(root, 'private');
  await mkdir(storeRoot);
  store = directoryStore(storeRoot);
  await withClient(database.urls.admin, (client) => client.query('delete from media_asset'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Every file under a store's directory, as paths relative to it, temporary and type files included.
async function filesOf(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

async function rowsOf(): Promise<AssetRow[]> {
  return withClient(
    database.urls.admin,
    async (client) =>
      (await client.query<AssetRow>('select * from media_asset order by created_at')).rows,
  );
}

async function accept(body: Uint8Array | ReadableStream<Uint8Array>, kinds: ('image' | 'pdf')[]) {
  return withClient(database.urls.app, (client) => acceptUpload({ client, store, body, kinds }));
}

function startingWith(signature: Uint8Array, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(signature);
  return bytes;
}

describe('acceptUpload of an image', () => {
  test('stores the original unchanged and inserts a pending row with its hash, size and type', async () => {
    const jpeg = await orientedJpeg();

    const result = await accept(jpeg, ['image']);

    expect(result).toMatchObject({
      kind: 'image',
      contentType: 'image/jpeg',
      byteSize: jpeg.length,
      state: 'pending',
      hash: createHash('sha256').update(jpeg).digest('hex'),
    });
    const stored = await store.get(originalKey(result.id));
    expect(stored?.contentType).toBe('image/jpeg');
    expect(stored?.size).toBe(jpeg.length);
    const bytes = Buffer.from(await new Response(stored?.body).arrayBuffer());
    expect(bytes.equals(jpeg)).toBe(true);

    const rows = await rowsOf();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.id,
      kind: 'image',
      content_type: 'image/jpeg',
      hash: createHash('sha256').update(jpeg).digest('hex'),
      state: 'pending',
      failure: null,
      width: null,
      height: null,
      variants: [],
      uploaded_by: null,
    });
    expect(Number(rows[0]?.byte_size)).toBe(jpeg.length);
  });

  test('reads a body that is a stream as it reads a Uint8Array', async () => {
    const jpeg = await orientedJpeg();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < jpeg.length; at += 1000) {
          controller.enqueue(new Uint8Array(jpeg.subarray(at, at + 1000)));
        }
        controller.close();
      },
    });

    const result = await accept(stream, ['image']);

    expect(result.hash).toBe(createHash('sha256').update(jpeg).digest('hex'));
    expect(result.byteSize).toBe(jpeg.length);
    const stored = await store.get(originalKey(result.id));
    expect(Buffer.from(await new Response(stored?.body).arrayBuffer()).equals(jpeg)).toBe(true);
  });

  test('keeps the cleaned name and the uploader, and the type comes from the bytes alone', async () => {
    const person = await withClient(database.urls.admin, async (client) => {
      const inserted = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
      );
      return inserted.rows[0]?.id ?? '';
    });

    const result = await withClient(database.urls.app, async (client) =>
      acceptUpload({
        client,
        store,
        body: await orientedJpeg(),
        kinds: ['image'],
        name: ' dir/‮photo\u0007.png ',
        uploadedBy: person,
      }),
    );

    const rows = await rowsOf();
    expect(rows[0]).toMatchObject({
      id: result.id,
      name: 'dirphoto.png',
      uploaded_by: person,
      content_type: 'image/jpeg',
    });
  });
});

describe('acceptUpload refusals', () => {
  test('an image of one byte over the limit is refused as too large and leaves nothing', async () => {
    const body = startingWith(PNG_SIGNATURE, MAX_IMAGE_BYTES + 1);

    await expect(accept(body, ['image'])).rejects.toMatchObject({
      name: 'UploadError',
      code: 'too_large',
    });

    expect(await filesOf(storeRoot)).toEqual([]);
    expect(await rowsOf()).toEqual([]);
  });

  test(
    'an image of exactly the limit is accepted',
    async () => {
      const body = startingWith(PNG_SIGNATURE, MAX_IMAGE_BYTES);

      const result = await accept(body, ['image']);

      expect(result.byteSize).toBe(MAX_IMAGE_BYTES);
      expect(result.state).toBe('pending');
    },
    LONG_TIMEOUT,
  );

  test('a body that starts like a GIF is refused as type and leaves nothing', async () => {
    const body = startingWith(GIF_SIGNATURE, 2048);

    await expect(accept(body, ['image', 'pdf'])).rejects.toMatchObject({
      name: 'UploadError',
      code: 'type',
    });

    expect(await filesOf(storeRoot)).toEqual([]);
    expect(await rowsOf()).toEqual([]);
  });

  test('an empty body is refused as type', async () => {
    await expect(accept(new Uint8Array(0), ['image', 'pdf'])).rejects.toMatchObject({
      code: 'type',
    });
    expect(await rowsOf()).toEqual([]);
  });

  test(
    'an endless stream is cancelled soon after the limit and refused as too large',
    async () => {
      let given = 0;
      let cancelled = false;
      let first = true;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            const chunk = new Uint8Array(CHUNK);
            if (first) {
              chunk.set(PNG_SIGNATURE);
              first = false;
            }
            given += chunk.length;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 },
      );

      await expect(accept(body, ['image'])).rejects.toMatchObject({ code: 'too_large' });

      await vi.waitFor(() => {
        expect(cancelled).toBe(true);
      });
      expect(given).toBeLessThanOrEqual(MAX_IMAGE_BYTES + CHUNK);
      expect(await filesOf(storeRoot)).toEqual([]);
      expect(await rowsOf()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test('a connection inside a transaction is refused as in_transaction before anything is read or stored', async () => {
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(startingWith(PNG_SIGNATURE, 1024));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    let puts = 0;
    const counting: BlobStore = {
      get: (key) => store.get(key),
      delete: (key) => store.delete(key),
      put: (key, given, contentType) => {
        puts += 1;
        return store.put(key, given, contentType);
      },
    };

    await withClient(database.urls.app, async (client) => {
      // A value that lasts only as long as the transaction: still there afterwards, the transaction was
      // neither committed nor rolled back.
      await client.query('begin');
      await client.query(`select set_config('media.marker', 'open', true)`);

      await expect(
        acceptUpload({ client, store: counting, body, kinds: ['image'] }),
      ).rejects.toMatchObject({ name: 'AssetError', code: 'in_transaction' });

      const marker = await client.query<{ value: string | null }>(
        `select current_setting('media.marker', true) as value`,
      );
      expect(marker.rows[0]?.value).toBe('open');
      const inside = await client.query<{ count: string }>('select count(*) from media_asset');
      expect(inside.rows[0]?.count).toBe('0');
      await client.query('rollback');
    });

    expect(pulls).toBe(0);
    expect(puts).toBe(0);
    expect(await filesOf(storeRoot)).toEqual([]);
    expect(await rowsOf()).toEqual([]);
  });

  test('an uploader that is no person throws and leaves no original in the store', async () => {
    const jpeg = await orientedJpeg();

    await expect(
      withClient(database.urls.app, (client) =>
        acceptUpload({ client, store, body: jpeg, kinds: ['image'], uploadedBy: randomUUID() }),
      ),
    ).rejects.toMatchObject({ code: FOREIGN_KEY_VIOLATION });

    expect(await filesOf(storeRoot)).toEqual([]);
    expect(await rowsOf()).toEqual([]);
  });
});

describe('acceptUpload of a PDF', () => {
  test('is refused as type where only images are allowed', async () => {
    await expect(accept(plainPdf(), ['image'])).rejects.toMatchObject({ code: 'type' });

    expect(await filesOf(storeRoot)).toEqual([]);
    expect(await rowsOf()).toEqual([]);
  });

  test('is accepted ready, with no variant and no dimensions, where PDFs are allowed', async () => {
    const pdf = plainPdf();

    const result = await accept(pdf, ['pdf']);

    expect(result).toMatchObject({
      kind: 'pdf',
      contentType: 'application/pdf',
      state: 'ready',
      byteSize: pdf.length,
    });
    const rows = await rowsOf();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: result.id,
      state: 'ready',
      variants: [],
      width: null,
      height: null,
    });
    const stored = await store.get(originalKey(result.id));
    expect(stored?.contentType).toBe('application/pdf');
  });
});
