/**
 * A database of its own, the two file stores and one person: what the lead's tests of the store and of the
 * publication start from (docs/slices/P1-04.md, "As built, and after the review").
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type Client, withClient } from '../../../db/src/client.ts';
import { type MigratedDatabase, migratedDatabase } from '../../../db/test/support/database.ts';
import type { MediaClient } from '../../../media/src/assets.ts';
import { processAsset } from '../../../media/src/process.ts';
import { directoryStore, type MediaStores } from '../../../media/src/store.ts';
import { acceptUpload } from '../../../media/src/upload.ts';
import { plainPng } from '../../../media/test/support/images.ts';
import type { Block, PageKey } from '../../src/blocks.ts';
import { publishPage, type PublishResult } from '../../src/publish.ts';
import { openDraft, type Revision, saveDraft } from '../../src/store.ts';

/** The text of the advisory lock between a mark and a withdrawal (packages/content/src/publish.ts). */
export const MEDIA_LOCK = `hashtextextended('page_media'::text, 0)`;

export interface PublishExtras {
  stores?: MediaStores;
  record?: (client: MediaClient, revision: Revision) => Promise<void>;
  /** Stands between the publication and its connection: a test can act before a statement is sent. */
  wrap?: (client: MediaClient) => MediaClient;
}

export interface World {
  database: MigratedDatabase;
  stores: MediaStores;
  /** The id of the one person, who writes and publishes every revision. */
  person: string;
  /** An image that is uploaded and has its variants: private, ready. */
  readyImage(): Promise<string>;
  /** Runs `work` in a transaction of the staff application's role and commits. */
  inApp<T>(work: (client: Client) => Promise<T>): Promise<T>;
  /** Opens the draft of a page and saves `blocks` into it. */
  draftOf(key: PageKey, blocks: Block[]): Promise<Revision>;
  publish(key: PageKey, expected: number, extras?: PublishExtras): Promise<PublishResult>;
  visibilityOf(id: string): Promise<string>;
  /** The number and the status of each revision of a page, in order. */
  revisionsOf(key: PageKey): Promise<{ number: number; status: string }[]>;
  /** The backends of this database that wait on a lock: each one's process id and the kind of lock. */
  lockWaits(): Promise<{ pid: number; event: string }[]>;
  drop(): Promise<void>;
}

export function blockKey(n: number): string {
  return `b${n.toString(36).padStart(10, '0')}`;
}

export function richText(n: number, en = 'Hello'): Block {
  return { key: blockKey(n), type: 'rich_text', body: { en } };
}

export function hero(n: number, asset?: string): Block {
  return {
    key: blockKey(n),
    type: 'hero',
    headline: { en: 'Welcome' },
    ...(asset === undefined ? {} : { picture: { asset, alt: { en: 'A field' } } }),
  };
}

/** A `people` block whose one person has a picture. */
export function people(n: number, asset: string): Block {
  return {
    key: blockKey(n),
    type: 'people',
    people: [
      {
        name: 'Anna Example',
        role: { en: 'Leader' },
        picture: { asset, alt: { en: 'Anna Example' } },
      },
    ],
  };
}

/** Resolves after `milliseconds`. */
export function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Whether a promise has settled within `milliseconds`. */
export async function settlesWithin(
  work: Promise<unknown>,
  milliseconds: number,
): Promise<boolean> {
  let settled = false;
  const watched = work.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  await Promise.race([watched, pause(milliseconds)]);
  return settled;
}

/** How long a poll looks for what a test waits for before it fails the test. */
export const POLL_BOUND = 10_000;

/**
 * Asks `look` until it answers true, every 20 ms, and throws once `bound` milliseconds have passed without
 * it, naming `what`: a test waits for what it looks for, never for a fixed time.
 */
export async function until(
  what: string,
  look: () => Promise<boolean>,
  bound = POLL_BOUND,
): Promise<void> {
  const end = Date.now() + bound;
  for (;;) {
    if (await look()) return;
    if (Date.now() >= end) throw new Error(`Waited ${String(bound)} ms for ${what}`);
    await pause(20);
  }
}

/** Whether a promise has settled, read at any moment without waiting; its rejection is handled here. */
export function watch(work: Promise<unknown>): { settled(): boolean } {
  let settled = false;
  const done = (): void => {
    settled = true;
  };
  work.then(done, done);
  return { settled: () => settled };
}

export async function makeWorld(): Promise<World> {
  const database = await migratedDatabase();
  const root = await mkdtemp(join(tmpdir(), 'content-review-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  const stores: MediaStores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  const person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
  // A size of its own for each image, so that no two images of one file share their public copies.
  let nextWidth = 400;

  async function inApp<T>(work: (client: Client) => Promise<T>): Promise<T> {
    return withClient(database.urls.app, async (client) => {
      await client.query('begin');
      try {
        const result = await work(client);
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      }
    });
  }

  return {
    database,
    stores,
    person,
    inApp,
    async readyImage() {
      nextWidth += 40;
      const body = await plainPng(nextWidth, 300);
      const { id } = await withClient(database.urls.app, (client) =>
        acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
      );
      const outcome = await withClient(database.urls.worker, (client) =>
        processAsset({ client, store: stores.private, id }),
      );
      if (outcome?.state !== 'ready') throw new Error('the image was not made ready');
      return id;
    },
    draftOf(key, blocks) {
      return inApp(async (client) => {
        const draft = await openDraft(client, { key, personId: person });
        return saveDraft(client, { key, blocks, expected: draft.version, personId: person });
      });
    },
    publish(key, expected, extras = {}) {
      return withClient(database.urls.app, (client) =>
        publishPage({
          client: extras.wrap === undefined ? client : extras.wrap(client),
          stores: extras.stores ?? stores,
          key,
          expected,
          personId: person,
          ...(extras.record === undefined ? {} : { record: extras.record }),
        }),
      );
    },
    visibilityOf(id) {
      return withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ visibility: string }>(
          `select visibility from media_asset where id = $1`,
          [id],
        );
        const [row] = result.rows;
        if (row === undefined) throw new Error('no such asset');
        return row.visibility;
      });
    },
    revisionsOf(key) {
      return withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ number: number; status: string }>(
          `select r.number, r.status from page_revision r join page p on p.id = r.page_id
            where p.key = $1 order by r.number`,
          [key],
        );
        return result.rows;
      });
    },
    lockWaits() {
      return withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ pid: number; event: string }>(
          `select pid, wait_event as event from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return result.rows;
      });
    },
    async drop() {
      await database.drop();
      await rm(root, { recursive: true, force: true });
    },
  };
}
