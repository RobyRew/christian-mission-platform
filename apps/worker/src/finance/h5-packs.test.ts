// Hardening review H5, P4-09.2 (docs/slices/P4-09.md, choice 6): no ZIP of receipt photographs outlives its
// pack.
//
// The ZIP is in the store once the put ends, before the job's transaction records it in the row and commits.
// A `make` that failed after the put left the ZIP in the store with a row whose `file` was null, and the
// expiry removed a file only when the row named one. Now the expiry removes the file at the pack's own key
// whether or not the row names it, and a `make` that fails removes what it wrote.
//
// Second round: a `make` that fails reads the pack's row afresh once its job's transaction has ended, and
// leaves the ZIP when the row is ready and names it: another attempt of the job, begun beside one that outran
// its lease, may have written it and committed the pack ready.
//
// The store is a directory of the test's own and the ZIP is written by the real `writePackZip`. The rows are
// stand-ins: `expiredPacks`, `packToMake`, `readyPackFile`, `endPack` and `removeExpiredPack` answer as each
// test says, each `withContext` runs its work at once, and the client answers every statement with no row.
// Every id and name is invented.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@platform/core/log';
import { withContext } from '@platform/db/context';
import { MONEY_PACK_JOB } from '@platform/db/queue';
import { type BlobStore, directoryStore } from '@platform/media/store';
import {
  endPack,
  expiredPacks,
  type PackManifest,
  packKey,
  packToMake,
  readyPackFile,
  removeExpiredPack,
  writePackZip,
} from '@platform/season/finance/packs';
import type { PoolClient } from 'pg';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { moneyPackExpiryHandler, moneyPackHandler } from './packs.ts';

vi.mock('@platform/db/context', async (importOriginal) => {
  const actual: object = await importOriginal();
  return { ...actual, withContext: vi.fn() };
});
vi.mock('@platform/season/finance/packs', async (importOriginal) => {
  const actual: object = await importOriginal();
  return {
    ...actual,
    endPack: vi.fn(),
    expiredPacks: vi.fn(),
    packToMake: vi.fn(),
    readyPackFile: vi.fn(),
    removeExpiredPack: vi.fn(),
  };
});

const QUERY = vi.fn(() => Promise.resolve({ rows: [] }));
const CLIENT = { query: QUERY } as unknown as PoolClient;
const PACK = '5eed0409-0000-4000-8000-0000000000a1';
const MANIFEST: PackManifest = {
  entries: [],
  index: { name: 'index', columns: [{ header: 'expense' }], rows: [] },
  inZip: 0,
  yes: 'yes',
  missing: 'missing',
  separator: ',',
};
const LOG = createLogger({ service: 'worker', write: () => undefined });

let privateDir: string;
let store: BlobStore;

beforeEach(async () => {
  privateDir = await mkdtemp(join(tmpdir(), 'h5-packs-'));
  store = directoryStore(privateDir);
  vi.mocked(withContext).mockReset();
  vi.mocked(withContext).mockImplementation(((
    client: unknown,
    _context: unknown,
    work: (inner: unknown) => Promise<unknown>,
  ) => work(client)) as unknown as typeof withContext);
  vi.mocked(endPack).mockReset();
  vi.mocked(expiredPacks).mockReset();
  vi.mocked(packToMake).mockReset();
  vi.mocked(readyPackFile).mockReset();
  vi.mocked(removeExpiredPack).mockReset();
  QUERY.mockClear();
});

afterEach(async () => {
  await rm(privateDir, { recursive: true, force: true });
});

describe('money-pack-expiry', () => {
  test('removes the ZIP at the pack key of a pack whose row names no file, then its row', async () => {
    await writePackZip(store, { id: PACK, manifest: MANIFEST });
    expect(await store.get(packKey(PACK))).not.toBeNull();
    vi.mocked(expiredPacks).mockResolvedValue([{ id: PACK, file: null }]);
    vi.mocked(removeExpiredPack).mockResolvedValue(true);

    await moneyPackExpiryHandler(privateDir).handle(
      { id: '5eed0409-0000-4000-8000-0000000000f1', payload: {}, attempt: 1 },
      { client: CLIENT, context: { system: 'retention' }, log: LOG },
    );

    expect(await store.get(packKey(PACK))).toBeNull();
    expect(removeExpiredPack).toHaveBeenCalledWith(CLIENT, PACK);
  });
});

