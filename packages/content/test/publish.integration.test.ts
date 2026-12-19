import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { recordChange } from '../../db/src/records.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import type { MediaClient } from '../../media/src/assets.ts';
import { processAsset } from '../../media/src/process.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { plainPng } from '../../media/test/support/images.ts';
import type { Block, PageKey } from '../src/blocks.ts';
import { ContentError, NotWithdrawnError } from '../src/errors.ts';
import { publishPage } from '../src/publish.ts';
import { getDraft, openDraft, restoreRevision, saveDraft, type Revision } from '../src/store.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 120_000;

let database: Migrated;
let root: string;
let stores: MediaStores;
let person: string;
/** Sizes already given to an image, so that no two images of one file share public copies. */
let nextWidth = 400;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'content-publish-'));
  const privateRoot = join(root, 'private');
  const publicRoot = join(root, 'public');
  await mkdir(privateRoot);
  await mkdir(publicRoot);
  stores = { private: directoryStore(privateRoot), public: directoryStore(publicRoot) };
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Example', 'Person', 'staff') returning id`,
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no person');
    return row.id;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------------------------------------

function blockKey(n: number): string {
  return `b${n.toString(36).padStart(10, '0')}`;
}

function asBlock(value: unknown): Block {
  return value as Block;
}

function richText(n: number, en = 'Hello'): Block {
  return asBlock({ key: blockKey(n), type: 'rich_text', body: { en } });
}

function hero(n: number, asset?: string): Block {
  return asBlock({
    key: blockKey(n),
    type: 'hero',
    headline: { en: 'Welcome' },
    ...(asset === undefined ? {} : { picture: { asset, alt: { en: 'A field' } } }),
  });
}

/** A `people` block whose one person has a picture. */
function people(n: number, asset: string): Block {
  return asBlock({
    key: blockKey(n),
    type: 'people',
    people: [
      {
        name: 'Anna Example',
        role: { en: 'Leader' },
        picture: { asset, alt: { en: 'Anna Example' } },
      },
    ],
  });
}

// ---------------------------------------------------------------------------------------------------------
// Images and pages
// ---------------------------------------------------------------------------------------------------------

async function uploadedImage(): Promise<string> {
  nextWidth += 40;
  const body = await plainPng(nextWidth, 300);
  const result = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  return result.id;
}

async function readyImage(): Promise<string> {
  const id = await uploadedImage();
  const outcome = await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  expect(outcome).toEqual({ id, state: 'ready' });
  return id;
}

/** Opens the draft of a page (as the application does, in a transaction of its own) and saves the blocks. */
async function draftOf(key: PageKey, blocks: Block[]): Promise<Revision> {
  return withClient(database.urls.app, async (client) => {
    await client.query('begin');
    try {
      const draft = await openDraft(client, { key, personId: person });
      const saved = await saveDraft(client, {
        key,
        blocks,
        expected: draft.version,
        personId: person,
      });
      await client.query('commit');
      return saved;
    } catch (error) {
      await client.query('rollback').catch(() => undefined);
      throw error;
    }
  });
}

interface PublishExtras {
  stores?: MediaStores;
  record?: (client: MediaClient, revision: Revision) => Promise<void>;
}

function publish(key: PageKey, expected: number, extras: PublishExtras = {}) {
  return withClient(database.urls.app, (client) =>
    publishPage({
      client,
      stores: extras.stores ?? stores,
      key,
      expected,
      personId: person,
      ...(extras.record === undefined ? {} : { record: extras.record }),
    }),
  );
}

async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise was not rejected');
}

interface RevisionRow {
  number: number;
  status: string;
  published_at: Date | null;
  published_by: string | null;
}

async function revisionRows(key: string): Promise<RevisionRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<RevisionRow>(
      `select r.number, r.status, r.published_at, r.published_by
         from page_revision r join page p on p.id = r.page_id
        where p.key = $1 order by r.number`,
      [key],
    );
    return result.rows;
  });
}

async function visibilityOf(id: string): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ visibility: string }>(
      `select visibility from media_asset where id = $1`,
      [id],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such asset');
    return row.visibility;
  });
}

// ---------------------------------------------------------------------------------------------------------

