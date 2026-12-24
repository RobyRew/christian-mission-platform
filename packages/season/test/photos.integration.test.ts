import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { SeasonError } from '../src/errors.ts';
import {
  addSeasonPhoto,
  countSeasonPictures,
  isSeasonPicture,
  readSeasonPhotos,
  removeSeasonPhoto,
  seasonPhotoAsset,
} from '../src/pictures/photos.ts';
import { getSeason, setHeroAsset } from '../src/store.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

// docs/slices/P1-21.md, "Which photographs" and "The staff's part": the photographs of a season's pictures through
// packages/season/src/pictures/photos.ts, on the seed. The seeded season is on the home page; the rows of the
// assets and of the gallery are written by the superuser, with no file, since nothing here reads one.

const LONG_TIMEOUT = 120_000;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

const DAN = seeded('Dan');
const SAM = seeded('Sam');
const SEASON = SEED_SEASONS.find((season) => season.featured)?.id ?? '';
const PAST = SEED_SEASONS.find((season) => !season.featured)?.id ?? '';
const PAGE = { most: 24, skip: 0 };

let database: MigratedDatabase;

const DIRECTOR: Context = organisationManager(DAN);
const COORDINATOR: Context = seasonManager(SAM, [SEASON]);

function admin<T>(work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

function as<T>(context: Context, work: (client: Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, (client) => withContext<T, Client>(client, context, work));
}

/** An image as a finished upload leaves it, on the public site unless `visibility` says otherwise. */
async function addImage(visibility: 'public' | 'private' = 'public'): Promise<string> {
  const named =
    visibility === 'public' ? { public_name: `${randomBytes(16).toString('hex')}.webp` } : {};
  const variants = [{ format: 'webp', width: 320, height: 160, bytes: 1000, ...named }];
  return admin(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at,
                                visibility, published_at)
       values ('image', 'image/png', $1, 10, 1000, 500, 'ready', $2::jsonb, now(), $3,
               case when $3 = 'public' then now() end)
       returning id::text as id`,
      [randomBytes(32).toString('hex'), JSON.stringify(variants), visibility],
    );
    return rows[0]?.id ?? '';
  });
}

let minutes = 0;

/** A picture of the gallery, published a minute after the one before it. */
async function addToGallery(asset: string, alt = 'A field in the evening'): Promise<string> {
  minutes += 1;
  await admin((client) =>
    client.query(
      `insert into gallery_item (asset_id, alt, published_at)
       values ($1, $2::jsonb, '2026-01-01T10:00:00Z'::timestamptz + make_interval(mins => $3))`,
      [asset, JSON.stringify({ en: alt }), minutes],
    ),
  );
  return asset;
}

async function galleryPhoto(): Promise<string> {
  return addToGallery(await addImage());
}

async function setHero(asset: string | null): Promise<void> {
  await as(DIRECTOR, async (client) => {
    const season = await getSeason(client, SEASON);
    await setHeroAsset(client, {
      season: SEASON,
      asset,
      alt: asset === null ? null : { en: 'The hill' },
      expected: season?.version ?? 0,
    });
  });
}

async function unpublish(asset: string): Promise<void> {
  await admin((client) =>
    client.query('update gallery_item set published_at = null where asset_id = $1', [asset]),
  );
}

interface Change {
  action: string;
  entity: string;
  entity_id: string;
  fields: string[];
  actor_person: string | null;
}

interface Access {
  kind: string;
  subject: string;
  filter: unknown;
  row_count: number;
}

/** What `work` adds to the audit trail and to the record of reads. */
async function recorded(
  work: () => Promise<unknown>,
): Promise<{ changes: Change[]; reads: Access[] }> {
  const last = await admin(async (client) => {
    const { rows } = await client.query<{ change: string; access: string }>(
      `select (select coalesce(max(id), 0) from audit_event)::text as change,
              (select coalesce(max(id), 0) from data_access_event)::text as access`,
    );
    return rows[0] ?? { change: '0', access: '0' };
  });
  await work();
  return admin(async (client) => {
    const changes = await client.query<Change>(
      `select action, entity, entity_id, fields, actor_person::text as actor_person from audit_event
        where id > $1::bigint order by id`,
      [last.change],
    );
    const reads = await client.query<Access>(
      `select kind, subject, filter, row_count::int as row_count from data_access_event
        where id > $1::bigint order by id`,
      [last.access],
    );
    return { changes: changes.rows, reads: reads.rows };
  });
}

/** The refusal `work` ends in, or null when it ends well. */
async function refusalOf(
  work: Promise<unknown>,
): Promise<Pick<SeasonError, 'code' | 'fields'> | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (!(error instanceof SeasonError)) throw error;
    return error.fields === undefined
      ? { code: error.code }
      : { code: error.code, fields: error.fields };
  }
}

const add = (asset: string, context: Context = DIRECTOR, season = SEASON): Promise<void> =>
  as(context, (client) => addSeasonPhoto(client, season, asset));
const remove = (asset: string, context: Context = DIRECTOR, season = SEASON): Promise<void> =>
  as(context, (client) => removeSeasonPhoto(client, season, asset));
const read = (context: Context = DIRECTOR, page = PAGE, season = SEASON) =>
  as(context, (client) => readSeasonPhotos(client, season, page));

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await setHero(null);
  await admin(async (client) => {
    await client.query('delete from season_picture');
    await client.query('delete from season_photo');
    await client.query(
      'update gallery_item set published_at = null where published_at is not null',
    );
    await client.query('delete from gallery_item');
  });
});

describe('the lists of the part', () => {
  test('give the hero first, then the gallery newest first, and what is chosen by position', async () => {
    const older = await galleryPhoto();
    const newer = await galleryPhoto();
    const hero = await addImage();
    await setHero(hero);

    const none = await read();
    expect(none.chosen).toEqual([]);
    expect(none.candidates).toEqual([
      { asset: hero, source: 'hero', alt: { en: 'The hill' } },
      { asset: newer, source: 'gallery', alt: { en: 'A field in the evening' } },
      { asset: older, source: 'gallery', alt: { en: 'A field in the evening' } },
    ]);

    await add(older);
    await add(hero);
    const some = await read();
    expect(some.chosen).toEqual([
      {
        asset: older,
        position: 1,
        source: 'gallery',
        alt: { en: 'A field in the evening' },
        usable: true,
      },
      { asset: hero, position: 2, source: 'hero', alt: { en: 'The hill' }, usable: true },
    ]);
    expect(some.candidates.map((photo) => photo.asset)).toEqual([newer]);
  });

  test('take a page of the candidates', async () => {
    const [first, second, third] = [
      await galleryPhoto(),
      await galleryPhoto(),
      await galleryPhoto(),
    ];
    const newest = await read(DIRECTOR, { most: 2, skip: 0 });
    const older = await read(DIRECTOR, { most: 2, skip: 2 });
    expect(newest.candidates.map((photo) => photo.asset)).toEqual([third, second]);
    expect(older.candidates.map((photo) => photo.asset)).toEqual([first]);
  });

  test('leave out what is not on the public site: private, unpublished, a post of a network', async () => {
    const hidden = await addToGallery(await addImage('private'));
    const withdrawn = await galleryPhoto();
    await unpublish(withdrawn);
    const synced = await addImage();
    await admin(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into social_post (provider, external_id, permalink, posted_at)
         values ('instagram', $1, 'https://example.org/p/1', now()) returning id::text as id`,
        [randomUUID()],
      );
      await client.query(
        `insert into gallery_item (source, social_post_id, asset_id, alt, published_at)
         values ('instagram', $1, $2, '{"en":"A post"}'::jsonb, now())`,
        [rows[0]?.id, synced],
      );
    });
    expect((await read()).candidates).toEqual([]);
    for (const asset of [hidden, withdrawn, synced]) {
      expect(await refusalOf(add(asset))).toEqual({ code: 'invalid', fields: ['asset'] });
    }
  });

  test('a chosen photograph that left the site stays in the list, without its words, and can be removed', async () => {
    const photo = await galleryPhoto();
    await add(photo);
    await unpublish(photo);
    const { chosen, candidates } = await read();
    expect(chosen).toEqual([{ asset: photo, position: 1, source: null, alt: null, usable: false }]);
    expect(candidates).toEqual([]);
    await remove(photo);
    expect((await read()).chosen).toEqual([]);
  });

  test('are one record of a read, with the number of both', async () => {
    await galleryPhoto();
    await add(await galleryPhoto());
    const { reads, changes } = await recorded(() => read(COORDINATOR));
    expect(changes).toEqual([]);
    expect(reads).toEqual([
      { kind: 'read', subject: 'season_photo', filter: { season: SEASON }, row_count: 2 },
    ]);
  });
});

