import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { type MediaClient, originalKey, variantKey } from '../src/assets.ts';
import { MAX_IMAGE_PIXELS } from '../src/kinds.ts';
import { PendingError } from '../src/errors.ts';
import { processAsset, processPending, type ProcessOutcome } from '../src/process.ts';
import { type BlobStore, directoryStore } from '../src/store.ts';
import { acceptUpload } from '../src/upload.ts';
import { type VariantFormat } from '../src/variants.ts';
import {
  animatedWebp,
  brokenPng,
  orientedJpeg,
  plainPdf,
  plainPng,
  pngHeaderOnly,
} from './support/images.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;

interface RowVariant {
  format: VariantFormat;
  width: number;
  height: number;
  bytes: number;
  public_name?: string;
}

interface AssetRow {
  id: string;
  state: string;
  failure: string | null;
  width: number | null;
  height: number | null;
  variants: RowVariant[];
  processed_at: Date | null;
  visibility: string;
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
  root = await mkdtemp(join(tmpdir(), 'media-process-'));
  storeRoot = join(root, 'private');
  await mkdir(storeRoot);
  store = directoryStore(storeRoot);
  await withClient(database.urls.admin, (client) => client.query('delete from media_asset'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// The keys under a store's directory, without the files that hold content types.
async function keysOf(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((path) => !path.startsWith('.types/'))
    .sort();
}

async function rowOf(id: string): Promise<AssetRow> {
  const found = await withClient(
    database.urls.admin,
    async (client) =>
      (await client.query<AssetRow>('select * from media_asset where id = $1', [id])).rows[0],
  );
  if (found === undefined) throw new Error('no such row');
  return found;
}

async function upload(body: Uint8Array, kinds: ('image' | 'pdf')[] = ['image']): Promise<string> {
  const result = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store, body, kinds }),
  );
  return result.id;
}

async function processOne(id: string, using: BlobStore = store) {
  return withClient(database.urls.worker, (client) => processAsset({ client, store: using, id }));
}

/**
 * Waits, on a connection of its own, for the lock on the asset's row, and gives the keys of the store as
 * they are the moment it has the row.
 */
function keysOnceRowIsFree(id: string): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('select id from media_asset where id = $1 for update', [id]);
    const keys = await keysOf(storeRoot);
    await client.query('rollback');
    return keys;
  });
}

