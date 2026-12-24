import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LogFields, Logger } from '@platform/core/log';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Queryable, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { variantKey } from '../../media/src/assets.ts';
import { drawPicture } from '../../media/src/process.ts';
import { StoreError } from '../../media/src/errors.ts';
import { type BlobStore, directoryStore } from '../../media/src/store.ts';
import { publicName } from '../../media/src/variants.ts';
import { sharp } from '../../media/test/support/library.ts';
import { linkPicture, type PublicPicture, readPublicPictures } from '../src/pictures/public.ts';
import {
  RETRY_MS,
  type SweepMemory,
  sweepMemory,
  type SweepOptions,
  sweepPictures,
  type SweepResult,
} from '../src/pictures/sweep.ts';
import { organisationManager } from './support/contexts.ts';

// docs/slices/P1-21.md, "The job": the round on a database and two stores of its own, from the seed, whose first
// season is on the home page. Two tests draw the pictures; the others take a digest of the drawing for its file, since
// what they ask is where the rows and the files stand.

const LONG_TIMEOUT = 180_000;
const SEASON = SEED_SEASONS.find((season) => season.featured)?.id ?? '';
const NONE: SweepResult = { drawn: 0, failed: 0, left: 0, removed: 0 };

let database: MigratedDatabase;
let root: string;
let stores: { private: BlobStore; public: BlobStore };
let memory: SweepMemory;
let logged: { message: string; fields: LogFields | undefined }[];
/** The clock of a round, moved by the tests alone. */
let clock: number;

const log: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: (message, fields) => logged.push({ message, fields }),
  child: () => log,
};

function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

/** The digest of a drawing and of its photograph, in the place of the JPEG: the same drawing, the same bytes. */
const digest: typeof drawPicture = ({ svg, photo }) =>
  Promise.resolve(
    createHash('sha256')
      .update(svg)
      .update(photo?.bytes ?? '')
      .digest(),
  );

/** One round as the worker runs it, on a connection of its role; with `DRAWN` it draws the JPEGs. */
const DRAWN: Partial<SweepOptions> = { draw: drawPicture };

async function round(
  over: Partial<SweepOptions> = {},
  wrap: (client: Client) => Queryable = (client) => client,
): Promise<SweepResult> {
  return withClient(database.urls.worker, (client) =>
    sweepPictures({
      client: wrap(client),
      stores,
      organisation: 'Example Mission',
      origin: 'https://www.example.org',
      log,
      memory,
      now: () => clock,
      draw: digest,
      ...over,
    }),
  );
}

interface Row {
  id: string;
  season_id: string | null;
  style: string;
  photo_asset_id: string | null;
  language: string;
  format: string;
  name: string;
  recipe: string;
  retired: boolean;
}

function rows(): Promise<Row[]> {
  return admin(async (client) => {
    const found = await client.query<Row>(
      `select id::text, season_id::text, style, photo_asset_id::text, language, format, name, recipe,
              retired_at is not null as retired
         from season_picture order by drawn_at, id`,
    );
    return found.rows;
  });
}

/** The names of the files of the public store. */
async function files(): Promise<string[]> {
  const found = await readdir(join(root, 'public')).catch(() => []);
  return found.filter((name) => name.endsWith('.jpg')).sort();
}

const namesOf = (of: readonly { name: string }[]): string[] =>
  [...new Set(of.map((each) => each.name))].sort();

function shown(): Promise<PublicPicture[]> {
  return withClient(database.urls.web, (client) => readPublicPictures(client));
}

/** A photograph of the gallery, public and ready, with its private copy when `stored`, chosen at `position`. */
async function choose(position: number, stored = true): Promise<string> {
  const id = await admin(async (client) => {
    const { rows: made } = await client.query<{ id: string }>(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at,
                                visibility, published_at)
       values ('image', 'image/png', $1, 10, 640, 480, 'ready', $2::jsonb, now(), 'public', now())
       returning id::text`,
      [
        randomBytes(32).toString('hex'),
        JSON.stringify([
          {
            format: 'webp',
            width: 640,
            height: 480,
            bytes: 1000,
            public_name: `${'0'.repeat(32)}.webp`,
          },
        ]),
      ],
    );
    const asset = made[0]?.id ?? '';
    await client.query(
      `insert into gallery_item (asset_id, alt, published_at) values ($1, '{"en": "A field"}', now())`,
      [asset],
    );
    await client.query(
      'insert into season_photo (season_id, asset_id, position) values ($1, $2, $3)',
      [SEASON, asset, position],
    );
    return asset;
  });
  if (stored) await store(id);
  return id;
}

/** Puts the private copy of a photograph: a sun over a field, drawn here. */
async function store(asset: string): Promise<void> {
  const drawn = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#8fb7d9"/>
       <rect y="300" width="640" height="180" fill="#4e7a3a"/><circle cx="470" cy="210" r="60" fill="#f2c14e"/></svg>`,
    ),
  )
    .webp({ quality: 75 })
    .toBuffer();
  await stores.private.put(variantKey(asset, 640, 'webp'), drawn, 'image/webp');
}

