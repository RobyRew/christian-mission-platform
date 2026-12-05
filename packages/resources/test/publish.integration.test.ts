/**
 * Acceptance tests 11, 13, 14, 15 and 18 of docs/slices/P1-08.md (decisions 7 to 10): publishing a resource
 * and withdrawing it, the order of the files around the mark, the change of an item, and the public use of
 * a published resource's PDF. Every write is made as `app_rw` under a context made for `content.manage`
 * for the organisation; the rows and the stores are read back as the superuser and from the directories.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Block, PageKey } from '../../content/src/blocks.ts';
import { publishPage } from '../../content/src/publish.ts';
import { openDraft, saveDraft } from '../../content/src/store.ts';
import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { type MediaClient, originalKey } from '../../media/src/assets.ts';
import { withdrawAsset } from '../../media/src/publish.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { changeState } from '../../season/src/change.ts';
import { organisationManager } from '../../season/test/support/contexts.ts';
import { ResourceError } from '../src/errors.ts';
import {
  type ChangeResult,
  publishResource,
  removeItem,
  setItem,
  unpublishResource,
} from '../src/publish.ts';
import { createResource, getResource, type Resource, setSeasons } from '../src/store.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 120_000;

let database: Migrated;
let root: string;
let stores: MediaStores;
let person: string;
let announced: string;
let draftSeason: string;
/** Each generated PDF carries a number of its own, so that no two share a hash or a public name. */
let pdfCount = 0;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'resources-publish-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
  announced = await insertSeason('announced');
  draftSeason = await insertSeason('draft');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Contexts, seasons, files and resources
// ---------------------------------------------------------------------------------------------------------

/** A context made for `content.manage` held for the whole organisation (decision 14). */
function manager(): Context {
  return {
    actor: {
      person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A season written by the superuser in `state`, with every date a public state asks for. */
async function insertSeason(state: string, hero: string | null = null): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                           registration_closes_on, starts_on, ends_on, hero_asset_id)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Bucharest', $2, false,
               '2027-01-10', '2027-03-31', '2027-07-01', '2027-07-10', $3)
       returning id`,
      [`example-${randomBytes(6).toString('hex')}`, state, hero],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no season');
    return row.id;
  });
}

/** A few bytes that start like a PDF, made different from every other by a numbered comment. */
function generatedPdf(): Buffer {
  pdfCount += 1;
  return Buffer.from(
    `%PDF-1.4\n% example ${String(pdfCount)}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'latin1',
  );
}

/** A PDF accepted into the private store: `ready` at acceptance. */
async function readyPdf(): Promise<string> {
  const result = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body: generatedPdf(), kinds: ['pdf'] }),
  );
  expect(result.state).toBe('ready');
  return result.id;
}

/** A new resource, unpublished, tagged with `seasons` when any are given. */
async function newResource(seasons: string[] = []): Promise<Resource> {
  return withClient(database.urls.app, (client) =>
    withContext(client, manager(), async (inner) => {
      const created = await createResource(inner, {
        kind: 'lesson',
        title: { en: 'Example lesson', ro: 'Lecție exemplu' },
        description: null,
      });
      if (seasons.length === 0) return created;
      return setSeasons(inner, { id: created.id, seasons, expected: created.version });
    }),
  );
}

async function resourceOf(id: string): Promise<Resource> {
  const found = await withClient(database.urls.app, (client) =>
    withContext(client, manager(), (inner) => getResource(inner, id)),
  );
  if (found === null) throw new Error('no such resource');
  return found;
}

interface Calls {
  client?: MediaClient;
  stores?: MediaStores;
}

/** Runs `work` on a connection of `app_rw`, or on the client `calls` gives. */
async function onApp<T>(calls: Calls, work: (client: MediaClient) => Promise<T>): Promise<T> {
  if (calls.client !== undefined) return work(calls.client);
  return withClient(database.urls.app, (client) => work(client));
}

function publish(id: string, expected: number, calls: Calls = {}): Promise<ChangeResult> {
  return onApp(calls, (client) =>
    publishResource({
      client,
      stores: calls.stores ?? stores,
      context: manager(),
      id,
      expected,
    }),
  );
}

