import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../src/client.ts';
import { type Context, type Queryable, SYSTEM_CONTEXTS, withContext } from '../src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P1-21.md, "The tables": who reads and writes the photographs chosen for a season and the pictures drawn
// of them (0084_season_pictures.sql), and what the two views stop giving, and when. On the seed, whose first season is
// on the home page; the assets and the gallery are written by the superuser, with no file.

const LONG_TIMEOUT = 120_000;
const REFUSED = '42501';
const SEASON = SEED_SEASONS.find((season) => season.featured)?.id ?? '';
const PAST = SEED_SEASONS.find((season) => !season.featured)?.id ?? '';
const PERSON = SEED_PEOPLE[0]?.id ?? '';
const DRAWING: Context = { system: 'season-pictures' };

let database: MigratedDatabase;

/** A context made for a permission, for the organisation or for some seasons. */
function actor(purpose: string, seasons?: readonly string[]): Context {
  return {
    actor: {
      person: PERSON,
      purpose,
      permissions: seasons === undefined ? [purpose] : [],
      regions: [],
      seasons: seasons ?? [],
      teams: [],
    },
  };
}
const DIRECTOR = actor('seasons.manage');

/** The same context, its permission held under a condition as a role of the role editor may hold one. */
function limited(context: Context): Context {
  return 'actor' in context ? { actor: { ...context.actor, conditions: ['minimised'] } } : context;
}

type Role = 'app' | 'worker' | 'web' | 'backup' | 'migrator';

function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

function as<T>(role: Role, context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls[role], (client) => withContext<T, Client>(client, context, work));
}

async function rowsOf<R>(client: Queryable, text: string, values: unknown[] = []): Promise<R[]> {
  return ((await client.query(text, values)) as { rows: R[] }).rows;
}

/** The code the database refuses a statement with, or null when it does not. */
async function refusal(work: Promise<unknown>): Promise<string | null> {
  try {
    await work;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown';
  }
}

/** The one copy of an asset, with the name of its public file where it has one. */
function copyOf(published: boolean): Record<string, unknown> {
  const copy = { format: 'webp', width: 640, height: 480, bytes: 1000 };
  return published ? { ...copy, public_name: `${randomBytes(16).toString('hex')}.webp` } : copy;
}

