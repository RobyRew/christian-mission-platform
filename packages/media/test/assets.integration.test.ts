import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { deleteAsset, getAsset, originalKey } from '../src/assets.ts';
import { processAsset, processPending } from '../src/process.ts';
import { publishAsset, withdrawAsset } from '../src/publish.ts';
import { directoryStore, type MediaStores } from '../src/store.ts';
import { acceptUpload } from '../src/upload.ts';
import { plainPdf, plainPng } from './support/images.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;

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
  root = await mkdtemp(join(tmpdir(), 'media-assets-'));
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

// Every file under a store's directory, as paths relative to it, type files included.
async function filesOf(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();
}

async function rowsOf(): Promise<Record<string, unknown>[]> {
  return withClient(
    database.urls.admin,
    async (client) =>
      (await client.query<Record<string, unknown>>('select * from media_asset order by id')).rows,
  );
}

async function upload(body: Uint8Array, kinds: ('image' | 'pdf')[]): Promise<string> {
  const result = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds }),
  );
  return result.id;
}

async function publishedImage(): Promise<string> {
  const id = await upload(await plainPng(700, 500), ['image']);
  await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  await withClient(database.urls.app, (client) => publishAsset({ client, stores, id }));
  return id;
}

function remove(id: string) {
  return withClient(database.urls.app, (client) => deleteAsset({ client, stores, id }));
}

describe('getAsset', () => {
  test('gives the asset, and null for an unknown id and for text that is not a UUID', async () => {
    const id = await upload(plainPdf(), ['pdf']);

    const asset = await withClient(database.urls.app, (client) => getAsset(client, id));
    expect(asset).toMatchObject({
      id,
      kind: 'pdf',
      contentType: 'application/pdf',
      state: 'ready',
      visibility: 'private',
      variants: [],
      publicName: null,
      name: null,
      width: null,
      uploadedBy: null,
    });
    expect(asset?.createdAt).toBeInstanceOf(Date);
    expect(
      await withClient(database.urls.app, (client) => getAsset(client, randomUUID())),
    ).toBeNull();
    expect(
      await withClient(database.urls.app, (client) => getAsset(client, 'not-a-uuid')),
    ).toBeNull();
  });
});

