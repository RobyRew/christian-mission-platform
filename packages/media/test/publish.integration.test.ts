import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { type MediaClient, originalKey, variantKey } from '../src/assets.ts';
import { processAsset } from '../src/process.ts';
import { publishAsset, withdrawAsset } from '../src/publish.ts';
import { directoryStore, type MediaStores } from '../src/store.ts';
import { acceptUpload } from '../src/upload.ts';
import { publicName, type VariantFormat } from '../src/variants.ts';
import { brokenPng, plainPdf, plainPng } from './support/images.ts';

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
  visibility: string;
  state: string;
  public_name: string | null;
  variants: RowVariant[];
  published_at: Date | null;
}

let database: Migrated;
let root: string;
let privateRoot: string;
let publicRoot: string;
let stores: MediaStores;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'media-publish-'));
  privateRoot = join(root, 'private');
  publicRoot = join(root, 'public');
  await mkdir(privateRoot);
  await mkdir(publicRoot);
  stores = { private: directoryStore(privateRoot), public: directoryStore(publicRoot) };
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

// Every file and directory under a store's directory, type files and directories included.
async function everythingUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .map((entry) => {
      const path = relative(directory, join(entry.parentPath, entry.name));
      return entry.isDirectory() ? `${path}/` : path;
    })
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
    acceptUpload({ client, store: stores.private, body, kinds }),
  );
  return result.id;
}

async function readyImage(width = 700, height = 500): Promise<string> {
  const id = await upload(await plainPng(width, height));
  const outcome = await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  expect(outcome).toEqual({ id, state: 'ready' });
  return id;
}

function publish(id: string) {
  return withClient(database.urls.app, (client) => publishAsset({ client, stores, id }));
}

function withdraw(id: string) {
  return withClient(database.urls.app, (client) => withdrawAsset({ client, stores, id }));
}

async function bytesAt(store: MediaStores['private'], key: string): Promise<Buffer> {
  const stored = await store.get(key);
  if (stored === null) throw new Error(`no file at ${key}`);
  return Buffer.from(await new Response(stored.body).arrayBuffer());
}