describe('publishPage of a draft with a picture that is not ready', () => {
  const key: PageKey = 'home';
  let ready: string;
  let pending: string;
  let draft: Revision;
  let error: unknown;

  beforeAll(async () => {
    ready = await readyImage();
    pending = await uploadedImage();
    draft = await draftOf(key, [hero(1, ready), people(2, pending)]);
    error = await rejectionOf(publish(key, draft.version));
  }, LONG_TIMEOUT);

  test('is refused with not_ready', () => {
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({ code: 'not_ready' });
  });

  test('names the block and the picture field that is not ready', () => {
    const errors = (error as ContentError).errors ?? [];
    expect(
      errors.some(
        (entry) =>
          entry.block === blockKey(2) &&
          entry.code === 'not_ready' &&
          entry.field.includes('picture'),
      ),
    ).toBe(true);
  });

  test('publishes nothing: the ready picture stays private', async () => {
    expect(await visibilityOf(ready)).toBe('private');
  });

  test('leaves the draft a draft, as it was', async () => {
    expect(await revisionRows(key)).toEqual([
      { number: 1, status: 'draft', published_at: null, published_by: null },
    ]);
    const after = await withClient(database.urls.app, (client) => getDraft(client, key));
    expect(after?.version).toBe(draft.version);
  });
});

describe('publishPage of a draft with ready pictures', () => {
  const key: PageKey = 'about';
  let image: string;
  let draft: Revision;
  let result: Awaited<ReturnType<typeof publishPage>>;
  const seen: { inside: string[]; outside: string[]; revisions: Revision[] } = {
    inside: [],
    outside: [],
    revisions: [],
  };

  beforeAll(async () => {
    image = await readyImage();
    draft = await draftOf(key, [hero(1, image)]);
    result = await publish(key, draft.version, {
      record: async (client, revision) => {
        seen.revisions.push(revision);
        const own = await client.query<{ status: string }>(
          `select r.status from page_revision r join page p on p.id = r.page_id where p.key = $1`,
          [key],
        );
        seen.inside.push(...own.rows.map((row) => row.status));
        seen.outside.push(...(await revisionRows(key)).map((row) => row.status));
      },
    });
  }, LONG_TIMEOUT);

  test('makes the picture public', async () => {
    expect(await visibilityOf(image)).toBe('public');
  });

  test('lists the picture it published and no picture it withdrew', () => {
    expect(result.published).toEqual([image]);
    expect(result.withdrawn).toEqual([]);
    expect(result.notWithdrawn).toEqual([]);
  });

  test('gives the draft back as a published revision of the same number', () => {
    expect(result.revision).toMatchObject({
      pageKey: key,
      number: draft.number,
      status: 'published',
    });
    expect(result.revision.publishedAt).toBeInstanceOf(Date);
  });

  test('makes the draft the current revision, with published_at and published_by', async () => {
    const rows = await revisionRows(key);
    expect(rows).toEqual([
      {
        number: draft.number,
        status: 'published',
        published_at: expect.any(Date) as unknown,
        published_by: person,
      },
    ]);
  });

  test('calls record once, with the published revision', () => {
    expect(seen.revisions).toHaveLength(1);
    expect(seen.revisions[0]).toMatchObject({ pageKey: key, status: 'published' });
  });

  test('calls record inside the marking transaction: its own connection sees the mark, others do not yet', () => {
    expect(seen.inside).toEqual(['published']);
    expect(seen.outside).toEqual(['draft']);
  });
});

describe('publishPage when record throws', () => {
  const key: PageKey = 'mission';
  const failure = new Error('the audit entry was refused');
  let draft: Revision;
  let error: unknown;

  beforeAll(async () => {
    draft = await draftOf(key, [richText(1)]);
    error = await rejectionOf(
      publish(key, draft.version, {
        record: () => Promise.reject(failure),
      }),
    );
  }, LONG_TIMEOUT);

  test('throws the error of record on', () => {
    expect(error).toBe(failure);
  });

  test('leaves the draft a draft', async () => {
    expect(await revisionRows(key)).toEqual([
      { number: 1, status: 'draft', published_at: null, published_by: null },
    ]);
  });
});

