import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import type { MediaClient } from '../../media/src/assets.ts';
import { publishAsset, withdrawAsset } from '../../media/src/publish.ts';
import type { MediaStores } from '../../media/src/store.ts';
import type { PageKey } from '../src/blocks.ts';
import { ContentError } from '../src/errors.ts';
import { publishPage } from '../src/publish.ts';
import { getDraft, openDraft, saveDraft } from '../src/store.ts';
import {
  blockKey,
  hero,
  makeWorld,
  MEDIA_LOCK,
  people,
  richText,
  until,
  watch,
  type World,
} from './support/world.ts';

// The lead's tests of the publication, added after the mutation checks of part 1 (docs/slices/P1-04.md, "As
// built, and after the review"): each rule below could be taken out of `publish.ts` without a test failing.
// What happens between two steps of a publication is made to happen by standing between the publication and
// its connection, or by holding the lock a step waits for. A test that waits for a step to block polls for
// what shows it, a backend that waits on a lock in pg_stat_activity, within a bound (ruling 24).

const LONG_TIMEOUT = 120_000;

let world: World;

beforeAll(async () => {
  world = await makeWorld();
}, LONG_TIMEOUT);

afterAll(async () => {
  await world.drop();
}, LONG_TIMEOUT);

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise was not rejected');
}

/** Whether a backend of the world's database waits on an advisory lock. */
async function waitsOnAdvisoryLock(): Promise<boolean> {
  return (await world.lockWaits()).some((wait) => wait.event === 'advisory');
}

/**
 * A connection that runs `act` once, just before the first statement whose text holds `mark` is sent.
 */
function before(mark: string, act: () => Promise<void>): (client: MediaClient) => MediaClient {
  let done = false;
  return (client) => ({
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of pg's query
    async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
      if (!done && text.includes(mark)) {
        done = true;
        await act();
      }
      return client.query<R>(text, values);
    },
  });
}

describe('a draft that names a file that is no image', () => {
  const key: PageKey = 'privacy';
  let pdf: string;
  let error: unknown;

  beforeAll(async () => {
    // The store refuses such a draft when it is saved; this row is written past it.
    pdf = await withClient(world.database.urls.admin, async (client) => {
      const asset = await client.query<{ id: string }>(
        `insert into media_asset (kind, content_type, hash, byte_size, state)
         values ('pdf', 'application/pdf', repeat('a', 64), 10, 'ready') returning id`,
      );
      const id = asset.rows[0]?.id ?? '';
      const page = await client.query<{ id: string }>(
        `insert into page (key) values ($1) returning id`,
        [key],
      );
      const revision = await client.query<{ id: string }>(
        `insert into page_revision (page_id, number, blocks, created_by)
         values ($1, 1, $2::jsonb, $3) returning id`,
        [page.rows[0]?.id, JSON.stringify([hero(1, id)]), world.person],
      );
      await client.query(
        `insert into page_revision_media (revision_id, asset_id) values ($1, $2)`,
        [revision.rows[0]?.id, id],
      );
      return id;
    });
    error = await rejectionOf(world.publish(key, 1));
  }, LONG_TIMEOUT);

  test('is refused with not_ready, the picture field named', () => {
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({
      code: 'not_ready',
      errors: [{ block: blockKey(1), field: 'picture.asset', code: 'not_ready' }],
    });
  });

  test('publishes neither the page nor the file', async () => {
    expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'draft' }]);
    expect(await world.visibilityOf(pdf)).toBe('private');
  });
});

describe('a draft saved by someone else between the read and the mark', () => {
  const key: PageKey = 'home';
  let image: string;
  let error: unknown;

  beforeAll(async () => {
    image = await world.readyImage();
    const draft = await world.draftOf(key, [hero(1, image)]);
    // The other save leaves blocks no publication would take: a headline without English.
    const unfinished = { key: blockKey(2), type: 'hero', headline: { en: '' } };
    const other = before(`hashtextextended('page/'`, async () => {
      await world.inApp((client) =>
        saveDraft(client, {
          key,
          blocks: [unfinished],
          expected: draft.version,
          personId: world.person,
        }),
      );
    });
    error = await rejectionOf(world.publish(key, draft.version, { wrap: other }));
  }, LONG_TIMEOUT);

  test('is refused with stale', () => {
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({ code: 'stale' });
  });

  test('leaves the draft a draft, with the blocks of the later save', async () => {
    expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'draft' }]);
    const draft = await withClient(world.database.urls.app, (client) => getDraft(client, key));
    expect(draft?.blocks.map((block) => block.key)).toEqual([blockKey(2)]);
  });

  test('withdraws again the picture it had made public', async () => {
    expect(await world.visibilityOf(image)).toBe('private');
  });
});