async function addAsset(
  over: { visibility?: string; state?: string; uploadedBy?: string } = {},
): Promise<string> {
  const { visibility = 'public', state = 'ready', uploadedBy = null } = over;
  const ready = state === 'ready';
  return admin(async (client) => {
    const [row] = await rowsOf<{ id: string }>(
      client,
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at,
                                visibility, published_at, uploaded_by)
       values ('image', 'image/png', $1, 10, case when $5 then 640 end, case when $5 then 480 end, $2, $3::jsonb,
               case when $5 then now() end, $4, case when $4 = 'public' then now() end, $6)
       returning id::text as id`,
      [
        randomBytes(32).toString('hex'),
        state,
        JSON.stringify(ready ? [copyOf(visibility === 'public')] : []),
        visibility,
        ready,
        uploadedBy,
      ],
    );
    return row?.id ?? '';
  });
}

/** A published upload of the gallery on an asset of its own; gives the asset. */
async function addToGallery(asset?: string): Promise<string> {
  const id = asset ?? (await addAsset());
  await admin((client) =>
    client.query(
      `insert into gallery_item (asset_id, alt, published_at) values ($1, '{"en": "A field"}', now())`,
      [id],
    ),
  );
  return id;
}

function choose(asset: string, position: number, context = DIRECTOR, season = SEASON) {
  return as('app', context, (client) =>
    client.query('insert into season_photo (season_id, asset_id, position) values ($1, $2, $3)', [
      season,
      asset,
      position,
    ]),
  );
}

/** Adds a live picture as the job does: under its context, on the worker's role. */
async function draw(photo: string | null, season: string | null = SEASON): Promise<string> {
  const name = `${randomBytes(16).toString('hex')}.jpg`;
  await as('worker', DRAWING, (client) =>
    client.query(
      `insert into season_picture (season_id, style, photo_asset_id, language, format, name, width, height,
                                   bytes, recipe)
       values ($1, $2, $3, 'en', 'link', $4, 1200, 630, 1000, $5)`,
      [season, photo === null ? 'waves' : 'photo', photo, name, randomBytes(32).toString('hex')],
    ),
  );
  return name;
}

async function shownIn(client: Queryable): Promise<string[]> {
  const rows = await rowsOf<{ name: string }>(client, 'select name from season_picture_public');
  return rows.map((row) => row.name).sort();
}

const shown = (): Promise<string[]> => withClient(database.urls.web, shownIn);

const usable = (): Promise<string[]> =>
  as('worker', DRAWING, async (client) =>
    (
      await rowsOf<{ asset_id: string }>(
        client,
        'select asset_id::text from season_photo_usable where season_id = $1 order by position',
        [SEASON],
      )
    ).map((row) => row.asset_id),
  );

/** Changes a season in the superuser's hands, inside a context as every change of a season is. */
async function changeSeason(client: Client, id: string, columns: string, values: unknown[] = []) {
  return client.query(
    `update season set ${columns}, version = version + 1, updated_at = now() where id = $1`,
    [id, ...values],
  );
}

/** Makes `asset` the hero of the season on the home page, or takes its hero away. */
const setHero = (asset: string | null): Promise<unknown> =>
  admin((client) =>
    withContext<unknown, Client>(client, DIRECTOR, (inner) =>
      changeSeason(inner, SEASON, 'hero_asset_id = $2', [asset]),
    ),
  );

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'development' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin(async (client) => {
    await client.query('delete from season_picture');
    await client.query('delete from season_photo');
    await withContext<unknown, Client>(client, DIRECTOR, (inner) =>
      changeSeason(inner, SEASON, 'featured = true, hero_asset_id = null, hero_alt = null'),
    );
  });
});

describe('season_photo', () => {
  test(
    'is read, added to and removed from by whoever manages the season, and by nobody else',
    async () => {
      const asset = await addToGallery();
      const select = 'select asset_id from season_photo';
      const remove = 'delete from season_photo where asset_id = $1';

      for (const [context, season] of [
        [DIRECTOR, SEASON],
        [actor('seasons.manage', [SEASON]), SEASON],
      ] as const) {
        expect(await refusal(choose(asset, 1, context, season))).toBeNull();
        expect(
          await as('app', context, (client) => rowsOf<{ asset_id: string }>(client, select)),
        ).toHaveLength(1);
        await as('app', context, (client) => client.query(remove, [asset]));
        expect(await admin((client) => rowsOf(client, select))).toEqual([]);
      }

      await choose(asset, 1);
      const outside: Context[] = [
        actor('seasons.manage', [PAST]),
        // Holding the season for something else opens nothing.
        actor('content.manage'),
        actor('applications.read', [SEASON]),
        // Held under a condition, which no policy of these rows names: the context opens nothing.
        limited(DIRECTOR),
        limited(actor('seasons.manage', [SEASON])),
      ];
      const second = await addToGallery();
      for (const context of outside) {
        expect(await refusal(choose(second, 2, context))).toBe(REFUSED);
        await as('app', context, async (client) => {
          expect(await rowsOf(client, select)).toEqual([]);
          const removed = await client.query(remove, [asset]);
          expect(removed.rowCount).toBe(0);
        });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'is out of reach of the site and of the worker, and no row of it is ever changed',
    async () => {
      const asset = await addToGallery();
      await choose(asset, 1);
      expect(
        await refusal(
          withClient(database.urls.web, (client) => client.query('select from season_photo')),
        ),
      ).toBe(REFUSED);
      expect(
        await refusal(as('worker', DRAWING, (client) => client.query('select from season_photo'))),
      ).toBe(REFUSED);
      expect(
        await refusal(
          as('app', DIRECTOR, (client) => client.query('update season_photo set position = 2')),
        ),
      ).toBe(REFUSED);
    },
    LONG_TIMEOUT,
  );

  test(
    'holds three at most, one at each position, and none that is not a candidate',
    async () => {
      const assets = [
        await addToGallery(),
        await addToGallery(),
        await addToGallery(),
        await addToGallery(),
      ];
      for (const [index, asset] of assets.slice(0, 3).entries()) await choose(asset, index + 1);
      const [first = '', , , fourth = ''] = assets;
      expect(await refusal(choose(fourth, 4))).toBe('23514');
      expect(await refusal(choose(fourth, 3))).toBe('23505');
      expect(await refusal(choose(first, 3))).toBe('23505');

      await admin((client) => client.query('delete from season_photo'));
      // On no page of the site: neither in the gallery nor a hero, private, not ready, unpublished.
      const refused = [
        await addAsset(),
        await addToGallery(await addAsset({ visibility: 'private' })),
        await addToGallery(await addAsset({ state: 'pending', visibility: 'private' })),
      ];
      const unpublished = await addToGallery();
      await admin((client) =>
        client.query('update gallery_item set published_at = null where asset_id = $1', [
          unpublished,
        ]),
      );
      for (const asset of [...refused, unpublished]) {
        expect(await refusal(choose(asset, 1))).toBe(REFUSED);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'loses the photograph of a gallery item that was deleted, with its asset',
    async () => {
      const asset = await addToGallery();
      await choose(asset, 1);
      const name = await draw(asset);
      // As the gallery deletes one: unpublished first, then the item, then the asset no row names any longer.
      await admin(async (client) => {
        await client.query('update gallery_item set published_at = null where asset_id = $1', [
          asset,
        ]);
        await client.query('delete from gallery_item where asset_id = $1', [asset]);
      });
      await withClient(database.urls.app, (client) =>
        client.query('delete from media_asset where id = $1', [asset]),
      );
      expect(await admin((client) => rowsOf(client, 'select from season_photo'))).toEqual([]);
      // The row of the picture outlives both: the job finds its file by it.
      expect(await admin((client) => rowsOf(client, 'select name from season_picture'))).toEqual([
        { name },
      ]);
      expect(await shown()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'loses the photograph the retention job frees, and the row of its picture stays for the drawing job',
    async () => {
      const asset = await addAsset();
      await setHero(asset);
      await choose(asset, 2);
      const name = await draw(asset);
      const free = (): Promise<{ files: string[] }[]> =>
        withClient(database.urls.migrator, (client) =>
          rowsOf(client, 'select lifecycle_free_assets(array[$1::uuid]) as files', [asset]),
        );
      // The control: the hero of a season keeps its file.
      expect(await free()).toEqual([{ files: [] }]);
      await setHero(null);
      expect((await free())[0]?.files).toContain(`${asset}/original`);
      expect(await admin((client) => rowsOf(client, 'select from season_photo'))).toEqual([]);
      expect(await admin((client) => rowsOf(client, 'select name from season_picture'))).toEqual([
        { name },
      ]);
      expect(await shown()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'names its photograph: a file a choice alone still names is not taken for a receipt',
    async () => {
      const asset = await addAsset({ uploadedBy: PERSON });
      await setHero(asset);
      await choose(asset, 1);
      await setHero(null);
      const named = (): Promise<{ named: boolean }[]> =>
        admin((client) => rowsOf(client, 'select media_asset_named($1) as named', [asset]));
      const file = (): Promise<string | null> =>
        refusal(
          as('app', actor('expenses.enter'), (client) =>
            client.query('insert into receipt_file (season_id, asset_id) values ($1, $2)', [
              SEASON,
              asset,
            ]),
          ),
        );
      expect(await named()).toEqual([{ named: true }]);
      expect(await file()).toBe('23514');
      // Asking removes nothing.
      expect(await admin((client) => rowsOf(client, 'select from season_photo'))).toHaveLength(1);
      // The control: without the choice no row names it, and it is taken.
      await admin((client) => client.query('delete from season_photo'));
      expect(await named()).toEqual([{ named: false }]);
      expect(await file()).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'has the one key to a file that does not refuse its deletion',
    async () => {
      // `media_asset_named` tries a deletion to learn whether a row names a file. Another key that cascades or
      // clears itself has to be asked there apart, as this one is.
      const keys = await admin((client) =>
        rowsOf(
          client,
          `select conrelid::regclass::text as "table" from pg_constraint
            where contype = 'f' and confrelid = 'media_asset'::regclass and confdeltype not in ('a', 'r')`,
        ),
      );
      expect(keys).toEqual([{ table: 'season_photo' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'is chosen once when two people take one position at the same moment',
    async () => {
      const assets = [await addToGallery(), await addToGallery()];
      const outcomes = await Promise.all(
        assets.map((asset) =>
          refusal(
            as('app', DIRECTOR, async (client) => {
              await client.query(
                'insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)',
                [SEASON, asset],
              );
              // Held open, so that the other insert meets a row that is not committed yet.
              await client.query('select pg_sleep(0.2)');
            }),
          ),
        ),
      );
      expect(outcomes.filter((outcome) => outcome === null)).toHaveLength(1);
      expect(outcomes.filter((outcome) => outcome === '23505')).toHaveLength(1);
      expect(await admin((client) => rowsOf(client, 'select from season_photo'))).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );
});

describe('the functions of the choice', () => {
  const CALLS = [
    ['season_photo_candidate', 'select season_photo_candidate($1, $2) as given'],
    [
      'season_photo_candidates',
      'select asset_id from season_photo_candidates($1, 9, 0) where $2::uuid is not null',
    ],
    ['season_photo_list', 'select asset_id from season_photo_list($1) where $2::uuid is not null'],
  ] as const;

  test.each(CALLS)(
    '%s answers the application within the reach of its context, and no other service',
    async (name, text) => {
      const [chosen, free] = [await addToGallery(), await addToGallery()];
      await choose(chosen, 1);
      const none = name === 'season_photo_candidate' ? [{ given: false }] : [];
      const ask = (context: Context): Promise<unknown[]> =>
        as('app', context, (client) => rowsOf(client, text, [SEASON, free]));

      for (const context of [DIRECTOR, actor('seasons.manage', [SEASON])]) {
        expect(await ask(context)).not.toEqual(none);
      }
      for (const context of [
        actor('seasons.manage', [PAST]),
        actor('content.manage'),
        actor('applications.read', [SEASON]),
        limited(DIRECTOR),
        limited(actor('seasons.manage', [SEASON])),
      ]) {
        expect(await ask(context)).toEqual(none);
      }
      // Outside every context, and for no season.
      expect(
        await withClient(database.urls.app, (client) => rowsOf(client, text, [SEASON, free])),
      ).toEqual(none);
      const coordinator = actor('seasons.manage', [SEASON]);
      expect(await as('app', coordinator, (client) => rowsOf(client, text, [null, free]))).toEqual(
        none,
      );

      for (const role of ['web', 'worker'] as const) {
        expect(
          await refusal(
            withClient(database.urls[role], (client) => client.query(text, [SEASON, free])),
          ),
          role,
        ).toBe(REFUSED);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'each fixes its search path, and season_photo_candidates takes any number for its page',
    async () => {
      const functions = await admin((client) =>
        rowsOf<{ config: string[] | null; definer: boolean }>(
          client,
          `select proconfig as config, prosecdef as definer from pg_proc
            where starts_with(proname, 'season_photo') or proname = 'media_asset_named'`,
        ),
      );
      expect(functions).toHaveLength(4);
      for (const one of functions) {
        expect(one).toEqual({ config: ['search_path=pg_catalog, public'], definer: true });
      }

      await addToGallery();
      const count = async (most: number | null, skip: number | null): Promise<number> =>
        (
          await as('app', DIRECTOR, (client) =>
            rowsOf(client, 'select from season_photo_candidates($1, $2, $3)', [SEASON, most, skip]),
          )
        ).length;
      expect(await count(1, 0)).toBe(1);
      expect(await count(1, -1)).toBe(1);
      expect(await count(-1, 0)).toBe(0);
      expect(await count(null, null)).toBe(0);
      expect(await count(1, 2_147_483_647)).toBe(0);
    },
    LONG_TIMEOUT,
  );
});

describe('season_picture', () => {
  test(
    'is the job’s alone, under its own context',
    async () => {
      await draw(null);
      for (const context of SYSTEM_CONTEXTS) {
        const found = await refusal(
          as('worker', { system: context }, async (client) => {
            const rows = await rowsOf(client, 'select name from season_picture');
            const updated = await client.query('update season_picture set retired_at = now()');
            const deleted = await client.query('delete from season_picture where false');
            expect([rows.length, updated.rowCount, deleted.rowCount], context).toEqual(
              context === 'season-pictures' ? [1, 1, 0] : [0, 0, 0],
            );
            throw Object.assign(new Error('undo'), { code: 'undo' });
          }),
        );
        // A context the worker may not take is refused before anything is read.
        expect(['undo', REFUSED], context).toContain(found);
        if (context === 'season-pictures') expect(found).toBe('undo');
      }
      expect(
        await refusal(
          as('worker', { system: 'season-advance' }, (client) =>
            client.query(
              `insert into season_picture (season_id, style, language, format, name, width, height, bytes, recipe)
               values ($1, 'night', 'en', 'post', repeat('a', 32) || '.jpg', 1, 1, 1, repeat('a', 64))`,
              [SEASON],
            ),
          ),
        ),
      ).toBe(REFUSED);
      const read = 'select from season_picture';
      expect(await refusal(as('app', DIRECTOR, (client) => client.query(read)))).toBe(REFUSED);
      expect(await refusal(withClient(database.urls.web, (client) => client.query(read)))).toBe(
        REFUSED,
      );
    },
    LONG_TIMEOUT,
  );

  test(
    'has one live row for each picture of the set, the card included, and any number retired',
    async () => {
      await draw(null);
      await draw(null, null);
      expect(await refusal(draw(null))).toBe('23505');
      expect(await refusal(draw(null, null))).toBe('23505');
      await as('worker', DRAWING, (client) =>
        client.query('update season_picture set retired_at = now()'),
      );
      expect(await refusal(draw(null))).toBeNull();
      expect(await refusal(draw(null, null))).toBeNull();
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a row that is no picture of the set',
    async () => {
      const row = {
        season_id: SEASON as string | null,
        style: 'waves',
        photo_asset_id: null as string | null,
        language: 'en',
        format: 'link',
        name: `${'a'.repeat(32)}.jpg`,
        bytes: 1000,
        recipe: 'a'.repeat(64),
      };
      const add = (over: Partial<typeof row>): Promise<string | null> => {
        const all = { ...row, ...over };
        return refusal(
          as('worker', DRAWING, (client) =>
            client.query(
              `insert into season_picture (season_id, style, photo_asset_id, language, format, name, bytes,
                                           recipe, width, height, retired_at)
               values ($1, $2, $3, $4, $5, $6, $7, $8, 1, 1, now())`,
              Object.values(all),
            ),
          ),
        );
      };
      expect(await add({})).toBeNull();
      for (const over of [
        { style: 'photo' },
        { photo_asset_id: SEASON },
        { style: 'sepia' },
        { language: 'fr' },
        { format: 'poster' },
        { name: `${'a'.repeat(32)}.webp` },
        { name: `../${'a'.repeat(32)}.jpg` },
        { bytes: 600_001 },
        { recipe: 'a'.repeat(63) },
        // The card is one picture.
        { season_id: null, format: 'post' },
        { season_id: null, language: 'ro' },
        { season_id: null, style: 'night' },
      ]) {
        expect(await add(over), JSON.stringify(over)).toBe('23514');
      }
    },
    LONG_TIMEOUT,
  );
});

describe('the views', () => {
  test(
    'season_photo_usable is the worker’s, season_picture_public the site’s and the application’s',
    async () => {
      const usableText = 'select from season_photo_usable';
      const publicText = 'select from season_picture_public';
      const web = (text: string): Promise<string | null> =>
        refusal(withClient(database.urls.web, (client) => client.query(text)));
      expect(await web(publicText)).toBeNull();
      expect(await web(usableText)).toBe(REFUSED);
      for (const [role, context] of [
        ['app', DIRECTOR],
        ['worker', DRAWING],
      ] as const) {
        const allowed = role === 'app' ? publicText : usableText;
        const denied = role === 'app' ? usableText : publicText;
        expect(await refusal(as(role, context, (client) => client.query(allowed)))).toBeNull();
        expect(await refusal(as(role, context, (client) => client.query(denied)))).toBe(REFUSED);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'give no hero that is ready and still private, though its season is on the home page',
    async () => {
      const hero = await addAsset({ visibility: 'private' });
      await admin(async (client) => {
        await withContext<unknown, Client>(client, DIRECTOR, (inner) =>
          changeSeason(inner, SEASON, 'hero_asset_id = $2', [hero]),
        );
        await client.query(
          'insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)',
          [SEASON, hero],
        );
      });
      const candidate = (): Promise<unknown[]> =>
        as('app', DIRECTOR, (client) =>
          rowsOf(client, 'select season_photo_candidate($1, $2) as yes', [SEASON, hero]),
        );
      expect(await usable()).toEqual([]);
      expect(await candidate()).toEqual([{ yes: false }]);

      await admin((client) =>
        client.query(
          `update media_asset set visibility = 'public', published_at = now(), variants = $2::jsonb
            where id = $1`,
          [hero, JSON.stringify([copyOf(true)])],
        ),
      );
      expect(await usable()).toEqual([hero]);
      expect(await candidate()).toEqual([{ yes: true }]);
    },
    LONG_TIMEOUT,
  );

  /** What takes a photograph away, or its season, each in the superuser's hands. */
  const WITHDRAWALS: [
    string,
    'photo' | 'season',
    (client: Client, asset: string) => Promise<unknown>,
  ][] = [
    [
      'the gallery item is unpublished',
      'photo',
      (client, asset) =>
        client.query('update gallery_item set published_at = null where asset_id = $1', [asset]),
    ],
    [
      'the photograph is taken out of the season',
      'photo',
      (client, asset) => client.query('delete from season_photo where asset_id = $1', [asset]),
    ],
    [
      'the asset is made private',
      'photo',
      (client, asset) =>
        client.query(
          `update media_asset set visibility = 'private', published_at = null, variants = (
               select jsonb_agg(v - 'public_name') from jsonb_array_elements(variants) v) where id = $1`,
          [asset],
        ),
    ],
    [
      'the season leaves the home page',
      'season',
      (client) => changeSeason(client, SEASON, 'featured = false'),
    ],
  ];

  test.each(WITHDRAWALS)(
    'stop giving a picture in the transaction in which %s',
    async (_what, scope, withdraw) => {
      const asset = await addToGallery();
      await choose(asset, 1);
      const over = await draw(asset);
      const card = await draw(null, null);
      const waves = await as('worker', DRAWING, async (client) => {
        const name = `${randomBytes(16).toString('hex')}.jpg`;
        await client.query(
          `insert into season_picture (season_id, style, language, format, name, width, height, bytes, recipe)
           values ($1, 'waves', 'en', 'story', $2, 1080, 1920, 1000, repeat('b', 64))`,
          [SEASON, name],
        );
        return name;
      });
      expect(await shown()).toEqual([over, card, waves].sort());

      const left = scope === 'photo' ? [card, waves].sort() : [card];
      await admin((client) =>
        withContext<unknown, Client>(client, DIRECTOR, async (inner) => {
          await withdraw(inner, asset);
          // The view as the site reads it, asked before the change is committed.
          expect(await shownIn(inner)).toEqual(left);
        }),
      );
      expect(await shown()).toEqual(left);
      if (scope === 'photo') expect(await usable()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'stop giving the pictures over a hero that was replaced',
    async () => {
      const [first, second] = [await addAsset(), await addAsset()];
      await setHero(first);
      await choose(first, 1);
      const name = await draw(first);
      expect(await shown()).toEqual([name]);
      await setHero(second);
      expect(await shown()).toEqual([]);
      expect(await usable()).toEqual([]);
      // Back in its place it is given again: nobody had taken it out of the season.
      await setHero(first);
      expect(await shown()).toEqual([name]);
    },
    LONG_TIMEOUT,
  );

  test(
    'give no picture that is retired: neither one whose file is not there yet, nor one that was replaced',
    async () => {
      const name = await draw(null);
      await as('worker', DRAWING, (client) =>
        client.query('update season_picture set retired_at = now()'),
      );
      expect(await shown()).toEqual([]);
      const next = await draw(null);
      expect(next).not.toBe(name);
      expect(await shown()).toEqual([next]);
    },
    LONG_TIMEOUT,
  );

  test(
    'give nothing of a season that is not on the home page, whatever was drawn of it',
    async () => {
      await draw(null, PAST);
      expect(await shown()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('season.place', () => {
  test(
    'is a translation of at most 60 characters, and in what the site reads of the season',
    async () => {
      const set = (place: unknown): Promise<string | null> =>
        refusal(
          admin((client) =>
            withContext<unknown, Client>(client, DIRECTOR, (inner) =>
              changeSeason(inner, SEASON, 'place = $2::jsonb', [
                place === null ? null : JSON.stringify(place),
              ]),
            ),
          ),
        );
      expect(await set({ en: 'x'.repeat(61) })).toBe('23514');
      expect(await set({ ro: 'Valea Exemplu' })).toBe('23514');
      expect(await set({ en: 'Example Valley', ro: 'Valea Exemplu' })).toBeNull();
      const read = await withClient(database.urls.web, (client) =>
        rowsOf(client, 'select place from season_public where id = $1', [SEASON]),
      );
      expect(read).toEqual([{ place: { en: 'Example Valley', ro: 'Valea Exemplu' } }]);
      expect(await set(null)).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

// The last of the file: a season does not come back from the archive.
test(
  'a season that is archived takes its pictures with it, in the same transaction',
  async () => {
    const [name, card] = [await draw(null), await draw(null, null)];
    await admin((client) =>
      withContext<unknown, Client>(client, DIRECTOR, async (inner) => {
        for (const state of ['preparation', 'in_mission', 'thanks']) {
          await changeSeason(inner, SEASON, 'state = $2', [state]);
          expect(await shownIn(inner), state).toEqual([card, name].sort());
        }
        await changeSeason(inner, SEASON, `state = 'archived'`);
        expect(await shownIn(inner)).toEqual([card]);
      }),
    );
    expect(await shown()).toEqual([card]);
  },
  LONG_TIMEOUT,
);
