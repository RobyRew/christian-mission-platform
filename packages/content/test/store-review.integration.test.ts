import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { deleteAsset } from '../../media/src/assets.ts';
import type { Block, PageKey } from '../src/blocks.ts';
import { ContentError } from '../src/errors.ts';
import {
  currentRevision,
  discardDraft,
  getDraft,
  getRevision,
  openDraft,
  restoreRevision,
  saveDraft,
} from '../src/store.ts';
import { blockKey, hero, makeWorld, richText, settlesWithin, type World } from './support/world.ts';

// The lead's tests of the store, added after the review (docs/slices/P1-04.md, "As built, and after the
// review", ruling 5): each rule below could be taken out of `store.ts` without a test failing. Rows the
// library would not write go in past it, through the administrator's connection.

const LONG_TIMEOUT = 120_000;
/** Long enough for a step that does not wait to end, on a loaded machine too. */
const WAIT = 600;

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

/** Writes a revision of a page as it is stored, past the library; the page row is made when it is missing. */
async function insertRevision(
  key: PageKey,
  number: number,
  status: 'draft' | 'published',
  blocks: unknown[],
): Promise<string> {
  return withClient(world.database.urls.admin, async (client) => {
    await client.query(`insert into page (key) values ($1) on conflict (key) do nothing`, [key]);
    const page = await client.query<{ id: string }>(`select id from page where key = $1`, [key]);
    const published = status === 'published';
    const revision = await client.query<{ id: string }>(
      `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
       values ($1, $2, $3, $4::jsonb, $5, case when $6::boolean then now() end, case when $6::boolean then $5::uuid end)
       returning id`,
      [page.rows[0]?.id, number, status, JSON.stringify(blocks), world.person, published],
    );
    return revision.rows[0]?.id ?? '';
  });
}

const CAROUSEL = (n: number): unknown => ({ key: blockKey(n), type: 'carousel' });

describe('a draft opened over a published revision with a picture', () => {
  test(
    'has a row of page_revision_media for that asset',
    async () => {
      const key: PageKey = 'home';
      const image = await world.readyImage();
      await insertRevision(key, 1, 'published', [hero(1, image)]);

      const draft = await world.inApp((client) =>
        openDraft(client, { key, personId: world.person }),
      );

      expect(draft.number).toBe(2);
      const rows = await withClient(world.database.urls.admin, (client) =>
        client.query<{ asset_id: string }>(
          `select asset_id from page_revision_media where revision_id = $1`,
          [draft.id],
        ),
      );
      expect(rows.rows).toEqual([{ asset_id: image }]);
    },
    LONG_TIMEOUT,
  );
});

describe('two openings of a draft at once', () => {
  test(
    'the second waits for the lock of the page key, and gets the draft of the first',
    async () => {
      const key: PageKey = 'about';
      await insertRevision(key, 1, 'published', [richText(1)]);

      const settled = await withClient(world.database.urls.app, async (first) => {
        await first.query('begin');
        const opened = await openDraft(first, { key, personId: world.person });
        const second = world.inApp((client) => openDraft(client, { key, personId: world.person }));
        const waited = !(await settlesWithin(second, WAIT));
        await first.query('commit');
        return { opened, waited, next: await second };
      });

      expect(settled.waited).toBe(true);
      expect(settled.next.id).toBe(settled.opened.id);
      expect(await world.revisionsOf(key)).toEqual([
        { number: 1, status: 'published' },
        { number: 2, status: 'draft' },
      ]);
    },
    LONG_TIMEOUT,
  );
});