describe('money-pack make', () => {
  beforeEach(() => {
    vi.mocked(packToMake).mockResolvedValue({ id: PACK, manifest: MANIFEST });
    // The row read afresh is still being made.
    vi.mocked(readyPackFile).mockResolvedValue(null);
    // The row's update that records the ZIP fails; marking the pack failed goes through.
    vi.mocked(endPack).mockImplementation((_client, _id, outcome) =>
      outcome === 'failed' ? Promise.resolve() : Promise.reject(new Error('lost connection')),
    );
  });

  test('an attempt that fails with attempts left leaves the ZIP for the next one and is tried again', async () => {
    await expect(
      moneyPackHandler(privateDir).handle(
        {
          id: '5eed0409-0000-4000-8000-0000000000f2',
          payload: { pack: PACK, step: 'make' },
          attempt: 1,
        },
        { client: CLIENT, context: { system: 'retention' }, log: LOG },
      ),
    ).rejects.toThrow('lost connection');
    // The next attempt writes the ZIP again at the same key; one running beside this one may have just
    // written it, so this attempt removes nothing.
    expect(await store.get(packKey(PACK))).not.toBeNull();
  });

  test('the last attempt that fails after the ZIP was written marks the pack failed with no file', async () => {
    await moneyPackHandler(privateDir).handle(
      {
        id: '5eed0409-0000-4000-8000-0000000000f3',
        payload: { pack: PACK, step: 'make' },
        attempt: MONEY_PACK_JOB.maxAttempts,
      },
      { client: CLIENT, context: { system: 'retention' }, log: LOG },
    );
    expect(endPack).toHaveBeenLastCalledWith(CLIENT, PACK, 'failed');
    expect(await store.get(packKey(PACK))).toBeNull();
  });

  test('an attempt that fails after another attempt committed the pack ready leaves the file its row names', async () => {
    // The second attempt, begun beside the first once it outran its lease, wrote the ZIP and committed the
    // pack ready; the first then fails and reads the row afresh.
    await writePackZip(store, { id: PACK, manifest: MANIFEST });
    vi.mocked(readyPackFile).mockResolvedValue(packKey(PACK));

    await expect(
      moneyPackHandler(privateDir, {
        ...store,
        put: () => Promise.reject(new Error('lost connection')),
      }).handle(
        {
          id: '5eed0409-0000-4000-8000-0000000000f4',
          payload: { pack: PACK, step: 'make' },
          attempt: 1,
        },
        { client: CLIENT, context: { system: 'retention' }, log: LOG },
      ),
    ).rejects.toThrow('lost connection');
    expect(await store.get(packKey(PACK))).not.toBeNull();
    // The row was read after the job's transaction ended, and a transaction was opened for the loop to end.
    expect(QUERY.mock.calls.map((call: unknown[]) => call[0])).toEqual(['rollback', 'begin']);
  });

  test('the last attempt that fails after another attempt committed the pack ready leaves the file its row names', async () => {
    await writePackZip(store, { id: PACK, manifest: MANIFEST });
    vi.mocked(readyPackFile).mockResolvedValue(packKey(PACK));

    await moneyPackHandler(privateDir, {
      ...store,
      put: () => Promise.reject(new Error('lost connection')),
    }).handle(
      {
        id: '5eed0409-0000-4000-8000-0000000000f5',
        payload: { pack: PACK, step: 'make' },
        attempt: MONEY_PACK_JOB.maxAttempts,
      },
      { client: CLIENT, context: { system: 'retention' }, log: LOG },
    );
    expect(await store.get(packKey(PACK))).not.toBeNull();
  });
});