/** Resolves once a connection to the test's database waits for a lock. */
async function untilAConnectionWaitsForALock(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await vi.waitFor(
      async () => {
        const { rows } = await client.query<{ waiting: number }>(
          `select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(rows[0]?.waiting).toBeGreaterThan(0);
      },
      { timeout: 10_000, interval: 20 },
    );
  });
}

async function fileOf(key: string) {
  const stored = await store.get(key);
  if (stored === null) throw new Error(`no file at ${key}`);
  return { ...stored, bytes: Buffer.from(await new Response(stored.body).arrayBuffer()) };
}

describe('processAsset of the oriented JPEG', () => {
  test(
    'makes the variants upright, at their recorded sizes, without metadata',
    async () => {
      const jpeg = await orientedJpeg();
      const input = await sharp(jpeg).metadata();
      expect(input.orientation).toBe(6);
      expect(input.exif).toBeDefined();
      expect(input.xmp).toBeDefined();
      const id = await upload(jpeg);

      const outcome = await processOne(id);

      expect(outcome).toEqual({ id, state: 'ready' });
      const row = await rowOf(id);
      expect(row).toMatchObject({ state: 'ready', failure: null, width: 1200, height: 1600 });
      expect(row.processed_at).not.toBeNull();
      const seen = row.variants.map((variant) => `${variant.format}/${variant.width}`).sort();
      expect(seen).toEqual([
        'avif/320',
        'avif/640',
        'avif/960',
        'webp/320',
        'webp/640',
        'webp/960',
      ]);

      for (const variant of row.variants) {
        expect(variant.public_name).toBeUndefined();
        const file = await fileOf(variantKey(id, variant.width, variant.format));
        expect(file.contentType).toBe(`image/${variant.format}`);
        expect(file.size).toBe(variant.bytes);
        expect(file.bytes.length).toBe(variant.bytes);
        const metadata = await sharp(file.bytes).metadata();
        expect(metadata.width).toBe(variant.width);
        expect(metadata.height).toBe(variant.height);
        expect(Math.abs(variant.height - (variant.width * 1600) / 1200)).toBeLessThanOrEqual(1);
        expect(metadata.exif).toBeUndefined();
        expect(metadata.xmp).toBeUndefined();
        expect(metadata.iptc).toBeUndefined();
        expect(metadata.orientation).toBeUndefined();
      }
      expect(await keysOf(storeRoot)).toEqual(
        [
          originalKey(id),
          ...row.variants.map((variant) => variantKey(id, variant.width, variant.format)),
        ].sort(),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps the original as it was uploaded, metadata included',
    async () => {
      const jpeg = await orientedJpeg();
      const id = await upload(jpeg);

      await processOne(id);

      const original = await fileOf(originalKey(id));
      expect(original.bytes.equals(jpeg)).toBe(true);
    },
    LONG_TIMEOUT,
  );
});

describe('processAsset of an image that cannot be made', () => {
  test('a file that starts like a PNG and does not decode ends failed with decode', async () => {
    const id = await upload(brokenPng());

    const outcome = await processOne(id);

    expect(outcome).toEqual({ id, state: 'failed', failure: 'decode' });
    expect(await rowOf(id)).toMatchObject({
      state: 'failed',
      failure: 'decode',
      width: null,
      height: null,
      variants: [],
    });
    expect((await rowOf(id)).processed_at).not.toBeNull();
    expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
  });

  test('a header that declares more pixels than the library allows by its own default ends failed with pixels', async () => {
    // The library's own limit is 0x3FFF squared, about 268 million pixels; this header declares 400 million.
    expect(20_000 * 20_000).toBeGreaterThan(0x3fff ** 2);
    const header = pngHeaderOnly(20_000, 20_000);
    expect(header.length).toBeLessThan(1024);
    const id = await upload(header);

    const outcome = await processOne(id);

    expect(outcome).toEqual({ id, state: 'failed', failure: 'pixels' });
    expect(await rowOf(id)).toMatchObject({ state: 'failed', failure: 'pixels', variants: [] });
    expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
  });

  test(
    'an image whose row says PNG and whose original is a JPEG ends failed with decode, with no variant',
    async () => {
      const jpeg = await orientedJpeg();
      expect((await sharp(jpeg).metadata()).format).toBe('jpeg');
      const id = await upload(jpeg);
      await withClient(database.urls.admin, (client) =>
        client.query(`update media_asset set content_type = 'image/png' where id = $1`, [id]),
      );

      const outcome = await processOne(id);

      expect(outcome).toEqual({ id, state: 'failed', failure: 'decode' });
      expect(await rowOf(id)).toMatchObject({
        state: 'failed',
        failure: 'decode',
        width: null,
        height: null,
        variants: [],
      });
      expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
    },
    LONG_TIMEOUT,
  );

  test('a pending image whose original is not in the store ends failed with missing', async () => {
    const id = await upload(await plainPng(400, 300));
    await store.delete(originalKey(id));

    const outcome = await processOne(id);

    expect(outcome).toEqual({ id, state: 'failed', failure: 'missing' });
    const row = await rowOf(id);
    expect(row).toMatchObject({ state: 'failed', failure: 'missing', variants: [] });
    expect(row.processed_at).not.toBeNull();
    expect(await keysOf(storeRoot)).toEqual([]);
  });

  test('a header that declares more pixels than the limit ends failed with pixels', async () => {
    expect(10_000 * 10_000).toBeGreaterThan(MAX_IMAGE_PIXELS);
    const header = pngHeaderOnly(10_000, 10_000);
    expect(header.length).toBeLessThan(1024);
    const id = await upload(header);

    const outcome = await processOne(id);

    expect(outcome).toEqual({ id, state: 'failed', failure: 'pixels' });
    expect(await rowOf(id)).toMatchObject({ state: 'failed', failure: 'pixels', variants: [] });
    expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
  });
});

describe('processAsset of each accepted image type', () => {
  test(
    'makes the variants of an AVIF and of a WebP, whose header reads as the type each was accepted as',
    async () => {
      const source = sharp({
        create: { width: 400, height: 300, channels: 3, background: { r: 90, g: 140, b: 30 } },
      });
      const avif = await source.clone().avif().toBuffer();
      const webp = await source.clone().webp().toBuffer();
      expect(await sharp(avif).metadata()).toMatchObject({ format: 'heif', compression: 'av1' });
      expect((await sharp(webp).metadata()).format).toBe('webp');

      for (const body of [avif, webp]) {
        const id = await upload(body);
        expect(await processOne(id)).toEqual({ id, state: 'ready' });
      }
    },
    LONG_TIMEOUT,
  );
});

describe('processAsset of an animated image', () => {
  test(
    'takes the first frame: each variant is one frame',
    async () => {
      const webp = await animatedWebp();
      expect((await sharp(webp, { pages: -1 }).metadata()).pages).toBe(2);
      const id = await upload(webp);

      const outcome = await processOne(id);

      expect(outcome).toEqual({ id, state: 'ready' });
      const row = await rowOf(id);
      expect(row.variants.length).toBeGreaterThan(0);
      for (const variant of row.variants) {
        const file = await fileOf(variantKey(id, variant.width, variant.format));
        const metadata = await sharp(file.bytes, { pages: -1 }).metadata();
        expect(metadata.pages ?? 1).toBe(1);
      }
    },
    LONG_TIMEOUT,
  );
});

describe('processAsset of an asset that is not pending', () => {
  test(
    'returns null and changes neither the row nor the store for a ready, a failed and a PDF asset',
    async () => {
      const readyId = await upload(await plainPng(700, 500));
      await processOne(readyId);
      const failedId = await upload(brokenPng());
      await processOne(failedId);
      const pdfId = await upload(plainPdf(), ['pdf']);

      const rowsBefore = await Promise.all([readyId, failedId, pdfId].map((id) => rowOf(id)));
      const keysBefore = await keysOf(storeRoot);

      for (const id of [readyId, failedId, pdfId]) {
        expect(await processOne(id)).toBeNull();
      }

      expect(await Promise.all([readyId, failedId, pdfId].map((id) => rowOf(id)))).toEqual(
        rowsBefore,
      );
      expect(await keysOf(storeRoot)).toEqual(keysBefore);
    },
    LONG_TIMEOUT,
  );

  test('returns null for an id that is not there', async () => {
    expect(await processOne('3f6c1e0a-5b0e-4d6a-8a53-0c2f6d6f7a11')).toBeNull();
  });
});

describe('processPending', () => {
  test(
    'two runs started at once give each pending image one outcome between them',
    async () => {
      const ids: string[] = [];
      for (let index = 0; index < 6; index += 1) {
        ids.push(await upload(await plainPng(400 + index, 300)));
      }

      const [first, second] = await Promise.all([
        withClient(database.urls.worker, (client) => processPending({ client, store, limit: 6 })),
        withClient(database.urls.worker, (client) => processPending({ client, store, limit: 6 })),
      ]);

      const outcomes = [...first, ...second];
      expect(outcomes).toHaveLength(6);
      expect(outcomes.map((outcome) => outcome.id).sort()).toEqual([...ids].sort());
      expect(outcomes.every((outcome) => outcome.state === 'ready')).toBe(true);
      for (const id of ids) {
        expect((await rowOf(id)).state).toBe('ready');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'takes the oldest first, stops at the limit and stops early when none is left',
    async () => {
      const ids: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        ids.push(await upload(await plainPng(400, 300 + index)));
      }

      const some = await withClient(database.urls.worker, (client) =>
        processPending({ client, store, limit: 2 }),
      );
      expect(some.map((outcome) => outcome.id)).toEqual([ids[0], ids[1]]);
      expect((await rowOf(ids[2] ?? '')).state).toBe('pending');

      const rest = await withClient(database.urls.worker, (client) =>
        processPending({ client, store, limit: 10 }),
      );
      expect(rest.map((outcome) => outcome.id)).toEqual([ids[2]]);

      const none = await withClient(database.urls.worker, (client) =>
        processPending({ client, store, limit: 10 }),
      );
      expect(none).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'reports a failed image among the outcomes and carries on',
    async () => {
      const brokenId = await upload(brokenPng());
      const goodId = await upload(await plainPng(400, 300));

      const outcomes = await withClient(database.urls.worker, (client) =>
        processPending({ client, store, limit: 10 }),
      );

      expect(outcomes).toEqual([
        { id: brokenId, state: 'failed', failure: 'decode' },
        { id: goodId, state: 'ready' },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('processAsset when the store fails', () => {
  test(
    'leaves the asset pending, no variant in the store, and throws the error',
    async () => {
      const id = await upload(await plainPng(1000, 700));
      const failure = new Error('the medium refused a write');
      let puts = 0;
      const failing: BlobStore = {
        get: (key) => store.get(key),
        delete: (key) => store.delete(key),
        put: async (key, body, contentType) => {
          puts += 1;
          if (puts === 3) throw failure;
          await store.put(key, body, contentType);
        },
      };

      await expect(processOne(id, failing)).rejects.toBe(failure);

      expect(puts).toBe(3);
      expect(await rowOf(id)).toMatchObject({
        state: 'pending',
        failure: null,
        width: null,
        height: null,
        variants: [],
      });
      expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
    },
    LONG_TIMEOUT,
  );

  test(
    'removes the variants it wrote before it lets go of the row',
    async () => {
      const id = await upload(await plainPng(1000, 700));
      const failure = new Error('the medium refused a write');
      let puts = 0;
      let waiter: Promise<string[]> | undefined;
      const failing: BlobStore = {
        get: (key) => store.get(key),
        // Slowed, so that a removal made after the row is let go would come after the waiting
        // connection has looked at the store.
        delete: async (key) => {
          await new Promise((resolve) => setTimeout(resolve, 250));
          await store.delete(key);
        },
        put: async (key, body, contentType) => {
          puts += 1;
          if (puts === 3) {
            waiter = keysOnceRowIsFree(id);
            await untilAConnectionWaitsForALock();
            throw failure;
          }
          await store.put(key, body, contentType);
        },
      };

      await expect(processOne(id, failing)).rejects.toBe(failure);

      expect(puts).toBe(3);
      expect(await waiter).toEqual([originalKey(id)]);
      expect(await rowOf(id)).toMatchObject({ state: 'pending', variants: [] });
      expect(await keysOf(storeRoot)).toEqual([originalKey(id)]);
    },
    LONG_TIMEOUT,
  );

  test(
    'removes no variant when the commit itself fails',
    async () => {
      const id = await upload(await plainPng(1000, 700));
      const failure = new Error('the connection ended during the commit');

      await expect(
        withClient(database.urls.worker, (client) =>
          processAsset({
            // A connection whose COMMIT fails: whether it took effect is then not known to the caller.
            client: {
              query: ((text: string, values?: unknown[]) =>
                text === 'commit'
                  ? Promise.reject(failure)
                  : client.query(text, values)) as MediaClient['query'],
            },
            store,
            id,
          }),
        ),
      ).rejects.toBe(failure);

      // The commit was never sent, so the row was rolled back; the variants written are still there.
      expect((await rowOf(id)).state).toBe('pending');
      const variants = (await keysOf(storeRoot)).filter((key) => key !== originalKey(id));
      // 1000 pixels wide: 320, 640 and 960, each in AVIF and WebP.
      expect(variants).toHaveLength(6);
    },
    LONG_TIMEOUT,
  );

  test(
    'processPending throws the error after what it has committed',
    async () => {
      const firstId = await upload(await plainPng(300, 200));
      const secondId = await upload(await plainPng(1000, 700));
      const failure = new Error('the medium refused a write');
      const failing: BlobStore = {
        get: (key) => store.get(key),
        delete: (key) => store.delete(key),
        put: async (key, body, contentType) => {
          if (key.startsWith(`${secondId}/`) && key !== originalKey(secondId)) throw failure;
          await store.put(key, body, contentType);
        },
      };

      const thrown = await withClient(database.urls.worker, (client) =>
        processPending({ client, store: failing, limit: 10 }),
      ).then(
        () => undefined,
        (error: unknown) => error,
      );

      // The error says what the round processed, and carries what stopped the other image.
      expect(thrown).toBeInstanceOf(PendingError);
      expect((thrown as PendingError<ProcessOutcome>).first).toBe(failure);
      expect((thrown as PendingError<ProcessOutcome>).outcomes).toEqual([
        { id: firstId, state: 'ready' },
      ]);
      expect((thrown as Error).message).not.toContain('medium');

      expect((await rowOf(firstId)).state).toBe('ready');
      expect((await rowOf(secondId)).state).toBe('pending');
      expect((await keysOf(storeRoot)).filter((key) => key.startsWith(`${secondId}/`))).toEqual([
        originalKey(secondId),
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'processPending passes over an image that fails each time, processes the others and then throws',
    async () => {
      const ids: string[] = [];
      for (let index = 0; index < 3; index += 1) {
        ids.push(await upload(await plainPng(400, 300 + index)));
      }
      const [oldest = '', second = '', third = ''] = ids;
      const failure = new Error('the medium could not be read');
      let claimsOfOldest = 0;
      const failing: BlobStore = {
        get: (key) => {
          if (key === originalKey(oldest)) {
            claimsOfOldest += 1;
            return Promise.reject(failure);
          }
          return store.get(key);
        },
        delete: (key) => store.delete(key),
        put: (key, body, contentType) => store.put(key, body, contentType),
      };

      const thrown = await withClient(database.urls.worker, (client) =>
        processPending({ client, store: failing, limit: 10 }),
      ).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(thrown).toBeInstanceOf(PendingError);
      expect((thrown as PendingError<ProcessOutcome>).first).toBe(failure);
      expect((thrown as PendingError<ProcessOutcome>).outcomes).toEqual([
        { id: second, state: 'ready' },
        { id: third, state: 'ready' },
      ]);

      expect(claimsOfOldest).toBe(1);
      expect(await rowOf(oldest)).toMatchObject({ state: 'pending', failure: null, variants: [] });
      expect((await rowOf(second)).state).toBe('ready');
      expect((await rowOf(third)).state).toBe('ready');
      expect((await keysOf(storeRoot)).filter((key) => key.startsWith(`${oldest}/`))).toEqual([
        originalKey(oldest),
      ]);
    },
    LONG_TIMEOUT,
  );
});
