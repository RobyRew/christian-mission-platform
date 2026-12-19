/**
 * The expiry of the packs of money (docs/slices/P4-09.md, choice 6) and P3-04.4 of docs/hardening.md: each
 * pack past its day loses its file first and its row after, and a file that cannot be removed keeps its row
 * for the next run while the others still go. The database is seeded; the packs here are written by the
 * superuser outside any context, already past their day, and the store is a directory of the test's own.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import { seed } from '@platform/db/seed';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import { moneyPackExpiryHandler } from './packs.ts';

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