describe('publishAsset of a ready image', () => {
  test(
    'copies each variant under the name of its bytes, never the original',
    async () => {
      const id = await readyImage();
      const before = await rowOf(id);
      expect(before.variants).toHaveLength(4);

      const published = await publish(id);

      const row = await rowOf(id);
      expect(row.visibility).toBe('public');
      expect(row.published_at).not.toBeNull();
      expect(published).toMatchObject({ id, visibility: 'public' });
      expect(published.publishedAt).not.toBeNull();
      const names: string[] = [];
      for (const variant of row.variants) {
        const privateBytes = await bytesAt(
          stores.private,
          variantKey(id, variant.width, variant.format),
        );
        const expected = publicName(privateBytes, variant.format);
        expect(variant.public_name).toBe(expected);
        names.push(expected);
        const copy = await stores.public.get(expected);
        expect(copy?.contentType).toBe(`image/${variant.format}`);
        expect(Buffer.from(await new Response(copy?.body).arrayBuffer()).equals(privateBytes)).toBe(
          true,
        );
      }
      expect(await keysOf(publicRoot)).toEqual([...new Set(names)].sort());
      const original = await bytesAt(stores.private, originalKey(id));
      expect(await stores.public.get(publicName(original, 'png'))).toBeNull();
      expect(await keysOf(privateRoot)).toEqual(
        [
          originalKey(id),
          ...row.variants.map((variant) => variantKey(id, variant.width, variant.format)),
        ].sort(),
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'run twice, leaves the public store and the row as the first run did',
    async () => {
      const id = await readyImage();
      await publish(id);
      const rowAfterFirst = await rowOf(id);
      const keysAfterFirst = await keysOf(publicRoot);

      const second = await publish(id);

      expect(await rowOf(id)).toEqual(rowAfterFirst);
      expect(await keysOf(publicRoot)).toEqual(keysAfterFirst);
      expect(second).toMatchObject({ id, visibility: 'public' });
    },
    LONG_TIMEOUT,
  );
});

describe('publishAsset refusals', () => {
  test('a pending asset is refused as not_ready and the public store stays empty', async () => {
    const id = await upload(await plainPng(700, 500));

    await expect(publish(id)).rejects.toMatchObject({ name: 'AssetError', code: 'not_ready' });

    expect(await keysOf(publicRoot)).toEqual([]);
    expect((await rowOf(id)).visibility).toBe('private');
  });

  test('a failed asset is refused as not_ready and the public store stays empty', async () => {
    const id = await upload(brokenPng());
    await withClient(database.urls.worker, (client) =>
      processAsset({ client, store: stores.private, id }),
    );
    expect((await rowOf(id)).state).toBe('failed');

    await expect(publish(id)).rejects.toMatchObject({ name: 'AssetError', code: 'not_ready' });

    expect(await keysOf(publicRoot)).toEqual([]);
  });

  test('an id that is not there is refused as not_found', async () => {
    await expect(publish(randomUUID())).rejects.toMatchObject({
      name: 'AssetError',
      code: 'not_found',
    });
    await expect(withdraw(randomUUID())).rejects.toMatchObject({ code: 'not_found' });
  });

  test(
    'an error of the public store rolls the row back and is thrown on',
    async () => {
      const id = await readyImage();
      const failure = new Error('the medium refused a write');
      const failing: MediaStores = {
        private: stores.private,
        public: {
          get: (key) => stores.public.get(key),
          delete: (key) => stores.public.delete(key),
          put: () => Promise.reject(failure),
        },
      };

      await expect(
        withClient(database.urls.app, (client) => publishAsset({ client, stores: failing, id })),
      ).rejects.toBe(failure);

      const row = await rowOf(id);
      expect(row.visibility).toBe('private');
      expect(row.published_at).toBeNull();
      expect(row.variants.every((variant) => variant.public_name === undefined)).toBe(true);
    },
    LONG_TIMEOUT,
  );
});

describe('a publication that fails half way', () => {
  /** A public store whose second write fails. */
  function failingOnSecondPut(failure: Error): { stores: MediaStores; puts: () => number } {
    let puts = 0;
    return {
      stores: {
        private: stores.private,
        public: {
          get: (key) => stores.public.get(key),
          delete: (key) => stores.public.delete(key),
          put: async (key, body, contentType) => {
            puts += 1;
            if (puts === 2) throw failure;
            await stores.public.put(key, body, contentType);
          },
        },
      },
      puts: () => puts,
    };
  }

  test(
    'leaves the public store as it was before the call, and the row private',
    async () => {
      const other = await readyImage(300, 200);
      await publish(other);
      const id = await readyImage(700, 500);
      const before = await everythingUnder(publicRoot);
      expect(before.length).toBeGreaterThan(0);
      const failure = new Error('the medium refused a write');
      const failing = failingOnSecondPut(failure);

      await expect(
        withClient(database.urls.app, (client) =>
          publishAsset({ client, stores: failing.stores, id }),
        ),
      ).rejects.toBe(failure);

      expect(failing.puts()).toBe(2);
      expect(await everythingUnder(publicRoot)).toEqual(before);
      const row = await rowOf(id);
      expect(row).toMatchObject({ visibility: 'private', published_at: null, public_name: null });
      expect(row.variants.every((variant) => variant.public_name === undefined)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps a copy it wrote over that another published image names',
    async () => {
      const other = await readyImage(700, 500);
      await publish(other);
      const id = await readyImage(700, 500);
      const before = await everythingUnder(publicRoot);
      const failure = new Error('the medium refused a write');
      const failing = failingOnSecondPut(failure);

      await expect(
        withClient(database.urls.app, (client) =>
          publishAsset({ client, stores: failing.stores, id }),
        ),
      ).rejects.toBe(failure);

      expect(await everythingUnder(publicRoot)).toEqual(before);
      const shown = await rowOf(other);
      for (const variant of shown.variants) {
        expect(await stores.public.get(variant.public_name ?? '')).not.toBeNull();
      }
      expect((await rowOf(id)).visibility).toBe('private');
    },
    LONG_TIMEOUT,
  );
});

describe('a published PDF', () => {
  test('lies in the public store unchanged under a name ending .pdf, kept in public_name', async () => {
    const pdf = plainPdf();
    const id = await upload(pdf, ['pdf']);

    await publish(id);

    const row = await rowOf(id);
    expect(row.visibility).toBe('public');
    expect(row.public_name).toMatch(/^[0-9a-f]{32}\.pdf$/);
    expect(row.public_name).toBe(publicName(pdf, 'pdf'));
    expect(await keysOf(publicRoot)).toEqual([row.public_name]);
    const copy = await stores.public.get(row.public_name ?? '');
    expect(copy?.contentType).toBe('application/pdf');
    expect(Buffer.from(await new Response(copy?.body).arrayBuffer()).equals(pdf)).toBe(true);
  });

  test('two uploads of one PDF share one public file until the last is withdrawn', async () => {
    const pdf = plainPdf();
    const first = await upload(pdf, ['pdf']);
    const second = await upload(pdf, ['pdf']);
    await publish(first);
    await publish(second);
    const name = publicName(pdf, 'pdf');
    expect(await keysOf(publicRoot)).toEqual([name]);

    const withdrawn = await withdraw(first);

    expect(withdrawn).toMatchObject({ id: first, visibility: 'private', publicName: null });
    expect(await rowOf(first)).toMatchObject({
      visibility: 'private',
      public_name: null,
      published_at: null,
    });
    expect(await keysOf(publicRoot)).toEqual([name]);
    expect(await rowOf(second)).toMatchObject({ visibility: 'public', public_name: name });

    await withdraw(second);

    expect(await keysOf(publicRoot)).toEqual([]);
    expect(await rowOf(second)).toMatchObject({ visibility: 'private', public_name: null });
  });

  test('withdrawing an asset that is private returns it as it is', async () => {
    const id = await upload(plainPdf(), ['pdf']);
    const before = await rowOf(id);

    const result = await withdraw(id);

    expect(result).toMatchObject({ id, visibility: 'private' });
    expect(await rowOf(id)).toEqual(before);
  });
});

describe('withdrawAsset of an image', () => {
  test(
    'removes its public copies, clears the names and returns the asset to private',
    async () => {
      const id = await readyImage();
      const privateBefore = await keysOf(privateRoot);
      await publish(id);
      expect((await keysOf(publicRoot)).length).toBeGreaterThan(0);

      await withdraw(id);

      expect(await keysOf(publicRoot)).toEqual([]);
      const row = await rowOf(id);
      expect(row).toMatchObject({ visibility: 'private', published_at: null });
      expect(row.variants.length).toBeGreaterThan(0);
      expect(row.variants.every((variant) => variant.public_name === undefined)).toBe(true);
      expect(await keysOf(privateRoot)).toEqual(privateBefore);
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps a public copy that another published image names',
    async () => {
      const first = await readyImage(700, 500);
      const second = await readyImage(700, 500);
      await publish(first);
      await publish(second);
      // The two images are of one file, so their variants have the same bytes and the same public names.
      const namesOf = (row: AssetRow): string[] =>
        row.variants.map((variant) => variant.public_name ?? '').sort();
      const firstNames = namesOf(await rowOf(first));
      expect(firstNames.every((name) => /^[0-9a-f]{32}\.(avif|webp)$/.test(name))).toBe(true);
      expect(namesOf(await rowOf(second))).toEqual(firstNames);
      expect(await keysOf(publicRoot)).toEqual(firstNames);

      await withdraw(first);

      const remaining = await rowOf(second);
      expect(remaining.visibility).toBe('public');
      const present = await keysOf(publicRoot);
      for (const variant of remaining.variants) {
        expect(present).toContain(variant.public_name);
      }
    },
    LONG_TIMEOUT,
  );
});

// The review's ruling 17 (docs/slices/P1-04.md, "As built, and after the review"): a caller that withdraws
// an asset only when nothing uses it asks so inside the transaction of the withdrawal, first, before the
// public store's lock. An answer "in use" leaves the asset as it is.
describe('withdrawAsset with a question of use', () => {
  /** The advisory locks the connection holds, read on that connection. */
  async function advisoryLocksOf(client: MediaClient): Promise<number> {
    const held = await client.query<{ held: number }>(
      `select count(*)::int as held from pg_locks
        where locktype = 'advisory' and pid = pg_backend_pid()`,
    );
    return held.rows[0]?.held ?? -1;
  }

  test(
    'answered true, leaves the asset public with its copies, and writes nothing',
    async () => {
      const id = await readyImage();
      await publish(id);
      const rowBefore = await rowOf(id);
      const keysBefore = await keysOf(publicRoot);
      let asked = 0;

      const result = await withClient(database.urls.app, (client) =>
        withdrawAsset({
          client,
          stores,
          id,
          inUse: () => {
            asked += 1;
            return Promise.resolve(true);
          },
        }),
      );

      expect(asked).toBe(1);
      expect(result).toMatchObject({ id, visibility: 'public' });
      expect(await rowOf(id)).toEqual(rowBefore);
      expect(await keysOf(publicRoot)).toEqual(keysBefore);
    },
    LONG_TIMEOUT,
  );

  test(
    'answered false, withdraws it; the question is asked before the public store is locked',
    async () => {
      const id = await readyImage();
      await publish(id);
      let locksWhenAsked: number | undefined;

      const result = await withClient(database.urls.app, (client) =>
        withdrawAsset({
          client,
          stores,
          id,
          inUse: async () => {
            locksWhenAsked = await advisoryLocksOf(client);
            return false;
          },
        }),
      );

      expect(locksWhenAsked).toBe(0);
      expect(result).toMatchObject({ id, visibility: 'private' });
      expect((await rowOf(id)).visibility).toBe('private');
      expect(await keysOf(publicRoot)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a question that throws rolls back, and its error is thrown on',
    async () => {
      const id = await readyImage();
      await publish(id);
      const rowBefore = await rowOf(id);
      const keysBefore = await keysOf(publicRoot);
      const failure = new Error('the question could not be answered');

      await expect(
        withClient(database.urls.app, (client) =>
          withdrawAsset({ client, stores, id, inUse: () => Promise.reject(failure) }),
        ),
      ).rejects.toBe(failure);

      expect(await rowOf(id)).toEqual(rowBefore);
      expect(await keysOf(publicRoot)).toEqual(keysBefore);
    },
    LONG_TIMEOUT,
  );

  test(
    'is asked inside the transaction: a statement it sends is rolled back with it',
    async () => {
      const id = await readyImage();
      await publish(id);
      const failure = new Error('the question could not be answered');

      const setting = await withClient(database.urls.app, async (client) => {
        await expect(
          withdrawAsset({
            client,
            stores,
            id,
            inUse: async () => {
              // A setting for the session, which a rollback of the transaction it was set in takes back.
              await client.query(`select set_config('test.asked', 'yes', false)`);
              throw failure;
            },
          }),
        ).rejects.toBe(failure);
        const read = await client.query<{ value: string | null }>(
          `select current_setting('test.asked', true) as value`,
        );
        return read.rows[0]?.value;
      });

      expect(setting === null || setting === '').toBe(true);
      expect((await rowOf(id)).visibility).toBe('public');
    },
    LONG_TIMEOUT,
  );
});
