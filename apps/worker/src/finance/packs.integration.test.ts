/**
 * The expiry of the packs of money (docs/slices/P4-09.md, choice 6) and P3-04.4 of docs/hardening.md: each
 * pack past its day loses its file first and its row after, and a file that cannot be removed keeps its row
 * for the next run while the others still go. The database is seeded; the packs here are written by the
 * superuser outside any context, and the store is a directory of the test's own.
 *
 * The `make` step (hardening review H5, P4-09.2, second round): a failing attempt removes the ZIP only when
 * no committed ready row names it. Each attempt runs as the loop runs a `'job'` kind, in a transaction under
 * the job's context on the worker's connection, without the job's row.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createLogger } from '@platform/core/log';
import { createPool, type PoolClient, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import { MONEY_PACK_JOB } from '@platform/db/queue';
import { seed } from '@platform/db/seed';
import { type BlobStore, directoryStore } from '@platform/media/store';
import { packKey } from '@platform/season/finance/packs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import type { JobHandler } from '../queue/kinds.ts';
import { moneyPackExpiryHandler, moneyPackHandler } from './packs.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 90_000;

let database: Migrated;
let privateDir: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  privateDir = await mkdtemp(join(tmpdir(), 'worker-packs-'));
}, LONG_TIMEOUT);

afterAll(async () => {
  await rm(privateDir, { recursive: true, force: true });
  await database.drop();
}, LONG_TIMEOUT);

/** Writes a ready pack past its day, `minutes` ago, and gives its id and the key of its file. */
async function expiredPack(minutes: number): Promise<{ id: string; file: string }> {
  const id = randomUUID();
  const file = `exports/money/${id}.zip`;
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into money_export_pack (id, season_id, asked_by, asked_at, expires_at, state, name, manifest,
                                      photos, started_at, made_at, file, size, missing)
       select $1::uuid, s.id, p.id, now() - interval '9 days', now() - make_interval(mins => $2::int), 'ready',
              'money-example.zip', '{}'::jsonb, 0, now() - interval '9 days', now() - interval '9 days', $3,
              22, 0
         from season s, person p
        where s.slug = 'summer-camps-2027'
        order by p.id
        limit 1`,
      [id, minutes, file],
    );
  });
  return { id, file };
}

async function packRows(ids: readonly string[]): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `select id::text as id from money_export_pack where id = any ($1::uuid[]) order by id`,
      [ids],
    );
    return rows.map((row) => row.id);
  });
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

test(
  'a pack whose file cannot be removed keeps its row for the next run, and the others still go',
  async () => {
    // The oldest pack's key is a directory with something in it: the store's removal of it fails, which is
    // not "not there". It is first in the job's order, as a failure ended the old loop before the others.
    const stuck = await expiredPack(30);
    const first = await expiredPack(20);
    const second = await expiredPack(10);
    await mkdir(join(privateDir, stuck.file), { recursive: true });
    await writeFile(join(privateDir, stuck.file, 'kept'), 'x');
    for (const pack of [first, second]) {
      await mkdir(dirname(join(privateDir, pack.file)), { recursive: true });
      await writeFile(join(privateDir, pack.file), 'PK');
    }

    const lines: string[] = [];
    const log = createLogger({ service: 'worker', write: (line) => lines.push(line) });
    const pool = createPool(database.urls.worker, 2);
    try {
      const client = await pool.connect();
      try {
        await moneyPackExpiryHandler(privateDir).handle(
          { id: randomUUID(), payload: {}, attempt: 1 },
          { client, context: { system: 'retention' }, log },
        );
      } finally {
        client.release();
      }
    } finally {
      await pool.end();
    }

    expect(await packRows([stuck.id, first.id, second.id])).toEqual([stuck.id]);
    expect(await exists(join(privateDir, first.file))).toBe(false);
    expect(await exists(join(privateDir, second.file))).toBe(false);
    expect(await exists(join(privateDir, stuck.file))).toBe(true);
    expect(
      lines.some((line) => line.includes('money pack file not removed') && line.includes(stuck.id)),
    ).toBe(true);

    // The next run, once the file can go, removes the row the first one kept.
    await rm(join(privateDir, stuck.file), { recursive: true, force: true });
    const again = createPool(database.urls.worker, 2);
    try {
      const client = await again.connect();
      try {
        await moneyPackExpiryHandler(privateDir).handle(
          { id: randomUUID(), payload: {}, attempt: 1 },
          { client, context: { system: 'retention' }, log },
        );
      } finally {
        client.release();
      }
    } finally {
      await again.end();
    }
    expect(await packRows([stuck.id])).toEqual([]);
  },
  LONG_TIMEOUT,
);

/** A list of files with none in it, as the request writes one. */
const EMPTY_MANIFEST = {
  entries: [],
  index: { name: 'index', columns: [{ header: 'expense' }], rows: [] },
  inZip: 0,
  yes: 'yes',
  missing: 'missing',
  separator: ',',
};

/**
 * Writes a pack being made, asked by the seeded person at `place` in the order of their ids (one pack waits
 * per person and season), and gives it with the context its job runs under.
 */
async function makingPack(place: number): Promise<{ id: string; context: Context }> {
  const id = randomUUID();
  const { person, season } = await withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ person: string; season: string }>(
      `insert into money_export_pack (id, season_id, asked_by, asked_at, expires_at, state, name, manifest,
                                      photos, started_at)
       select $1::uuid, s.id, p.id, now(), now() + interval '7 days', 'making', 'money-example.zip',
              $3::jsonb, 0, now()
         from season s, (select id from person order by id offset $2 limit 1) p
        where s.slug = 'summer-camps-2027'
       returning asked_by::text as person, season_id::text as season`,
      [id, place, JSON.stringify(EMPTY_MANIFEST)],
    );
    const row = rows[0];
    if (row === undefined) throw new Error('No pack was written');
    return row;
  });
  return {
    id,
    context: {
      actor: {
        person,
        purpose: 'exports.money',
        permissions: [],
        regions: [],
        seasons: [season],
        teams: [],
      },
    },
  };
}

async function packRow(id: string): Promise<{ state: string; file: string | null } | undefined> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ state: string; file: string | null }>(
      `select state, file from money_export_pack where id = $1`,
      [id],
    );
    return rows[0];
  });
}

/** Runs one attempt of `make` as the loop runs a `'job'` kind: in a transaction under the job's context. */
function attempt(
  pool: ReturnType<typeof createPool>,
  handler: JobHandler<{ pack: string; step: 'begin' | 'make' }>,
  pack: { id: string; context: Context },
  number: number,
): Promise<void> {
  const log = createLogger({ service: 'worker', write: () => undefined });
  return withContext(pool, pack.context, (client: PoolClient) =>
    handler.handle(
      { id: randomUUID(), payload: { pack: pack.id, step: 'make' }, attempt: number },
      { client, context: pack.context, log },
    ),
  );
}

test(
  'an attempt that fails after a second attempt committed the pack ready leaves the file its row names',
  async () => {
    const pack = await makingPack(1);
    const real = directoryStore(privateDir);
    // The first attempt has read the pack as being made; its write waits for the second attempt, begun
    // beside it once it outran its lease, to write the ZIP and commit the pack ready, and then fails.
    let wrote: () => void = () => undefined;
    const writing = new Promise<void>((resolve) => {
      wrote = resolve;
    });
    let release: () => void = () => undefined;
    const secondDone = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: BlobStore = {
      ...real,
      put: async () => {
        wrote();
        await secondDone;
        throw new Error('lost connection');
      },
    };
    const pool = createPool(database.urls.worker, 2);
    try {
      const first = attempt(pool, moneyPackHandler(privateDir, held), pack, 1);
      await Promise.race([writing, first]);
      await attempt(pool, moneyPackHandler(privateDir), pack, 2);
      expect(await packRow(pack.id)).toEqual({ state: 'ready', file: packKey(pack.id) });
      release();
      await expect(first).rejects.toThrow('lost connection');
    } finally {
      release();
      await pool.end();
    }

    expect(await packRow(pack.id)).toEqual({ state: 'ready', file: packKey(pack.id) });
    expect(await exists(join(privateDir, packKey(pack.id)))).toBe(true);
  },
  LONG_TIMEOUT,
);

test(
  'the last attempt that fails after its ZIP was written marks the pack failed and leaves no file',
  async () => {
    const pack = await makingPack(2);
    const real = directoryStore(privateDir);
    const failing: BlobStore = {
      ...real,
      put: async (key, body, type) => {
        await real.put(key, body, type);
        throw new Error('lost connection');
      },
    };
    const pool = createPool(database.urls.worker, 2);
    try {
      await attempt(pool, moneyPackHandler(privateDir, failing), pack, MONEY_PACK_JOB.maxAttempts);
    } finally {
      await pool.end();
    }

    expect(await packRow(pack.id)).toEqual({ state: 'failed', file: null });
    expect(await exists(join(privateDir, packKey(pack.id)))).toBe(false);
  },
  LONG_TIMEOUT,
);