describe('deleteAsset', () => {
  test(
    'removes a published image from both stores and the table, then reports false',
    async () => {
      const id = await publishedImage();
      expect((await filesOf(publicRoot)).length).toBeGreaterThan(0);
      expect((await filesOf(privateRoot)).length).toBeGreaterThan(0);

      expect(await remove(id)).toBe(true);

      expect((await filesOf(privateRoot)).filter((file) => file.includes(id))).toEqual([]);
      expect(await filesOf(privateRoot)).toEqual([]);
      expect(await filesOf(publicRoot)).toEqual([]);
      expect(await rowsOf()).toEqual([]);
      expect(await remove(id)).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test('keeps a public copy that another published asset names', async () => {
    const pdf = plainPdf();
    const first = await upload(pdf, ['pdf']);
    const second = await upload(pdf, ['pdf']);
    for (const id of [first, second]) {
      await withClient(database.urls.app, (client) => publishAsset({ client, stores, id }));
    }
    const shared = await filesOf(publicRoot);
    expect(shared.filter((file) => !file.startsWith('.types/'))).toHaveLength(1);

    expect(await remove(first)).toBe(true);
    expect(await filesOf(publicRoot)).toEqual(shared);
    expect(await remove(second)).toBe(true);
    expect(await filesOf(publicRoot)).toEqual([]);
  });

  test(
    'is refused as in_use while another table refers to the asset, and nothing changes',
    async () => {
      const id = await publishedImage();
      await withClient(database.urls.migrator, (client) =>
        client.query(
          'create table media_reference (asset uuid not null references media_asset (id))',
        ),
      );
      try {
        await withClient(database.urls.migrator, (client) =>
          client.query('insert into media_reference (asset) values ($1)', [id]),
        );
        const rowsBefore = await rowsOf();
        const privateBefore = await filesOf(privateRoot);
        const publicBefore = await filesOf(publicRoot);

        await expect(remove(id)).rejects.toMatchObject({
          name: 'AssetError',
          code: 'in_use',
          id,
        });

        expect(await rowsOf()).toEqual(rowsBefore);
        expect(await filesOf(privateRoot)).toEqual(privateBefore);
        expect(await filesOf(publicRoot)).toEqual(publicBefore);
      } finally {
        await withClient(database.urls.migrator, (client) =>
          client.query('drop table media_reference'),
        );
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'rolls the row back on an error of a store, and run again removes the rest',
    async () => {
      const id = await publishedImage();
      const failure = new Error('the medium refused a delete');
      const failing: MediaStores = {
        public: stores.public,
        private: {
          get: (key) => stores.private.get(key),
          put: (key, body, contentType) => stores.private.put(key, body, contentType),
          delete: () => Promise.reject(failure),
        },
      };

      await expect(
        withClient(database.urls.app, (client) => deleteAsset({ client, stores: failing, id })),
      ).rejects.toBe(failure);

      expect(await rowsOf()).toHaveLength(1);

      expect(await remove(id)).toBe(true);
      expect(await filesOf(privateRoot)).toEqual([]);
      expect(await filesOf(publicRoot)).toEqual([]);
      expect(await rowsOf()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test('removes the files of its own asset and no others', async () => {
    const kept = await upload(plainPdf(), ['pdf']);
    const gone = await upload(plainPdf(), ['pdf']);

    await remove(gone);

    expect(await filesOf(privateRoot)).toEqual(
      [originalKey(kept), `.types/${originalKey(kept)}`].sort(),
    );
  });
});

describe('a connection that is inside a transaction', () => {
  // Each case runs its function on a connection that has begun a transaction and set a value that lasts
  // only as long as that transaction. The function is refused; the value is still there afterwards, so the
  // transaction was neither committed nor rolled back; it is rolled back here.
  async function refusedInTransaction(
    url: string,
    call: (client: Parameters<typeof getAsset>[0]) => Promise<unknown>,
  ): Promise<void> {
    await withClient(url, async (client) => {
      await client.query('begin');
      await client.query(`select set_config('media.marker', 'open', true)`);
      await expect(call(client)).rejects.toMatchObject({
        name: 'AssetError',
        code: 'in_transaction',
      });
      const marker = await client.query<{ value: string | null }>(
        `select current_setting('media.marker', true) as value`,
      );
      expect(marker.rows[0]?.value).toBe('open');
      await client.query('rollback');
    });
  }

  test(
    'deleteAsset, publishAsset and withdrawAsset are refused and change nothing',
    async () => {
      const id = await publishedImage();
      const rowsBefore = await rowsOf();
      const privateBefore = await filesOf(privateRoot);
      const publicBefore = await filesOf(publicRoot);

      await refusedInTransaction(database.urls.app, (client) =>
        deleteAsset({ client, stores, id }),
      );
      await refusedInTransaction(database.urls.app, (client) =>
        withdrawAsset({ client, stores, id }),
      );
      await refusedInTransaction(database.urls.app, (client) =>
        publishAsset({ client, stores, id }),
      );

      expect(await rowsOf()).toEqual(rowsBefore);
      expect(await filesOf(privateRoot)).toEqual(privateBefore);
      expect(await filesOf(publicRoot)).toEqual(publicBefore);
    },
    LONG_TIMEOUT,
  );

  test(
    'processAsset and processPending are refused and change nothing',
    async () => {
      const id = await upload(await plainPng(700, 500), ['image']);
      const rowsBefore = await rowsOf();
      const privateBefore = await filesOf(privateRoot);

      await refusedInTransaction(database.urls.worker, (client) =>
        processAsset({ client, store: stores.private, id }),
      );
      await refusedInTransaction(database.urls.worker, (client) =>
        processPending({ client, store: stores.private, limit: 5 }),
      );

      expect(await rowsOf()).toEqual(rowsBefore);
      expect(await filesOf(privateRoot)).toEqual(privateBefore);
    },
    LONG_TIMEOUT,
  );
});
