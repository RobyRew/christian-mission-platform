/**
 * The file of a task as its two routes read it from the database and the private store (docs/hardening.md, review H7,
 * files): a picture is given to who reads the task as its largest WebP copy, and never as it was uploaded. Driven by
 * calling each route's `GET`. The seed gives the featured season, its teams and their tasks; the files are invented.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { originalKey, variantKey } from '@platform/media/assets';
import { directoryStore } from '@platform/media/store';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { GET as inPanel } from '../src/pages/admin/seasons/[season]/tasks/[task]/attachment.ts';
import { GET as inPortal } from '../src/pages/portal/team/tasks/[task]/attachment.ts';

const LONG_TIMEOUT = 120_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const SAM = '5eed0001-0000-4000-8000-000000000004';
/** On the team of the task. */
const NADIA = '5eed0203-0001-4000-8000-000000000001';
/** On another team. */
const SARA = '5eed0203-0001-4000-8000-000000000007';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const FILE = '5eed0305-00a0-4000-8000-0000000000f7';

let database: MigratedDatabase;
let pool: pg.Pool;
let root: string;

async function admin(text: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, (client) => client.query(text, values));
}

/** What the route answers `person`: its status, and the type and the text of a file. */
async function read(route: typeof inPortal, person: string): Promise<(number | string | null)[]> {
  const actor = await loadActor(pool, person, { secondFactor: true });
  const answer = await route({
    params: { season: SUMMER_CAMPS, task: PRINT },
    locals: {
      access: { session: {}, person, actor },
      requestId: 'request-1',
      services: () => ({ pool }),
    },
  } as unknown as Parameters<typeof inPortal>[0]);
  return answer.status === 200
    ? [200, answer.headers.get('content-type'), await answer.text()]
    : [answer.status];
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'app-task-file-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  process.env['FILES_PRIVATE_DIR'] = join(root, 'private');
  process.env['FILES_PUBLIC_DIR'] = join(root, 'public');
  const store = directoryStore(join(root, 'private'));
  await store.put(originalKey(FILE), Buffer.from('as it was uploaded'), 'image/jpeg');
  await store.put(variantKey(FILE, 1600, 'webp'), Buffer.from('the copy'), 'image/webp');
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  await admin(
    `insert into media_asset (id, kind, content_type, hash, byte_size, state)
     values ($1, 'image', 'image/jpeg', repeat('c', 64), 18, 'pending')`,
    [FILE],
  );
  await admin(`update task set attachment_id = $2, attachment_name = 'list.jpg' where id = $1`, [
    PRINT,
    FILE,
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

test(
  'a picture is 409 until its copies are made, then its WebP copy, to who reads the task alone',
  async () => {
    expect(await read(inPortal, NADIA)).toEqual([409]);
    expect(await read(inPanel, SAM)).toEqual([409]);

    await admin(
      `update media_asset set state = 'ready', width = 1600, height = 1200, variants = $2 where id = $1`,
      [
        FILE,
        JSON.stringify([
          { format: 'avif', width: 1600, height: 1200, bytes: 8 },
          { format: 'webp', width: 1600, height: 1200, bytes: 8 },
        ]),
      ],
    );
    expect(await read(inPortal, NADIA)).toEqual([200, 'image/webp', 'the copy']);
    expect(await read(inPanel, SAM)).toEqual([200, 'image/webp', 'the copy']);
    expect(await read(inPortal, SARA)).toEqual([404]);
  },
  LONG_TIMEOUT,
);