describe('a picture withdrawn between the read and the mark', () => {
  const key: PageKey = 'about';
  let shown: string;
  let fresh: string;
  let error: unknown;
  let version = 0;

  beforeAll(async () => {
    // `shown` is public before the publication begins; `fresh` is made public by it.
    shown = await world.readyImage();
    fresh = await world.readyImage();
    await withClient(world.database.urls.app, (client) =>
      publishAsset({ client, stores: world.stores, id: shown }),
    );
    const draft = await world.draftOf(key, [hero(1, shown), people(2, fresh)]);
    ({ version } = draft);
    const withdrawn = before('pg_advisory_xact_lock_shared', async () => {
      await withClient(world.database.urls.app, (client) =>
        withdrawAsset({ client, stores: world.stores, id: shown }),
      );
    });
    error = await rejectionOf(world.publish(key, draft.version, { wrap: withdrawn }));
  }, LONG_TIMEOUT);

  test('is refused with not_ready, the field of that picture named and no other', () => {
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({
      code: 'not_ready',
      errors: [{ block: blockKey(1), field: 'picture.asset', code: 'not_ready' }],
    });
  });

  test('leaves the draft a draft and both pictures private', async () => {
    expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'draft' }]);
    expect(await world.visibilityOf(shown)).toBe('private');
    expect(await world.visibilityOf(fresh)).toBe('private');
  });

  test(
    'run again, publishes the page and both pictures',
    async () => {
      const result = await world.publish(key, version);
      expect(result.revision.status).toBe('published');
      expect([...result.published].sort()).toEqual([shown, fresh].sort());
    },
    LONG_TIMEOUT,
  );
});