describe('a number that is no revision number', () => {
  const key: PageKey = 'mission';
  const numbers: number[] = [
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    2 ** 31,
    '1' as unknown as number,
  ];

  beforeAll(async () => {
    await insertRevision(key, 1, 'published', [richText(1)]);
  }, LONG_TIMEOUT);

  test.each(numbers.map((value) => [String(value), value] as const))(
    'is not_found for restoreRevision and null for getRevision: %s',
    async (_label, value) => {
      const restored = await rejectionOf(
        world.inApp((client) =>
          restoreRevision(client, { key, number: value, expected: 1, personId: world.person }),
        ),
      );
      expect(restored).toBeInstanceOf(ContentError);
      expect(restored).toMatchObject({ code: 'not_found' });

      const read = await world.inApp((client) => getRevision(client, key, value));
      expect(read).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('a draft row stored with a block the library does not take', () => {
  const key: PageKey = 'resources';

  test(
    'is read with the block that passes, and the other named in leftOut',
    async () => {
      await insertRevision(key, 1, 'draft', [richText(1), CAROUSEL(2)]);
      const expectedLeftOut = [{ key: blockKey(2), type: '' }];

      const read = await world.inApp((client) => getDraft(client, key));
      expect(read?.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(read?.leftOut).toEqual(expectedLeftOut);

      const opened = await world.inApp((client) =>
        openDraft(client, { key, personId: world.person }),
      );
      expect(opened.id).toBe(read?.id);
      expect(opened.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(opened.leftOut).toEqual(expectedLeftOut);
      expect(opened.notCarried).toEqual([]);

      await world.inApp((client) => discardDraft(client, { key, expected: read?.version ?? 0 }));
      expect(await world.revisionsOf(key)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is saved with blocks that pass, and then names nothing left out',
    async () => {
      await insertRevision(key, 1, 'draft', [richText(1), CAROUSEL(2)]);
      const read = await world.inApp((client) => getDraft(client, key));
      const valid: Block[] = [richText(1), richText(3, 'More')];

      const saved = await world.inApp((client) =>
        saveDraft(client, {
          key,
          blocks: valid,
          expected: read?.version ?? 0,
          personId: world.person,
        }),
      );
      expect(saved.leftOut).toEqual([]);
      expect(saved.blocks.map((block) => block.key)).toEqual([blockKey(1), blockKey(3)]);

      const after = await world.inApp((client) => getDraft(client, key));
      expect(after?.leftOut).toEqual([]);
      expect(after?.blocks.map((block) => block.key)).toEqual([blockKey(1), blockKey(3)]);
    },
    LONG_TIMEOUT,
  );
});

describe('a published row stored with a block the library does not take', () => {
  test(
    'is read by currentRevision and getRevision with the block that passes, and the other in leftOut',
    async () => {
      const key: PageKey = 'get-involved';
      await insertRevision(key, 1, 'published', [richText(1), CAROUSEL(2)]);
      const expectedLeftOut = [{ key: blockKey(2), type: '' }];

      const current = await world.inApp((client) => currentRevision(client, key));
      expect(current?.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(current?.leftOut).toEqual(expectedLeftOut);

      const numbered = await world.inApp((client) => getRevision(client, key, 1));
      expect(numbered?.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(numbered?.leftOut).toEqual(expectedLeftOut);
    },
    LONG_TIMEOUT,
  );
});

describe('a stored block whose key and type are not in form', () => {
  test(
    'is named with an empty key and type, and none of its text',
    async () => {
      const key: PageKey = 'contact';
      await insertRevision(key, 1, 'draft', [
        richText(1),
        { key: 'NOT A KEY', type: 'Some Words', body: { en: 'private words of the block' } },
      ]);

      const read = await world.inApp((client) => getDraft(client, key));

      expect(read?.blocks.map((block) => block.key)).toEqual([blockKey(1)]);
      expect(read?.leftOut).toEqual([{ key: '', type: '' }]);
      expect(JSON.stringify(read?.leftOut)).not.toContain('private');
      expect(JSON.stringify(read?.leftOut)).not.toContain('NOT A KEY');
    },
    LONG_TIMEOUT,
  );
});

describe('the publication of a draft row that holds a block the library does not take', () => {
  const key: PageKey = 'privacy';
  let error: unknown;

  beforeAll(async () => {
    await insertRevision(key, 1, 'draft', [richText(1), CAROUSEL(2)]);
    error = await rejectionOf(world.publish(key, 1));
  }, LONG_TIMEOUT);

  test('is refused with invalid, the block named with the field of its type', () => {
    expect(error).toBeInstanceOf(ContentError);
    expect(error).toMatchObject({
      code: 'invalid',
      errors: [{ block: blockKey(2), field: '', code: 'type' }],
    });
  });

  test('leaves the row a draft', async () => {
    expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'draft' }]);
  });

  test(
    'passes once the draft is saved with blocks that pass',
    async () => {
      const saved = await world.inApp((client) =>
        saveDraft(client, {
          key,
          blocks: [richText(1)],
          expected: 1,
          personId: world.person,
        }),
      );
      const result = await world.publish(key, saved.version);
      expect(result.revision.status).toBe('published');
      expect(await world.revisionsOf(key)).toEqual([{ number: 1, status: 'published' }]);
    },
    LONG_TIMEOUT,
  );
});

// The review's ruling 19 (docs/slices/P1-04.md, "As built, and after the review"): a save rewrites only the
// rows of page_revision_media that change, so a picture the draft keeps keeps its row.
describe('a save that keeps a picture of the draft', () => {
  const key: PageKey = 'rules';
  let image: string;

  /** The tuple of the draft's row for `asset`: its place and the transaction that wrote it. */
  async function tupleOf(asset: string): Promise<unknown[]> {
    return withClient(world.database.urls.admin, async (client) => {
      const result = await client.query<{ ctid: string; xmin: string }>(
        `select m.ctid::text as ctid, m.xmin::text as xmin
           from page_revision_media m
           join page_revision r on r.id = m.revision_id
           join page p on p.id = r.page_id
          where p.key = $1 and r.status = 'draft' and m.asset_id = $2`,
        [key, asset],
      );
      return result.rows;
    });
  }

  beforeAll(async () => {
    image = await world.readyImage();
    await world.draftOf(key, [hero(1, image)]);
  }, LONG_TIMEOUT);

  test(
    'leaves the row of that picture the same tuple',
    async () => {
      const before = await tupleOf(image);
      const draft = await world.inApp((client) => getDraft(client, key));
      await world.inApp((client) =>
        saveDraft(client, {
          key,
          blocks: [hero(1, image), richText(2)],
          expected: draft?.version ?? 0,
          personId: world.person,
        }),
      );
      const after = await tupleOf(image);
      expect(before).toHaveLength(1);
      expect(after).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'while it is under way, a deletion of that picture is refused with in_use, then the save commits',
    async () => {
      const draft = await world.inApp((client) => getDraft(client, key));
      const found = await withClient(world.database.urls.app, async (saver) => {
        await saver.query('begin');
        const saved = await saveDraft(saver, {
          key,
          blocks: [hero(1, image), richText(3, 'Again')],
          expected: draft?.version ?? 0,
          personId: world.person,
        });
        const deletion = withClient(world.database.urls.app, (client) =>
          deleteAsset({ client, stores: world.stores, id: image }).catch(
            (caught: unknown) => caught,
          ),
        );
        const settled = await settlesWithin(deletion, 10_000);
        await saver.query('commit');
        return { saved, settled, error: await deletion };
      });

      expect(found.settled).toBe(true);
      expect(found.error).toMatchObject({ name: 'AssetError', code: 'in_use' });
      const after = await world.inApp((client) => getDraft(client, key));
      expect(after?.version).toBe(found.saved.version);
      expect(after?.blocks.map((block) => block.key)).toEqual([blockKey(1), blockKey(3)]);
      expect(await tupleOf(image)).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});
