/**
 * Scheduling a page's draft from the editor (src/components/page-editor/schedule.ts; docs/slices/P2-10.md,
 * choices 1 to 3), on a migrated database of the file's own and file stores in a directory of its own.
 *
 * docs/hardening.md, review H5, P2-10.4: the first part of a scheduling makes the draft's private pictures
 * public, and the second part checks the draft again and the moment against the database's clock. A refusal
 * there left the pictures in the public store with no schedule and no page naming them. They are now
 * withdrawn again, as a refused publication's are, unless a current revision or a scheduled draft uses them.
 *
 * Every id and name is invented.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Block, PageKey } from '../../../packages/content/src/blocks.ts';
import { openDraft, saveDraft, type Revision } from '../../../packages/content/src/store.ts';
import type { Actor } from '../../../packages/core/src/access/authorize.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { processAsset } from '../../../packages/media/src/process.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { plainPng } from '../../../packages/media/test/support/images.ts';
import { scheduleDraft } from '../src/components/page-editor/schedule.ts';

const LONG_TIMEOUT = 120_000;
const DAY_MS = 86_400_000;

let database: MigratedDatabase;
let root: string;
let stores: MediaStores;
let pool: pg.Pool;
let actor: Actor;
let nextWidth = 400;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'app-page-schedule-'));
  const privateRoot = join(root, 'private');
  const publicRoot = join(root, 'public');
  await mkdir(privateRoot);
  await mkdir(publicRoot);
  stores = { private: directoryStore(privateRoot), public: directoryStore(publicRoot) };
  // The stores of `app` (src/stores.ts) are read from these settings at their first use.
  process.env['FILES_PRIVATE_DIR'] = privateRoot;
  process.env['FILES_PUBLIC_DIR'] = publicRoot;
  const person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Editor', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
  actor = {
    person,
    secondFactor: true,
    assignments: [
      {
        role: 'system_admin',
        staff: true,
        scope: { type: 'org' },
        grants: [{ permission: 'content.manage', conditions: [], reach: 'scope' }],
      },
    ],
  };
  pool = createPool(database.urls.app, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

async function readyImage(): Promise<string> {
  nextWidth += 40;
  const body = await plainPng(nextWidth, 300);
  const { id } = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  const outcome = await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  expect(outcome).toEqual({ id, state: 'ready' });
  return id;
}

function hero(asset: string): Block {
  return {
    key: 'b0000000001',
    type: 'hero',
    headline: { en: 'Welcome' },
    picture: { asset, alt: { en: 'A field' } },
  } as unknown as Block;
}

/** Opens the draft of a page in a transaction of its own and saves the blocks. */
async function draftOf(key: PageKey, blocks: Block[]): Promise<Revision> {
  return withClient(database.urls.app, async (client) => {
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key, personId: actor.person });
      const saved = await saveDraft(client, {
        key,
        blocks,
        expected: draft.version,
        personId: actor.person,
      });
      await client.query('commit');
      return saved;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

async function visibilityOf(id: string): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ visibility: string }>(
      `select visibility from media_asset where id = $1`,
      [id],
    );
    return result.rows[0]?.visibility ?? 'none';
  });
}

async function schedulesOf(key: PageKey): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query(
      `select 1 from page_schedule s join page p on p.id = s.page_id where p.key = $1`,
      [key],
    );
    return result.rowCount ?? 0;
  });
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise was not rejected');
}

describe('a scheduling refused after its pictures were made public (P2-10.4)', () => {
  test(
    'a moment the database finds past withdraws the picture again, and writes no schedule',
    async () => {
      const key: PageKey = 'about';
      const picture = await readyImage();
      const draft = await draftOf(key, [hero(picture)]);

      // A moment a few seconds ahead passes no check of the editor's form but the database's: the lead of
      // a minute is not met.
      const error = await rejectionOf(
        scheduleDraft(pool, actor, {
          key,
          expected: draft.version,
          at: new Date(Date.now() + 5_000),
        }),
      );

      expect(error).toMatchObject({ name: 'ScheduleError', code: 'past' });
      expect(await schedulesOf(key)).toBe(0);
      expect(await visibilityOf(picture)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    'a picture a schedule of the page already uses stays public when its rescheduling is refused',
    async () => {
      const key: PageKey = 'mission';
      const picture = await readyImage();
      const draft = await draftOf(key, [hero(picture)]);

      // The control: a scheduling that is not refused makes the picture public and writes the schedule.
      await scheduleDraft(pool, actor, {
        key,
        expected: draft.version,
        at: new Date(Date.now() + DAY_MS),
      });
      expect(await schedulesOf(key)).toBe(1);
      expect(await visibilityOf(picture)).toBe('public');

      const error = await rejectionOf(
        scheduleDraft(pool, actor, {
          key,
          expected: draft.version,
          at: new Date(Date.now() + 5_000),
        }),
      );

      expect(error).toMatchObject({ name: 'ScheduleError', code: 'past' });
      expect(await schedulesOf(key)).toBe(1);
      expect(await visibilityOf(picture)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});