/** Changes the season as a Director does: a season is changed inside a context. */
async function setSeason(columns: string): Promise<void> {
  const [director] = SEED_PEOPLE;
  if (director === undefined) throw new Error('The seed has no person');
  await admin((client) =>
    withContext(client, organisationManager(director.id), (inner) =>
      inner.query(`update season set ${columns}, version = version + 1 where id = $1`, [SEASON]),
    ),
  );
}

/** A public store that calls `before` and `after` around each put. */
function watched(on: { before?: () => void; after?: () => void }): typeof stores {
  const { public: real } = stores;
  return {
    private: stores.private,
    public: {
      get: (key) => real.get(key),
      delete: (key) => real.delete(key),
      put: async (key, body, type) => {
        on.before?.();
        await real.put(key, body, type);
        on.after?.();
      },
    },
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'development' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pictures-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  memory = sweepMemory();
  logged = [];
  clock = 1_000_000;
  await admin(async (client) => {
    await client.query('delete from season_picture');
    await client.query('delete from season_photo');
  });
  await setSeason(
    `featured = true, place = null, name = '{"en": "Example 2027", "ro": "Exemplu 2027", "es": "Ejemplo 2027"}'`,
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('a round', () => {
  test(
    'draws the set, then nothing; each file has the name of its bytes and one live row',
    async () => {
      expect(await round(DRAWN)).toEqual({ ...NONE, drawn: 31 });
      const drawn = await rows();
      expect(drawn).toHaveLength(31);
      expect(drawn.every((row) => !row.retired)).toBe(true);
      expect(await files()).toEqual(namesOf(drawn));
      for (const name of await files()) {
        expect(publicName(await readFile(join(root, 'public', name)), 'jpg')).toBe(name);
      }

      const pictures = await shown();
      expect(pictures).toHaveLength(31);
      expect(linkPicture(pictures, { season: SEASON, language: 'ro' })).toMatchObject({
        season: SEASON,
        style: 'waves',
        language: 'ro',
        format: 'link',
      });
      expect(linkPicture(pictures, { season: null, language: 'ro' })?.season).toBeNull();

      expect(await round()).toEqual(NONE);
      expect(await rows()).toEqual(drawn);
      expect(logged).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'starts no picture after ten seconds: the card and the links come first, the next round goes on',
    async () => {
      // Each file takes four seconds: a third picture begins at eight, a fourth would at twelve.
      const slow = watched({ after: () => (clock += 4_000) });
      expect(await round({ stores: slow })).toEqual({ ...NONE, drawn: 3, left: 28 });
      expect(
        (await rows()).map((row) => [row.season_id === null ? 'card' : row.language, row.format]),
      ).toEqual([
        ['card', 'link'],
        ['en', 'link'],
        ['ro', 'link'],
      ]);
      expect(await round()).toEqual({ ...NONE, drawn: 28 });
    },
    LONG_TIMEOUT,
  );

  test(
    'draws a changed name anew and removes the old files; a language not named keeps its own',
    async () => {
      await round();
      const before = await rows();
      await setSeason(`name = name || '{"ro": "Tabăra de probă 2031"}'`);

      // Ten pictures of the Romanian language.
      expect(await round()).toEqual({ ...NONE, drawn: 10, removed: 10 });
      const after = await rows();
      expect(after).toHaveLength(31);
      expect(await files()).toEqual(namesOf(after));
      const kept = before.filter((row) => row.language !== 'ro');
      expect(after).toEqual(expect.arrayContaining(kept));
      const gone = before.filter((row) => row.language === 'ro');
      for (const { name } of gone) expect(await files()).not.toContain(name);
    },
    LONG_TIMEOUT,
  );

  test(
    'does not draw again for a change that is in no picture',
    async () => {
      await round();
      await setSeason(`training_address = 'Example Street 1'`);
      expect(await round()).toEqual(NONE);
    },
    LONG_TIMEOUT,
  );

  test(
    'draws over a chosen photograph, and the files go in the round after it was withdrawn',
    async () => {
      const asset = await choose(1);
      expect(await round(DRAWN)).toEqual({ ...NONE, drawn: 40 });
      expect(linkPicture(await shown(), { season: SEASON, language: 'es' })).toMatchObject({
        style: 'photo-1',
        photo: asset,
      });
      const over = (await rows()).filter((row) => row.photo_asset_id === asset);
      expect(over).toHaveLength(12);

      await admin((client) =>
        client.query('update gallery_item set published_at = null where asset_id = $1', [asset]),
      );
      // At once, before any round: no page is given one of them.
      expect((await shown()).filter((picture) => picture.photo !== null)).toEqual([]);
      expect(linkPicture(await shown(), { season: SEASON, language: 'es' })?.season).toBeNull();

      // Even in a round that has no time to draw: the first picture takes it all.
      const slow = watched({ after: () => (clock += 20_000) });
      expect(await round({ stores: slow })).toEqual({ ...NONE, drawn: 1, left: 2, removed: 12 });
      for (const { name } of over) expect(await files()).not.toContain(name);
      expect(await round()).toEqual({ ...NONE, drawn: 2 });
      expect(linkPicture(await shown(), { season: SEASON, language: 'es' })?.style).toBe('waves');
    },
    LONG_TIMEOUT,
  );

  test(
    'keeps the link in waves until the one over a photograph is drawn, then removes it',
    async () => {
      await round();
      await choose(1);
      const slow = watched({ after: () => (clock += 4_000) });
      await round({ stores: slow });
      const links = (await rows()).filter((row) => row.season_id !== null && row.format === 'link');
      expect(links.map((row) => row.style).sort()).toEqual([
        'photo',
        'photo',
        'photo',
        'waves',
        'waves',
        'waves',
      ]);
      // Two of a language stand together, and the newest is the one a page is given.
      expect(linkPicture(await shown(), { season: SEASON, language: 'en' })?.style).toBe('photo-1');
      expect((await round()).removed).toBe(3);
      expect(await files()).toEqual(namesOf(await rows()));
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves the card alone when no season is on the home page',
    async () => {
      await round();
      await setSeason('featured = false');
      expect(await round()).toEqual({ ...NONE, removed: 30 });
      expect((await rows()).map((row) => row.season_id)).toEqual([null]);
      expect(await files()).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'whose season leaves the home page half way shows none of it, and the next round removes it',
    async () => {
      let puts = 0;
      let leaving: Promise<void> | undefined;
      const { public: real } = stores;
      const interrupted = {
        private: stores.private,
        public: {
          ...real,
          put: async (key: string, body: Parameters<BlobStore['put']>[1], type: string) => {
            await real.put(key, body, type);
            puts += 1;
            if (puts === 5) leaving = setSeason('featured = false');
            await leaving;
          },
        },
      };
      expect(await round({ stores: interrupted })).toEqual({ ...NONE, drawn: 31 });
      expect((await shown()).map((picture) => picture.season)).toEqual([null]);
      expect(await round()).toEqual({ ...NONE, removed: 30 });
      expect(await files()).toEqual(namesOf(await rows()));
    },
    LONG_TIMEOUT,
  );

  test(
    'of two workers at one moment is one: the other ends, and no picture is there twice',
    async () => {
      const both = await Promise.all([
        round({ memory: sweepMemory() }),
        round({ memory: sweepMemory() }),
      ]);
      // The second may begin after the end of the first, and then finds nothing to draw.
      expect(both.map((result) => result.drawn).sort()).toEqual([0, 31]);
      const drawn = await rows();
      expect(drawn).toHaveLength(31);
      expect(drawn.every((row) => !row.retired)).toBe(true);
      expect(await files()).toEqual(namesOf(drawn));
    },
    LONG_TIMEOUT,
  );

  test(
    'ends with nothing done while another holds the lock, and gives it back at its own end',
    async () => {
      await withClient(database.urls.worker, async (other) => {
        const lock = `hashtextextended('season_pictures', 0)`;
        await other.query(`select pg_advisory_lock(${lock})`);
        expect(await round()).toEqual(NONE);
        expect(await rows()).toEqual([]);
        await other.query(`select pg_advisory_unlock(${lock})`);

        await withClient(database.urls.worker, async (client) => {
          await sweepPictures({
            client,
            stores,
            organisation: 'Example Mission',
            origin: 'https://www.example.org',
            log,
            memory,
            draw: digest,
          });
          // The first connection is still open: the lock was its session's to give back.
          const { rows: free } = await other.query<{ taken: boolean }>(
            `select pg_try_advisory_lock(${lock}) as taken`,
          );
          expect(free[0]?.taken).toBe(true);
        });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a picture that fails', () => {
  test(
    'is logged by ids and a code, passed over, and tried again after an hour',
    async () => {
      const asset = await choose(1, false);
      // Three links and nine others have no copy of the photograph to be drawn over; the card and 27 are drawn.
      expect(await round()).toEqual({ ...NONE, drawn: 28, failed: 12 });
      expect(logged).toHaveLength(12);
      expect(logged[0]).toEqual({
        message: 'season picture failed',
        fields: { season: SEASON, style: 'photo', language: 'en', format: 'link', code: 'missing' },
      });

      await store(asset);
      clock += RETRY_MS - 1;
      expect(await round()).toEqual(NONE);
      clock += 1;
      expect(await round()).toEqual({ ...NONE, drawn: 12 });
    },
    LONG_TIMEOUT,
  );

  test(
    'is tried again at once when its recipe is another',
    async () => {
      const asset = await choose(1, false);
      await round();
      await store(asset);
      await setSeason(`name = name || '{"es": "Misión de prueba 2031"}'`);
      // The Spanish ones: ten in waves, plain and night but the link, which is over the photograph; and its four.
      const result = await round();
      expect(result.failed).toBe(0);
      expect(result.drawn).toBe(9 + 4);
    },
    LONG_TIMEOUT,
  );

  test(
    'for the store too: its row goes with the round, and the picture before it stands',
    async () => {
      await round();
      const before = await rows();
      await setSeason(`name = name || '{"en": "Another example 2031"}'`);
      const broken = watched({
        before: () => {
          throw new Error('no space left');
        },
      });
      const result = await round({ stores: broken });
      expect(result.drawn).toBe(0);
      expect(result.failed).toBeGreaterThan(0);
      expect(result.removed).toBe(result.failed);
      expect(await rows()).toEqual(before);
      expect(await files()).toEqual(namesOf(before));
      expect(logged[0]?.fields?.['code']).toBe('unexpected');
    },
    LONG_TIMEOUT,
  );
});

describe('a stop', () => {
  /** A connection that is lost as soon as `lost()` is true: every later query fails. */
  const losing =
    (lost: () => boolean) =>
    (client: Client): Queryable => ({
      query: (text, values) =>
        lost()
          ? Promise.reject(new Error('the connection is gone'))
          : (client.query(text, values) as Promise<unknown>),
    });

  test.each([
    ['the row is added', { row: true, file: false, live: false }],
    ['the file is put', { row: true, file: true, live: false }],
    ['the row is made live', { row: true, file: true, live: true }],
  ] as const)(
    'once %s leaves no file without a row, and the next round clears it',
    async (_step, after) => {
      await round();
      const before = await rows();
      await setSeason(`name = name || '{"en": "Another example 2031"}'`);

      let lost = false;
      let put = false;
      const stopping = watched({
        before: () => {
          if (after.file) return;
          lost = true;
          throw new Error('stopped');
        },
        after: () => {
          put = true;
          if (!after.live) lost = true;
        },
      });
      // Made live: the connection is lost at the first query after the commit that follows the file.
      const wrap = (client: Client): Queryable => {
        const inner = losing(() => lost)(client);
        return {
          query: async (text, values) => {
            const result = await inner.query(text, values);
            if (put && after.live && text === 'commit') lost = true;
            return result;
          },
        };
      };
      await expect(round({ stores: stopping }, wrap)).rejects.toThrow('the connection is gone');

      const stopped = await rows();
      expect(stopped).toHaveLength(before.length + 1);
      const names = new Set(stopped.map((row) => row.name));
      for (const name of await files()) expect(names).toContain(name);
      expect((await files()).length).toBe(namesOf(before).length + (after.file ? 1 : 0));
      expect(stopped.filter((row) => row.retired)).toHaveLength(1);
      // Whatever the step, a page is given one picture for each place of the set.
      expect((await shown()).length).toBe(before.length);

      await round();
      const cleared = await rows();
      expect(cleared).toHaveLength(before.length);
      expect(cleared.every((row) => !row.retired)).toBe(true);
      expect(await files()).toEqual(namesOf(cleared));
    },
    LONG_TIMEOUT,
  );
});

describe('the files', () => {
  test(
    'stay when a raised version gives the same bytes',
    async () => {
      await round();
      const before = await rows();
      const kept = await files();
      expect(await round({ version: 1_000 })).toEqual({ ...NONE, drawn: 31, removed: 31 });
      const after = await rows();
      expect(namesOf(after)).toEqual(namesOf(before));
      expect(after.map((row) => row.recipe)).not.toEqual(before.map((row) => row.recipe));
      expect(await files()).toEqual(kept);
    },
    LONG_TIMEOUT,
  );

  test(
    'of a restored store that lacks one are drawn again by the first round of a process',
    async () => {
      await round();
      const [first] = await rows();
      await stores.public.delete(first?.name ?? '');
      // The same process has looked already.
      expect(await round()).toEqual(NONE);
      memory = sweepMemory();
      expect(await round()).toEqual({ ...NONE, drawn: 1 });
      expect(await files()).toEqual(namesOf(await rows()));
    },
    LONG_TIMEOUT,
  );

  test(
    'that the store cannot read are drawn again over themselves, and what else there is to do is done',
    async () => {
      await round();
      const before = await rows();
      const [, broken] = before;
      const name = broken?.name ?? '';
      // The bytes without their type, as a machine that lost its power between two renames may leave them.
      await rm(join(root, 'public', '.types', name));
      await expect(stores.public.get(name)).rejects.toBeInstanceOf(StoreError);
      await setSeason(`name = name || '{"es": "Misión de prueba 2031"}'`);
      memory = sweepMemory();

      const twins = before.filter((row) => row.name === name && row.language !== 'es').length;
      expect(await round()).toEqual({ ...NONE, drawn: 10 + twins, removed: 10 + twins });
      expect((await stores.public.get(name))?.contentType).toBe('image/jpeg');
      expect(await rows()).toHaveLength(31);
      expect(await files()).toEqual(namesOf(await rows()));
      expect(await round()).toEqual(NONE);
    },
    LONG_TIMEOUT,
  );

  test(
    'of a store that answers nothing leave the rows as they are',
    async () => {
      await round();
      const before = await rows();
      memory = sweepMemory();
      const failing = (): Promise<never> => Promise.reject(new StoreError('io', 'a key'));
      const dead = { get: failing, put: failing, delete: failing };
      // Each picture is drawn once more and cannot be put; the one before it stands.
      const all = before.length;
      const result = await round({ stores: { private: dead, public: dead } });
      expect(result).toEqual({ ...NONE, failed: all, removed: all });
      expect(await rows()).toEqual(before);
      // Not in every round: what failed waits its hour, though the files are looked at again.
      expect(await round({ stores: { private: dead, public: dead } })).toEqual(NONE);
      expect(await shown()).toHaveLength(all);

      expect(await round()).toEqual(NONE);
      expect(memory.filesSeen).toBe(true);
      expect(await files()).toEqual(namesOf(before));
    },
    LONG_TIMEOUT,
  );

  test(
    'that cannot be removed keep their rows, and hold back no other',
    async () => {
      await round();
      const before = await rows();
      await setSeason(`name = name || '{"ro": "Tabăra de probă 2031"}'`);
      const old = before.filter((row) => row.language === 'ro');
      const { public: real } = stores;
      let held = '';
      const holding = {
        private: stores.private,
        public: {
          ...real,
          delete: (key: string) => {
            // The first one asked for: every other comes after it.
            if (held === '') held = key;
            return key === held ? Promise.reject(new StoreError('io', key)) : real.delete(key);
          },
        },
      };
      // Said by the job, as every error of a round is.
      await expect(round({ stores: holding })).rejects.toBeInstanceOf(StoreError);
      expect(old.map((row) => row.name)).toContain(held);
      const after = await rows();
      expect(after.filter((row) => row.retired).map((row) => row.name)).toEqual([held]);
      expect(await files()).toEqual(namesOf(after));

      expect(await round()).toEqual({ ...NONE, removed: 1 });
      expect(await files()).toEqual(namesOf(await rows()));
    },
    LONG_TIMEOUT,
  );
});