describe('choosing', () => {
  test('takes the lowest free position, and writes one record of the change', async () => {
    const [a, b, c, d] = [
      await galleryPhoto(),
      await galleryPhoto(),
      await galleryPhoto(),
      await galleryPhoto(),
    ];
    await add(a);
    await add(b);
    await add(c);
    await remove(b);
    const { changes, reads } = await recorded(() => add(d, COORDINATOR));
    expect((await read()).chosen.map(({ asset, position }) => [position, asset])).toEqual([
      [1, a],
      [2, d],
      [3, c],
    ]);
    expect(changes).toEqual([
      {
        action: 'season.photo_add',
        entity: 'season',
        entity_id: SEASON,
        fields: ['photo'],
        actor_person: SAM,
      },
    ]);
    expect(reads).toEqual([]);
  });

  test('refuses a fourth with the field position, and no such photograph with asset', async () => {
    for (let count = 0; count < 3; count += 1) await add(await galleryPhoto());
    expect(await refusalOf(add(await galleryPhoto()))).toEqual({
      code: 'invalid',
      fields: ['position'],
    });
    for (const asset of [randomUUID(), 'no id', '']) {
      expect(await refusalOf(add(asset)), asset).toEqual({ code: 'invalid', fields: ['asset'] });
    }
  });

  test('adding one that is there and removing one that is not change and record nothing', async () => {
    const photo = await galleryPhoto();
    await add(photo);
    const { changes } = await recorded(async () => {
      await add(photo);
      await add(photo.toUpperCase());
      await remove(randomUUID());
      await remove('no id');
    });
    expect(changes).toEqual([]);
    expect((await read()).chosen).toHaveLength(1);
  });

  test('removing records one change', async () => {
    const photo = await galleryPhoto();
    await add(photo);
    const { changes } = await recorded(() => remove(photo));
    expect(changes).toEqual([
      {
        action: 'season.photo_remove',
        entity: 'season',
        entity_id: SEASON,
        fields: ['photo'],
        actor_person: DAN,
      },
    ]);
  });

  test('two people at one position: the second is told it is stale, and the same photograph twice is one', async () => {
    const [mine, theirs] = [await galleryPhoto(), await galleryPhoto()];
    // The other person's choice is written and not committed when this one looks for a position.
    const raced = async (asset: string, other: string): Promise<unknown> =>
      withClient(database.urls.admin, async (first) => {
        await first.query('begin');
        await first.query(
          'insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)',
          [SEASON, other],
        );
        const waiting = refusalOf(add(asset));
        await expect
          .poll(
            () =>
              admin(async (client) => {
                const { rows } = await client.query<{ waits: number }>(
                  `select count(*)::int as waits from pg_stat_activity
                    where datname = current_database() and wait_event_type = 'Lock'`,
                );
                return rows[0]?.waits;
              }),
            { timeout: 10_000 },
          )
          .toBe(1);
        await first.query('commit');
        return waiting;
      });
    expect(await raced(mine, theirs)).toEqual({ code: 'stale' });
    await remove(theirs);
    expect(await raced(mine, mine)).toBeNull();
    expect((await read()).chosen).toHaveLength(1);
  });

  test('a season out of reach, and no such season, are not_found', async () => {
    const photo = await galleryPhoto();
    for (const season of [PAST, randomUUID(), 'no id']) {
      const refusal = { code: 'not_found' };
      expect(await refusalOf(add(photo, COORDINATOR, season)), season).toEqual(refusal);
      expect(await refusalOf(remove(photo, COORDINATOR, season)), season).toEqual(refusal);
    }
    expect(await read(COORDINATOR, PAGE, PAST)).toEqual({ chosen: [], candidates: [] });
    await add(photo, DIRECTOR, PAST);
    expect((await read(DIRECTOR, PAGE, PAST)).chosen).toHaveLength(1);
  });

  test('a context made for another permission reaches no season', async () => {
    const photo = await galleryPhoto();
    const editor: Context = {
      actor: {
        person: DAN,
        purpose: 'content.manage',
        permissions: ['content.manage'],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    expect(await refusalOf(add(photo, editor))).toEqual({ code: 'not_found' });
    expect(await read(editor)).toEqual({ chosen: [], candidates: [] });
    expect(await as(editor, (client) => seasonPhotoAsset(client, SEASON, photo))).toBeNull();
  });
});

describe('one photograph', () => {
  test('is given when it is chosen or may be, with one record each', async () => {
    const [chosen, candidate] = [await galleryPhoto(), await galleryPhoto()];
    await add(chosen);
    await unpublish(chosen);
    for (const asset of [chosen, candidate]) {
      let given: string | null = null;
      const { reads } = await recorded(async () => {
        given = await as(COORDINATOR, (client) => seasonPhotoAsset(client, SEASON, asset));
      });
      expect(given).toBe(asset);
      expect(reads).toEqual([
        {
          kind: 'read',
          subject: 'season_photo_image',
          filter: { season: SEASON, asset },
          row_count: 1,
        },
      ]);
    }
  });

  test('is not given, and not recorded, for any other asset or a season out of reach', async () => {
    const photo = await galleryPhoto();
    const hidden = await addImage('private');
    const { reads } = await recorded(async () => {
      for (const [season, asset] of [
        [SEASON, hidden],
        [SEASON, randomUUID()],
        [SEASON, 'no id'],
        [PAST, photo],
        ['no id', photo],
      ] as const) {
        const given = await as(COORDINATOR, (client) => seasonPhotoAsset(client, season, asset));
        expect(given, `${season} ${asset}`).toBeNull();
      }
    });
    expect(reads).toEqual([]);
  });
});

describe('the drawn pictures', () => {
  async function drawn(row: {
    season: string | null;
    style: string;
    photo?: string;
    format: string;
    language?: string;
  }): Promise<string> {
    const name = `${randomBytes(16).toString('hex')}.jpg`;
    await admin((client) =>
      client.query(
        `insert into season_picture (season_id, style, photo_asset_id, language, format, name, width, height,
                                     bytes, recipe)
         values ($1, $2, $3, $4, $5, $6, 1200, 630, 1000, $7)`,
        [
          row.season,
          row.style,
          row.photo ?? null,
          row.language ?? 'en',
          row.format,
          name,
          randomBytes(32).toString('hex'),
        ],
      ),
    );
    return name;
  }

  test('are counted with the photographs, two link pictures of a language as one', async () => {
    const [photo, gone] = [await galleryPhoto(), await galleryPhoto()];
    await add(photo);
    await add(gone);
    await drawn({ season: SEASON, style: 'waves', format: 'link' });
    await drawn({ season: SEASON, style: 'photo', photo, format: 'link' });
    await drawn({ season: SEASON, style: 'photo', photo, format: 'story' });
    await drawn({ season: SEASON, style: 'photo', photo: gone, format: 'story' });
    await drawn({ season: SEASON, style: 'waves', format: 'story' });
    await drawn({ season: null, style: 'waves', format: 'link' });
    await drawn({ season: PAST, style: 'waves', format: 'story' });
    const count = (season: string) =>
      as(COORDINATOR, (client) => countSeasonPictures(client, season));
    expect(await count(SEASON)).toEqual({ chosen: 2, usable: 2, drawn: 4 });
    await unpublish(gone);
    const { reads } = await recorded(async () => {
      expect(await count(SEASON)).toEqual({ chosen: 2, usable: 1, drawn: 3 });
    });
    expect(reads).toEqual([]);
    expect(await count(PAST)).toEqual({ chosen: 0, usable: 0, drawn: 0 });
  });

  test('are given by name for their own season alone, while a visitor may see them', async () => {
    const photo = await galleryPhoto();
    await add(photo);
    const story = await drawn({ season: SEASON, style: 'photo', photo, format: 'story' });
    const card = await drawn({ season: null, style: 'waves', format: 'link' });
    const given = (season: string, name: string) =>
      as(DIRECTOR, (client) => isSeasonPicture(client, season, name));
    expect(await given(SEASON, story)).toBe(true);
    expect(await given(PAST, story)).toBe(false);
    expect(await given(SEASON, card)).toBe(false);
    expect(await given(SEASON, `${'0'.repeat(32)}.jpg`)).toBe(false);
    expect(await given(SEASON, '../season.jpg')).toBe(false);
    await unpublish(photo);
    expect(await given(SEASON, story)).toBe(false);
  });
});