describe('what a publication lists as published', () => {
  test(
    'is what it made public itself: a picture that was public already is not named',
    async () => {
      const already = await world.readyImage();
      const fresh = await world.readyImage();
      const first = await world.draftOf('contact', [hero(1, already)]);
      await world.publish('contact', first.version);
      expect(await world.visibilityOf(already)).toBe('public');
      const draft = await world.draftOf('mission', [hero(1, already), people(2, fresh)]);

      const result = await world.publish('mission', draft.version);

      expect(result.published).toEqual([fresh]);
      expect(await world.visibilityOf(already)).toBe('public');
      expect(await world.visibilityOf(fresh)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});

describe('a draft opened while a publication marks its page', () => {
  test(
    'waits for the mark, and is made from the revision just published',
    async () => {
      const key: PageKey = 'resources';
      const draft = await world.draftOf(key, [richText(1, 'First')]);
      let waited: boolean | undefined;
      let opened: Promise<{ number: number; blocks: { key: string }[] }> | undefined;

      const result = await world.publish(key, draft.version, {
        // `record` runs inside the marking transaction, after the mark and before its commit.
        record: async () => {
          opened = world.inApp((client) => openDraft(client, { key, personId: world.person }));
          const watched = watch(opened);
          await until('the draft to wait on the lock of its page', waitsOnAdvisoryLock);
          waited = !watched.settled();
        },
      });

      expect(waited).toBe(true);
      expect(result.revision.number).toBe(1);
      const next = await opened;
      expect(next?.number).toBe(2);
      expect(next?.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(await world.revisionsOf(key)).toEqual([
        { number: 1, status: 'published' },
        { number: 2, status: 'draft' },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('the lock between a mark and a withdrawal', () => {
  test(
    'a mark waits while a withdrawal holds it',
    async () => {
      const key: PageKey = 'rules';
      const draft = await world.draftOf(key, [richText(1)]);

      await withClient(world.database.urls.app, async (holder) => {
        await holder.query(`select pg_advisory_lock(${MEDIA_LOCK})`);
        const publication = world.publish(key, draft.version);
        const watched = watch(publication);
        try {
          await until('the mark to wait on the lock', waitsOnAdvisoryLock);
          expect(watched.settled()).toBe(false);
          expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'draft' }]);
        } finally {
          await holder.query(`select pg_advisory_unlock(${MEDIA_LOCK})`);
        }
        const result = await publication;
        expect(result.revision.status).toBe('published');
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a withdrawal waits while a mark holds it, with the page already published',
    async () => {
      const key: PageKey = 'get-involved';
      const image = await world.readyImage();
      const first = await world.draftOf(key, [hero(1, image)]);
      await world.publish(key, first.version);
      const second = await world.draftOf(key, [richText(2)]);

      await withClient(world.database.urls.app, async (holder) => {
        // As the mark of another page holds it: shared, until its transaction ends.
        await holder.query('begin');
        await holder.query(`select pg_advisory_xact_lock_shared(${MEDIA_LOCK})`);
        const publication = world.publish(key, second.version);
        const watched = watch(publication);
        try {
          await until(
            'the page to be published and its withdrawal to wait on the lock',
            async () =>
              (await world.revisionsOf(key)).at(-1)?.status === 'published' &&
              (await waitsOnAdvisoryLock()),
          );
          expect(watched.settled()).toBe(false);
          // The mark took the lock shared beside the holder and is committed; only the withdrawal waits.
          expect(await world.revisionsOf(key)).toEqual([
            { number: 1, status: 'published' },
            { number: 2, status: 'published' },
          ]);
          expect(await world.visibilityOf(image)).toBe('public');
        } finally {
          await holder.query('rollback');
        }
        const result = await publication;
        expect(result.withdrawn).toEqual([image]);
        expect(await world.visibilityOf(image)).toBe('private');
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'is held by no connection at the begin of a transaction, and is free again after a withdrawal',
    async () => {
      const key: PageKey = 'terms';
      const image = await world.readyImage();
      const first = await world.draftOf(key, [hero(1, image)]);
      await world.publish(key, first.version);
      const second = await world.draftOf(key, [richText(2)]);

      await withClient(world.database.urls.app, async (client) => {
        // The advisory locks the connection holds at each BEGIN it sends: every lock of a publication is a
        // transaction's, so none is held between two of them (ruling 17).
        const atBegin: number[] = [];
        const raw: MediaClient = client;
        const counting: MediaClient = {
          // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the shape of pg's query
          async query<R = Record<string, unknown>>(text: string, values?: unknown[]) {
            if (text === 'begin') {
              const held = await client.query<{ held: number }>(
                `select count(*)::int as held from pg_locks
                  where locktype = 'advisory' and pid = pg_backend_pid()`,
              );
              atBegin.push(held.rows[0]?.held ?? -1);
            }
            return raw.query<R>(text, values);
          },
        };
        const result = await publishPage({
          client: counting,
          stores: world.stores,
          key,
          expected: second.version,
          personId: world.person,
        });
        expect(result.withdrawn).toEqual([image]);
        // The check of the connection, the mark, and the withdrawal of the one picture.
        expect(atBegin).toEqual([0, 0, 0]);

        // The connection of the publication is still open here: a lock it kept would still be held.
        const free = await withClient(world.database.urls.app, async (other) => {
          const tried = await other.query<{ free: boolean }>(
            `select pg_try_advisory_lock(${MEDIA_LOCK}) as free`,
          );
          if (tried.rows[0]?.free === true) {
            await other.query(`select pg_advisory_unlock(${MEDIA_LOCK})`);
          }
          return tried.rows[0]?.free;
        });
        expect(free).toBe(true);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a picture another page left public', () => {
  test(
    'is not withdrawn by the publication of a different page, and is by the next one of its own',
    async () => {
      // Its own world: every page key of the shared one is taken by the tests above.
      const own = await makeWorld();
      try {
        const image = await own.readyImage();
        const first = await own.draftOf('home', [hero(1, image)]);
        await own.publish('home', first.version);
        let removals = 0;
        const failing: MediaStores = {
          private: own.stores.private,
          public: {
            get: (name) => own.stores.public.get(name),
            put: (name, body, contentType) => own.stores.public.put(name, body, contentType),
            delete: (name) => {
              removals += 1;
              if (removals === 1) return Promise.reject(new Error('the medium refused a removal'));
              return own.stores.public.delete(name);
            },
          },
        };
        const second = await own.draftOf('home', [richText(2)]);
        const left = await own.publish('home', second.version, { stores: failing });
        expect(left.notWithdrawn).toEqual([image]);
        expect(await own.visibilityOf(image)).toBe('public');

        // Two publications of the other page, so that its new revision has a number of its own: the
        // picture was named by revision 1 of its page.
        for (const [number, words] of [
          [1, 'First'],
          [2, 'Second'],
          [3, 'Third'],
        ] as const) {
          const other = await own.draftOf('about', [richText(number, words)]);
          const elsewhere = await own.publish('about', other.version);

          expect(elsewhere.revision.number).toBe(number);
          expect(elsewhere.withdrawn).toEqual([]);
          expect(elsewhere.notWithdrawn).toEqual([]);
          expect(await own.visibilityOf(image)).toBe('public');
        }

        const third = await own.draftOf('home', [richText(3)]);
        const again = await own.publish('home', third.version);
        expect(again.withdrawn).toEqual([image]);
        expect(await own.visibilityOf(image)).toBe('private');
      } finally {
        await own.drop();
      }
    },
    LONG_TIMEOUT,
  );
});

// The review's ruling 16: the mark reads the pictures it checks `for share`. A withdrawal under way by the
// media library's own `withdrawAsset`, which takes no lock of the pages, makes the mark wait, and the mark
// reads what the withdrawal left.
describe('a withdrawal under way when the mark checks its pictures', () => {
  test(
    'makes the mark wait, and the publication is refused with not_ready',
    async () => {
      // Its own world: every page key of the shared one is taken by the tests above.
      const own = await makeWorld();
      let withdrawal: Promise<unknown> = Promise.resolve();
      let publication: Promise<unknown> = Promise.resolve();
      const release = Promise.withResolvers<undefined>();
      try {
        const shown = await own.readyImage();
        await withClient(own.database.urls.app, (client) =>
          publishAsset({ client, stores: own.stores, id: shown }),
        );
        const draft = await own.draftOf('home', [hero(1, shown)]);
        const deleting = Promise.withResolvers<undefined>();
        // A public store whose removal waits for the test: the withdrawal holds its transaction open there.
        const holding: MediaStores = {
          private: own.stores.private,
          public: {
            get: (name) => own.stores.public.get(name),
            put: (name, body, contentType) => own.stores.public.put(name, body, contentType),
            delete: async (name) => {
              deleting.resolve(undefined);
              await release.promise;
              await own.stores.public.delete(name);
            },
          },
        };
        let pid: number | undefined;
        const wrap = (client: MediaClient): MediaClient =>
          before('pg_advisory_xact_lock_shared', async () => {
            const backend = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
            pid = backend.rows[0]?.pid;
            withdrawal = withClient(own.database.urls.app, (other) =>
              withdrawAsset({ client: other, stores: holding, id: shown }),
            );
            await Promise.race([deleting.promise, withdrawal]);
          })(client);

        publication = own.publish('home', draft.version, { wrap });
        const watched = watch(publication);
        try {
          await until(
            'the mark to wait on a lock',
            async () =>
              pid !== undefined && (await own.lockWaits()).some((wait) => wait.pid === pid),
          );
          expect(watched.settled()).toBe(false);
        } finally {
          release.resolve(undefined);
        }

        expect(await withdrawal).toMatchObject({ id: shown, visibility: 'private' });
        const error = await rejectionOf(publication);
        expect(error).toBeInstanceOf(ContentError);
        expect(error).toMatchObject({
          code: 'not_ready',
          errors: [{ block: blockKey(1), field: 'picture.asset', code: 'not_ready' }],
        });
        expect(await own.revisionsOf('home')).toEqual([{ number: 1, status: 'draft' }]);
        expect(await own.visibilityOf(shown)).toBe('private');
      } finally {
        release.resolve(undefined);
        await withdrawal.catch(() => undefined);
        await publication.catch(() => undefined);
        await own.drop();
      }
    },
    LONG_TIMEOUT,
  );
});