function unpublish(id: string, expected: number, calls: Calls = {}): Promise<ChangeResult> {
  return onApp(calls, (client) =>
    unpublishResource({
      client,
      stores: calls.stores ?? stores,
      context: manager(),
      id,
      expected,
    }),
  );
}

function setPdf(
  id: string,
  asset: string,
  expected: number,
  calls: Calls = {},
): Promise<ChangeResult> {
  return onApp(calls, (client) =>
    setItem({
      client,
      stores: calls.stores ?? stores,
      context: manager(),
      id,
      locale: 'en',
      value: { asset },
      expected,
    }),
  );
}

/** A resource tagged with the announced season, with `asset` as its English item, and published. */
async function publishedWith(asset: string): Promise<ChangeResult> {
  const created = await newResource([announced]);
  const withItem = await setPdf(created.id, asset, created.version);
  return publish(created.id, withItem.resource.version);
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise was not rejected');
}

// ---------------------------------------------------------------------------------------------------------
// Reading back
// ---------------------------------------------------------------------------------------------------------

interface AssetRow {
  visibility: string;
  public_name: string | null;
}

/** The asset's row as the superuser reads it, or `null` when it is gone. */
async function assetRow(id: string): Promise<AssetRow | null> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AssetRow>(
      `select visibility, public_name from media_asset where id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  });
}

async function publicNameOf(id: string): Promise<string> {
  const row = await assetRow(id);
  if (row?.public_name === null || row?.public_name === undefined) {
    throw new Error('the asset has no public name');
  }
  return row.public_name;
}

interface ResourceRow {
  version: number;
  published_at: Date | null;
}

async function resourceRow(id: string): Promise<ResourceRow> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<ResourceRow>(
      `select version, published_at from resource where id = $1`,
      [id],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such resource row');
    return row;
  });
}

/** The audit entries of `action` on the resource `id`. */
async function entries(id: string, action: string): Promise<{ fields: string[] }[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ fields: string[] }>(
      `select fields from audit_event where entity_id::text = $1 and action = $2`,
      [id, action],
    );
    return result.rows;
  });
}

/** The asset the item of `locale` names, read by the superuser on a connection of its own. */
async function itemAsset(id: string, locale = 'en'): Promise<string | null> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ asset_id: string | null }>(
      `select asset_id from resource_item where resource_id = $1 and locale = $2`,
      [id, locale],
    );
    return result.rows[0]?.asset_id ?? null;
  });
}

async function inPublicUse(asset: string): Promise<boolean> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ used: boolean }>(
      `select asset_in_public_use($1::uuid) as used`,
      [asset],
    );
    return result.rows[0]?.used === true;
  });
}

// ---------------------------------------------------------------------------------------------------------
// Stores and a connection that let a test act between two steps of a call
// ---------------------------------------------------------------------------------------------------------

/** The public store of `stores` with hooks around a write and a removal. */
function watchedStores(hooks: {
  put?: (key: string) => Promise<void>;
  delete?: (key: string) => Promise<void>;
}): MediaStores {
  return {
    private: stores.private,
    public: {
      get: (key) => stores.public.get(key),
      put: async (key, body, contentType) => {
        await hooks.put?.(key);
        await stores.public.put(key, body, contentType);
      },
      delete: async (key) => {
        await hooks.delete?.(key);
        await stores.public.delete(key);
      },
    },
  };
}

type NoticeListener = (notice: { code?: string | undefined }) => void;

/**
 * A connection that runs `before` ahead of each statement and `after` once it has been answered, and
 * passes the server's notices on, so that a call can still tell when it is given a transaction.
 */
function watchedClient(
  client: pg.Client,
  hooks: { before?: (text: string) => Promise<void>; after?: (text: string) => void },
): MediaClient & {
  on(event: 'notice', listener: NoticeListener): unknown;
  off(event: 'notice', listener: NoticeListener): unknown;
} {
  return {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of MediaClient's query
    async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
      await hooks.before?.(text);
      const result = await client.query(text, values);
      hooks.after?.(text);
      return { rows: result.rows as R[], rowCount: result.rowCount };
    },
    on(event: 'notice', listener: NoticeListener) {
      client.on(event, listener);
      return this;
    },
    off(event: 'notice', listener: NoticeListener) {
      client.off(event, listener);
      return this;
    },
  };
}

const COMMIT = /^\s*commit\b/i;

// ---------------------------------------------------------------------------------------------------------
// 11
// ---------------------------------------------------------------------------------------------------------

describe('11: publishResource', () => {
  test(
    '11: a resource without an item is invalid, naming its items, and stays unpublished',
    async () => {
      const created = await newResource([announced]);
      const error = await rejectionOf(publish(created.id, created.version));
      expect(error).toBeInstanceOf(ResourceError);
      expect(error).toMatchObject({ code: 'invalid' });
      expect((error as ResourceError).fields ?? []).toContain('items');
      expect(await resourceRow(created.id)).toEqual({
        version: created.version,
        published_at: null,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    '11: a resource tagged with draft seasons only is not_visible, and its PDF stays private',
    async () => {
      const asset = await readyPdf();
      const created = await newResource([draftSeason]);
      const withItem = await setPdf(created.id, asset, created.version);
      const error = await rejectionOf(publish(created.id, withItem.resource.version));
      expect(error).toBeInstanceOf(ResourceError);
      expect(error).toMatchObject({ code: 'not_visible' });
      expect((await resourceRow(created.id)).published_at).toBeNull();
      expect((await assetRow(asset))?.visibility).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    '11: a version other than the one read is stale, and nothing is published',
    async () => {
      const asset = await readyPdf();
      const created = await newResource([announced]);
      const withItem = await setPdf(created.id, asset, created.version);
      const error = await rejectionOf(publish(created.id, withItem.resource.version + 1));
      expect(error).toBeInstanceOf(ResourceError);
      expect(error).toMatchObject({ code: 'stale' });
      expect(await resourceRow(created.id)).toEqual({
        version: withItem.resource.version,
        published_at: null,
      });
      expect((await assetRow(asset))?.visibility).toBe('private');
      expect(await entries(created.id, 'resource.publish')).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '11: with a PDF item, copies the PDF into the public store under its public_name, sets published_at, writes one entry and names the asset in published',
    async () => {
      const asset = await readyPdf();
      const created = await newResource([announced]);
      const withItem = await setPdf(created.id, asset, created.version);

      const result = await publish(created.id, withItem.resource.version);

      expect(result.published).toEqual([asset]);
      expect(result.withdrawn).toEqual([]);
      expect(result.notWithdrawn).toEqual([]);
      expect(result.deleted).toEqual([]);
      expect(result.resource.publishedAt).toBeInstanceOf(Date);
      expect(result.resource.version).toBeGreaterThan(withItem.resource.version);

      const row = await assetRow(asset);
      expect(row?.visibility).toBe('public');
      const name = await publicNameOf(asset);
      expect(name).toMatch(/\.pdf$/);
      const copy = await stores.public.get(name);
      expect(copy).not.toBeNull();
      expect(copy?.contentType).toBe('application/pdf');

      const stored = await resourceRow(created.id);
      expect(stored.published_at).toBeInstanceOf(Date);
      expect(stored.version).toBe(result.resource.version);
      expect(await entries(created.id, 'resource.publish')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 13
// ---------------------------------------------------------------------------------------------------------

describe('13: unpublishResource', () => {
  test(
    '13: clears published_at, withdraws its PDF from the public store and writes one entry',
    async () => {
      const asset = await readyPdf();
      const published = await publishedWith(asset);
      const name = await publicNameOf(asset);
      expect(await stores.public.get(name)).not.toBeNull();

      const result = await unpublish(published.resource.id, published.resource.version);

      expect(result.resource.publishedAt).toBeNull();
      expect(result.withdrawn).toEqual([asset]);
      expect(result.notWithdrawn).toEqual([]);
      expect((await resourceRow(published.resource.id)).published_at).toBeNull();
      expect((await assetRow(asset))?.visibility).toBe('private');
      expect(await stores.public.get(name)).toBeNull();
      expect(await entries(published.resource.id, 'resource.unpublish')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '13: a withdrawal that fails is named in notWithdrawn, and the resource is unpublished all the same',
    async () => {
      const asset = await readyPdf();
      const published = await publishedWith(asset);
      const name = await publicNameOf(asset);
      const refusing = watchedStores({
        delete: () => Promise.reject(new Error('the medium refused a removal')),
      });

      const result = await unpublish(published.resource.id, published.resource.version, {
        stores: refusing,
      });

      expect(result.notWithdrawn).toEqual([asset]);
      expect(result.withdrawn).toEqual([]);
      expect(result.resource.publishedAt).toBeNull();
      expect((await resourceRow(published.resource.id)).published_at).toBeNull();
      expect((await assetRow(asset))?.visibility).toBe('public');
      expect(await stores.public.get(name)).not.toBeNull();
      expect(await entries(published.resource.id, 'resource.unpublish')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 14
// ---------------------------------------------------------------------------------------------------------

describe('14: the files around the mark of a publication', () => {
  test(
    '14: a PDF withdrawn by withdrawAsset between step 2 and the mark makes publishResource stale, with nothing written',
    async () => {
      const asset = await readyPdf();
      const created = await newResource([announced]);
      const withItem = await setPdf(created.id, asset, created.version);

      const state = { written: false, committed: false, done: false, withdrawn: false };
      const watched = watchedStores({
        put: () => {
          state.written = true;
          return Promise.resolve();
        },
      });
      const error = await withClient(database.urls.app, (client) => {
        const between = watchedClient(client, {
          // The first statement after the commit of step 2's publication: the PDF is withdrawn there, on a
          // connection of its own, while this one holds no lock.
          before: async () => {
            if (!state.committed || state.done) return;
            state.done = true;
            await withClient(database.urls.app, (other) =>
              withdrawAsset({ client: other, stores, id: asset }),
            );
            state.withdrawn = true;
          },
          after: (text) => {
            if (state.written && COMMIT.test(text)) state.committed = true;
          },
        });
        return rejectionOf(
          publish(created.id, withItem.resource.version, { client: between, stores: watched }),
        );
      });

      expect(state.withdrawn).toBe(true);
      expect(error).toBeInstanceOf(ResourceError);
      expect(error).toMatchObject({ code: 'stale' });
      expect(await resourceRow(created.id)).toEqual({
        version: withItem.resource.version,
        published_at: null,
      });
      expect(await entries(created.id, 'resource.publish')).toEqual([]);
      expect((await assetRow(asset))?.visibility).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    '14: a failure of the mark withdraws the PDF step 2 made public, and is thrown on',
    async () => {
      const asset = await readyPdf();
      const created = await newResource([announced]);
      const withItem = await setPdf(created.id, asset, created.version);
      const failure = new Error('the audit entry was refused');
      const put: string[] = [];
      const watched = watchedStores({
        put: (key) => {
          put.push(key);
          return Promise.resolve();
        },
      });

      const error = await withClient(database.urls.app, (client) => {
        const failing = watchedClient(client, {
          before: (text) =>
            /insert\s+into\s+audit_event/i.test(text) ? Promise.reject(failure) : Promise.resolve(),
        });
        return rejectionOf(
          publish(created.id, withItem.resource.version, { client: failing, stores: watched }),
        );
      });

      expect(error).toBe(failure);
      expect(put.length).toBeGreaterThan(0);
      for (const key of put) expect(await stores.public.get(key)).toBeNull();
      expect((await assetRow(asset))?.visibility).toBe('private');
      expect(await resourceRow(created.id)).toEqual({
        version: withItem.resource.version,
        published_at: null,
      });
      expect(await entries(created.id, 'resource.publish')).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 15
// ---------------------------------------------------------------------------------------------------------

describe('15: setItem and removeItem', () => {
  test(
    '15: a new PDF on a published resource is published before the mark; the replaced one is withdrawn after it and deleted from the private store',
    async () => {
      const replaced = await readyPdf();
      const published = await publishedWith(replaced);
      const replacedName = await publicNameOf(replaced);
      const next = await readyPdf();
      const id = published.resource.id;

      const seen: { atPut: (string | null)[]; atDelete: (string | null)[] } = {
        atPut: [],
        atDelete: [],
      };
      const watched = watchedStores({
        put: async () => {
          seen.atPut.push(await itemAsset(id));
        },
        delete: async () => {
          seen.atDelete.push(await itemAsset(id));
        },
      });

      const result = await setPdf(id, next, published.resource.version, { stores: watched });

      expect(result.published).toEqual([next]);
      expect(result.withdrawn).toEqual([replaced]);
      expect(result.deleted).toEqual([replaced]);
      expect(result.notWithdrawn).toEqual([]);
      // When the new PDF was copied the row still named the old one; when the old one's copy was removed
      // the row named the new one.
      expect(seen.atPut.length).toBeGreaterThan(0);
      expect(seen.atPut.every((asset) => asset === replaced)).toBe(true);
      expect(seen.atDelete.length).toBeGreaterThan(0);
      expect(seen.atDelete[0]).toBe(next);

      expect(await itemAsset(id)).toBe(next);
      expect((await assetRow(next))?.visibility).toBe('public');
      expect(await stores.public.get(await publicNameOf(next))).not.toBeNull();
      expect(await assetRow(replaced)).toBeNull();
      expect(await stores.private.get(originalKey(replaced))).toBeNull();
      expect(await stores.public.get(replacedName)).toBeNull();
      expect((await resourceRow(id)).published_at).toBeInstanceOf(Date);
      expect(await entries(id, 'resource.set_item')).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    '15: on an unpublished resource the replaced PDF is deleted, and nothing is published',
    async () => {
      const first = await readyPdf();
      const second = await readyPdf();
      const created = await newResource();
      const withFirst = await setPdf(created.id, first, created.version);
      expect(withFirst.deleted).toEqual([]);

      const result = await setPdf(created.id, second, withFirst.resource.version);

      expect(result.deleted).toEqual([first]);
      expect(result.published).toEqual([]);
      expect(result.withdrawn).toEqual([]);
      expect(await assetRow(first)).toBeNull();
      expect(await stores.private.get(originalKey(first))).toBeNull();
      expect((await assetRow(second))?.visibility).toBe('private');
      expect(await stores.private.get(originalKey(second))).not.toBeNull();
      expect(await itemAsset(created.id)).toBe(second);
    },
    LONG_TIMEOUT,
  );

  test(
    '15: removeItem of the last item of a published resource is invalid, and the item stays',
    async () => {
      const asset = await readyPdf();
      const published = await publishedWith(asset);
      const id = published.resource.id;

      const error = await rejectionOf(
        withClient(database.urls.app, (client) =>
          removeItem({
            client,
            stores,
            context: manager(),
            id,
            locale: 'en',
            expected: published.resource.version,
          }),
        ),
      );

      expect(error).toBeInstanceOf(ResourceError);
      expect(error).toMatchObject({ code: 'invalid' });
      expect(await itemAsset(id)).toBe(asset);
      expect(await resourceRow(id)).toEqual({
        version: published.resource.version,
        published_at: expect.any(Date) as unknown,
      });
      expect((await assetRow(asset))?.visibility).toBe('public');
      expect(await entries(id, 'resource.remove_item')).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The lead's ruling 1: the rule of decision 7 checked inside the caller's transaction
// ---------------------------------------------------------------------------------------------------------

describe('ruling 1: setSeasons checks the rule of decision 7 inside the caller transaction', () => {
  test(
    'ruling 1: setSeasons refuses, before it returns, a published resource the caller left without an item, and the caller never reaches its commit',
    async () => {
      const asset = await readyPdf();
      const published = await publishedWith(asset);
      const id = published.resource.id;
      let returned = false;

      const error = await rejectionOf(
        withClient(database.urls.app, (client) =>
          withContext(client, manager(), async (inner) => {
            // An earlier statement of the caller's transaction breaks the rule; its check is deferred.
            await inner.query(`delete from resource_item where resource_id = $1`, [id]);
            const result = await setSeasons(inner, {
              id,
              seasons: [announced],
              expected: published.resource.version,
            });
            returned = true;
            return result;
          }),
        ),
      );

      // The refusal is this package's error, thrown by setSeasons, and not the driver's at the commit.
      expect(error).toBeInstanceOf(ResourceError);
      expect(['not_visible', 'invalid']).toContain((error as ResourceError).code);
      expect(returned).toBe(false);
      expect(await itemAsset(id)).toBe(asset);
      expect(await resourceRow(id)).toEqual({
        version: published.resource.version,
        published_at: expect.any(Date) as unknown,
      });
      expect(await entries(id, 'resource.set_seasons')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// 18
// ---------------------------------------------------------------------------------------------------------

describe('18: the public use of a published resource', () => {
  const PAGE: PageKey = 'about';
  let asset: string;
  let published: ChangeResult;

  function richText(n: number): Block {
    return {
      key: `b${n.toString(36).padStart(10, '0')}`,
      type: 'rich_text',
      body: { en: 'Hello' },
    };
  }

  /** Opens the page's draft and saves `blocks` into it, in a transaction of its own. */
  async function draftOf(blocks: Block[]): Promise<number> {
    return withClient(database.urls.app, async (client) => {
      await client.query('begin');
      try {
        const draft = await openDraft(client, { key: PAGE, personId: person });
        const saved = await saveDraft(client, {
          key: PAGE,
          blocks,
          expected: draft.version,
          personId: person,
        });
        await client.query('commit');
        return saved.version;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      }
    });
  }

  function publishThePage(expected: number) {
    return withClient(database.urls.app, (client) =>
      publishPage({ client, stores, key: PAGE, expected, personId: person }),
    );
  }

  beforeAll(async () => {
    asset = await readyPdf();
    published = await publishedWith(asset);
  }, LONG_TIMEOUT);

  test(
    '18: asset_in_public_use is true for the PDF of a published resource',
    async () => {
      expect((await assetRow(asset))?.visibility).toBe('public');
      expect(await inPublicUse(asset)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    "18: P1-04's publishPage leaves such a PDF public when an earlier revision of the page named it",
    async () => {
      const first = await draftOf([richText(1)]);
      // The draft names the PDF as the superuser writes it, so that once published the PDF is a candidate
      // of the next publication's withdrawal.
      await withClient(database.urls.admin, (client) =>
        client.query(
          `insert into page_revision_media (revision_id, asset_id)
           select r.id, $2::uuid from page_revision r join page p on p.id = r.page_id
            where p.key = $1 and r.status = 'draft'`,
          [PAGE, asset],
        ),
      );
      await publishThePage(first);
      const second = await draftOf([richText(2)]);

      const result = await publishThePage(second);

      expect(result.withdrawn).not.toContain(asset);
      expect(result.notWithdrawn).not.toContain(asset);
      expect((await assetRow(asset))?.visibility).toBe('public');
      expect(await inPublicUse(asset)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    "18: P1-01's archiving of a season whose hero is that PDF leaves it public",
    async () => {
      const season = await insertSeason('thanks', asset);
      const version = await withClient(database.urls.admin, async (client) => {
        const found = await client.query<{ version: number }>(
          `select version from season where id = $1`,
          [season],
        );
        return found.rows[0]?.version ?? -1;
      });

      const result = await withClient(database.urls.app, (client) =>
        changeState({
          client,
          stores,
          context: organisationManager(person),
          season,
          target: 'archived',
          expected: version,
        }),
      );

      expect(result.season.state).toBe('archived');
      expect(result.withdrawn).not.toContain(asset);
      expect(result.notWithdrawn).not.toContain(asset);
      expect((await assetRow(asset))?.visibility).toBe('public');
      expect(await inPublicUse(asset)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    '18: asset_in_public_use is false once the resource is withdrawn',
    async () => {
      const current = await resourceOf(published.resource.id);
      await unpublish(current.id, current.version);
      expect(await inPublicUse(asset)).toBe(false);
      expect((await assetRow(asset))?.visibility).toBe('private');
    },
    LONG_TIMEOUT,
  );
});