describe('publishing a revision that drops a picture', () => {
  let dropped: string;
  let shared: string;
  const page: PageKey = 'resources';

  test(
    'withdraws the picture when no other page current revision uses it',
    async () => {
      dropped = await readyImage();
      const first = await draftOf(page, [hero(1, dropped)]);
      await publish(page, first.version);
      expect(await visibilityOf(dropped)).toBe('public');
      const second = await draftOf(page, [richText(2)]);

      const result = await publish(page, second.version);

      expect(result.withdrawn).toEqual([dropped]);
      expect(result.published).toEqual([]);
      expect(await visibilityOf(dropped)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    'brings the picture back when the older revision is restored and published',
    async () => {
      const opened = await withClient(database.urls.app, async (client) => {
        await client.query('begin');
        const draft = await openDraft(client, { key: page, personId: person });
        const restored = await restoreRevision(client, {
          key: page,
          number: 1,
          expected: draft.version,
          personId: person,
        });
        await client.query('commit');
        return restored;
      });

      const result = await publish(page, opened.version);

      expect(result.published).toEqual([dropped]);
      expect(await visibilityOf(dropped)).toBe('public');
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves the picture public when the current revision of another page uses it',
    async () => {
      shared = await readyImage();
      const one = await draftOf('rules', [hero(1, shared)]);
      await publish('rules', one.version);
      const other = await draftOf('get-involved', [hero(1, shared)]);
      await publish('get-involved', other.version);
      const next = await draftOf('rules', [richText(2)]);

      const result = await publish('rules', next.version);

      // A picture kept as in use is neither withdrawn nor left behind by a failure.
      expect(result.withdrawn).toEqual([]);
      expect(result.notWithdrawn).toEqual([]);
      expect(await visibilityOf(shared)).toBe('public');
    },
    LONG_TIMEOUT,
  );

  test(
    'still keeps the private original and the variants of a withdrawn picture',
    async () => {
      const withdrawnImage = dropped;
      const next = await draftOf(page, [richText(3)]);
      await publish(page, next.version);
      expect(await visibilityOf(withdrawnImage)).toBe('private');
      const row = await withClient(database.urls.admin, async (client) => {
        const found = await client.query<{ state: string; variants: unknown[] }>(
          `select state, variants from media_asset where id = $1`,
          [withdrawnImage],
        );
        return found.rows[0];
      });
      expect(row?.state).toBe('ready');
      expect(row?.variants.length).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );
});

describe('a store error during the publication of the pictures', () => {
  const key: PageKey = 'contact';
  const failure = new Error('the medium refused a write');
  let image: string;
  let draft: Revision;
  let error: unknown;

  beforeAll(async () => {
    image = await readyImage();
    draft = await draftOf(key, [hero(1, image)]);
    const failing: MediaStores = {
      private: stores.private,
      public: {
        get: (storeKey) => stores.public.get(storeKey),
        delete: (storeKey) => stores.public.delete(storeKey),
        put: () => Promise.reject(failure),
      },
    };
    error = await rejectionOf(publish(key, draft.version, { stores: failing }));
  }, LONG_TIMEOUT);

  test('is thrown on', () => {
    expect(error).toBe(failure);
  });

  test('leaves the draft a draft', async () => {
    expect(await revisionRows(key)).toEqual([
      { number: 1, status: 'draft', published_at: null, published_by: null },
    ]);
  });

  test('leaves the picture private', async () => {
    expect(await visibilityOf(image)).toBe('private');
  });

  test(
    'run again, publishes',
    async () => {
      const result = await publish(key, draft.version);
      expect(result.revision.status).toBe('published');
      expect(await visibilityOf(image)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});

describe('the checks that come before anything is written', () => {
  const key: PageKey = 'privacy';

  test('a page without a draft is refused with no_draft', async () => {
    const error = await rejectionOf(publish(key, 1));
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({ code: 'no_draft' });
  });

  test('a draft whose version is not the expected one is refused with stale', async () => {
    const draft = await draftOf(key, [richText(1)]);
    const error = await rejectionOf(publish(key, draft.version + 1));
    expect(error).toMatchObject({ code: 'stale' });
    expect((await revisionRows(key)).map((row) => row.status)).toEqual(['draft']);
  });

  test('a draft that does not pass in publish mode is refused with invalid and the errors', async () => {
    const draft = await withClient(database.urls.app, async (client) => {
      await client.query('begin');
      const current = await openDraft(client, { key, personId: person });
      const blank = asBlock({ key: blockKey(1), type: 'hero', headline: { en: '' } });
      const saved = await saveDraft(client, {
        key,
        blocks: [blank],
        expected: current.version,
        personId: person,
      });
      await client.query('commit');
      return saved;
    });

    const error = await rejectionOf(publish(key, draft.version));

    expect(error).toMatchObject({ code: 'invalid' });
    const errors = (error as ContentError).errors ?? [];
    expect(errors.some((entry) => entry.block === blockKey(1) && entry.code === 'blank')).toBe(
      true,
    );
    expect((await revisionRows(key)).map((row) => row.status)).toEqual(['draft']);
  });

  test('a connection inside a transaction is refused with in_transaction', async () => {
    const draft = await withClient(database.urls.app, async (client) => {
      await client.query('begin');
      const current = await openDraft(client, { key, personId: person });
      const saved = await saveDraft(client, {
        key,
        blocks: [richText(1)],
        expected: current.version,
        personId: person,
      });
      await client.query('commit');
      return saved;
    });

    const error = await withClient(database.urls.app, async (client) => {
      await client.query('begin');
      const refused = await rejectionOf(
        publishPage({ client, stores, key, expected: draft.version, personId: person }),
      );
      // The caller's transaction is still open and usable.
      const still = await client.query('select 1 as one');
      await client.query('rollback');
      return { refused, rows: still.rows.length };
    });

    expect(error.refused).toBeInstanceOf(ContentError);
    expect(error.refused).toMatchObject({ code: 'in_transaction' });
    expect(error.rows).toBe(1);
    expect((await revisionRows(key)).map((row) => row.status)).toEqual(['draft']);
  });
});

describe('two publications of one page started at once', () => {
  const key: PageKey = 'terms';
  let settled: PromiseSettledResult<Awaited<ReturnType<typeof publishPage>>>[];

  beforeAll(async () => {
    const draft = await draftOf(key, [richText(1)]);
    settled = await Promise.allSettled([publish(key, draft.version), publish(key, draft.version)]);
  }, LONG_TIMEOUT);

  test('give one published revision', () => {
    expect(settled.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
  });

  test('give one refusal, stale or no_draft', () => {
    const refused = settled.filter((outcome) => outcome.status === 'rejected');
    expect(refused).toHaveLength(1);
    const [outcome] = refused;
    expect(outcome?.reason).toBeInstanceOf(ContentError);
    expect(['stale', 'no_draft']).toContain((outcome?.reason as ContentError).code);
  });

  test('leave one new published revision of the page', async () => {
    expect((await revisionRows(key)).map((row) => [row.number, row.status])).toEqual([
      [1, 'published'],
    ]);
  });
});

// The review's ruling 2 (docs/slices/P1-04.md, "As built, and after the review"): nothing is thrown after
// the mark. A picture whose withdrawal fails is named in `notWithdrawn`, and a later publication of the page
// withdraws it: the candidates are every public picture named by a published revision of the page that is
// not its current one, used by the current revision of no page.
describe('a withdrawal that fails after the mark', () => {
  const key: PageKey = 'resources';
  let image: string;
  let failed: Awaited<ReturnType<typeof publishPage>>;
  let deletes = 0;

  beforeAll(async () => {
    image = await readyImage();
    const first = await draftOf(key, [hero(1, image)]);
    await publish(key, first.version);
    expect(await visibilityOf(image)).toBe('public');

    const failing: MediaStores = {
      private: stores.private,
      public: {
        get: (storeKey) => stores.public.get(storeKey),
        put: (storeKey, body, contentType) => stores.public.put(storeKey, body, contentType),
        delete: (storeKey) => {
          deletes += 1;
          if (deletes === 1) return Promise.reject(new Error('the medium refused a removal'));
          return stores.public.delete(storeKey);
        },
      },
    };
    const second = await draftOf(key, [richText(4)]);
    failed = await publish(key, second.version, { stores: failing });
  }, LONG_TIMEOUT);

  test('answers with the page published', async () => {
    expect(failed.revision.status).toBe('published');
    const rows = await revisionRows(key);
    expect(rows.at(-1)).toMatchObject({ number: failed.revision.number, status: 'published' });
  });

  test('names the picture it could not withdraw, and withdrew none', async () => {
    expect(deletes).toBeGreaterThan(0);
    expect(failed.withdrawn).toEqual([]);
    expect(failed.notWithdrawn).toEqual([image]);
    expect(await visibilityOf(image)).toBe('public');
  });

  test(
    'a later publication of the page withdraws it',
    async () => {
      const next = await draftOf(key, [richText(5)]);
      const result = await publish(key, next.version);
      expect(result.withdrawn).toEqual([image]);
      expect(result.notWithdrawn).toEqual([]);
      expect(await visibilityOf(image)).toBe('private');
    },
    LONG_TIMEOUT,
  );
});

// The review's ruling 3: a picture made public by a publication whose mark then fails is withdrawn again,
// unless a current revision uses it, and the error is thrown on.
describe('a mark that fails after a picture was made public', () => {
  const key: PageKey = 'mission';
  const failure = new Error('the audit entry was refused');
  let image: string;
  const put: string[] = [];
  let error: unknown;

  beforeAll(async () => {
    image = await readyImage();
    const draft = await draftOf(key, [hero(1, image)]);
    const watched: MediaStores = {
      private: stores.private,
      public: {
        get: (storeKey) => stores.public.get(storeKey),
        delete: (storeKey) => stores.public.delete(storeKey),
        put: (storeKey, body, contentType) => {
          put.push(storeKey);
          return stores.public.put(storeKey, body, contentType);
        },
      },
    };
    error = await rejectionOf(
      publish(key, draft.version, { stores: watched, record: () => Promise.reject(failure) }),
    );
  }, LONG_TIMEOUT);

  test('throws the error of the mark on', () => {
    expect(error).toBe(failure);
  });

  test('leaves the draft a draft', async () => {
    expect((await revisionRows(key)).map((row) => row.status)).toEqual(['draft']);
  });

  test('leaves the picture private', async () => {
    expect(await visibilityOf(image)).toBe('private');
  });

  test('leaves none of its copies in the public store', async () => {
    expect(put.length).toBeGreaterThan(0);
    for (const storeKey of put) {
      expect(await stores.public.get(storeKey)).toBeNull();
    }
  });
});

// The review's ruling 18: when the undo of a failed publication cannot withdraw a picture the call made
// public, the error names it. No later publication withdraws it, since no published revision names it.
describe('an undo that cannot withdraw a picture made public for a mark that failed', () => {
  const key: PageKey = 'contact';
  const failure = new Error('the audit entry was refused');
  let image: string;
  let error: unknown;

  beforeAll(async () => {
    image = await readyImage();
    const draft = await draftOf(key, [hero(1, image)]);
    const refusing: MediaStores = {
      private: stores.private,
      public: {
        get: (storeKey) => stores.public.get(storeKey),
        put: (storeKey, body, contentType) => stores.public.put(storeKey, body, contentType),
        delete: () => Promise.reject(new Error('the medium refused a removal')),
      },
    };
    error = await rejectionOf(
      publish(key, draft.version, { stores: refusing, record: () => Promise.reject(failure) }),
    );
  }, LONG_TIMEOUT);

  test('throws NotWithdrawnError, with the error of the mark as its cause and the picture named', () => {
    expect(error).toBeInstanceOf(NotWithdrawnError);
    expect(error).toMatchObject({ name: 'NotWithdrawnError', notWithdrawn: [image] });
    expect((error as NotWithdrawnError).cause).toBe(failure);
  });

  test('leaves the picture public', async () => {
    expect(await visibilityOf(image)).toBe('public');
  });

  test('leaves the draft a draft', async () => {
    expect((await revisionRows(key)).at(-1)?.status).toBe('draft');
  });
});

// docs/slices/P1-15.md, ruling 20: the marking transaction acts for the person who publishes, so the audit
// entry `record` writes through `recordChange` names that person, whoever calls `publishPage`.
describe('the audit entry record writes in the marking transaction', () => {
  interface AuditRow {
    action: string;
    entity: string;
    entity_id: string | null;
    actor_person: string | null;
    actor_system: string | null;
  }

  async function auditAfter(id: number): Promise<AuditRow[]> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<AuditRow>(
        `select action, entity, entity_id, actor_person, actor_system from audit_event
          where id > $1 order by id`,
        [id],
      );
      return result.rows;
    });
  }

  async function lastAudit(): Promise<number> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string | null }>(
        'select max(id)::text as id from audit_event',
      );
      return Number(result.rows[0]?.id ?? 0);
    });
  }

  function recordPublication(client: MediaClient, revision: Revision): Promise<void> {
    return recordChange(client, {
      action: 'page.publish',
      entity: 'page_revision',
      entityId: revision.id,
      fields: ['status', 'published_at', 'published_by'],
    });
  }

  test(
    'names the person who publishes, and no system',
    async () => {
      const key: PageKey = 'rules';
      const before = await lastAudit();
      const draft = await draftOf(key, [richText(1, 'Example rules')]);
      const result = await publish(key, draft.version, { record: recordPublication });
      expect(await auditAfter(before)).toEqual([
        {
          action: 'page.publish',
          entity: 'page_revision',
          entity_id: result.revision.id,
          actor_person: person,
          actor_system: null,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'names the person on a connection where a system context was set for the whole session',
    async () => {
      const key: PageKey = 'get-involved';
      const before = await lastAudit();
      const draft = await draftOf(key, [richText(2, 'Example steps')]);
      const result = await withClient(database.urls.app, async (client) => {
        // A value set for the session outlives every transaction; the mark writes every setting of a
        // context, so none of it is read with the person.
        await client.query(`select set_config('platform.system', 'digest', false)`);
        await client.query(`select set_config('platform.permissions', 'content.manage', false)`);
        return publishPage({
          client,
          stores,
          key,
          expected: draft.version,
          personId: person,
          record: recordPublication,
        });
      });
      expect(await auditAfter(before)).toEqual([
        {
          action: 'page.publish',
          entity: 'page_revision',
          entity_id: result.revision.id,
          actor_person: person,
          actor_system: null,
        },
      ]);
    },
    LONG_TIMEOUT,
  );
});

// docs/hardening.md, review H5, P2-10.3 (docs/slices/P2-10.md, choice 2): publishing now ends the schedule.
// The mark left the row, which only a discard removed, so the job dropped it at its moment and recorded the
// drop of a schedule the staff member had ended by publishing.
describe('publishing a scheduled draft at once', () => {
  const key: PageKey = 'calendar';

  async function scheduleRows(): Promise<{ revision_id: string }[]> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ revision_id: string }>(
        `select s.revision_id from page_schedule s join page p on p.id = s.page_id where p.key = $1`,
        [key],
      );
      return result.rows;
    });
  }

  async function scheduled(draft: Revision): Promise<void> {
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into page_schedule (page_id, revision_id, version, publish_at, scheduled_by)
         select p.id, $2, $3, now() + interval '1 day', $4 from page p where p.key = $1`,
        [key, draft.id, draft.version, person],
      );
    });
  }

  test(
    'keeps the schedule when the mark is refused, and removes it in the mark that publishes',
    async () => {
      const draft = await draftOf(key, [richText(1, 'Example dates')]);
      await scheduled(draft);

      // A refused mark rolls back: the schedule stays with the draft.
      const failure = new Error('the audit entry was refused');
      expect(
        await rejectionOf(publish(key, draft.version, { record: () => Promise.reject(failure) })),
      ).toBe(failure);
      expect(await scheduleRows()).toEqual([{ revision_id: draft.id }]);

      // The mark that publishes removes it; until the commit every other connection still reads it.
      const outside: number[] = [];
      const result = await publish(key, draft.version, {
        record: async () => {
          outside.push((await scheduleRows()).length);
        },
      });
      expect(result.revision.status).toBe('published');
      expect(outside).toEqual([1]);
      expect(await scheduleRows()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
