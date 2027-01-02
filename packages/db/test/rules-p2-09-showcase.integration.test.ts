/**
 * Rules of P2-09 (docs/hardening.md, "P2-09 — testimonials and the gallery") that live in the functions of
 * packages/showcase over a database: pictures.ts (publishing, taking down, portraits), social.ts (the sync),
 * public.ts (the public site's pages) and the records the panel's reads write. The seed gives the featured
 * season (registration open); rows and images are invented and written as the superuser outside any context.
 * Images are real files, stored in a directory store and processed by the media worker's function.
 */
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type Context, type Queryable, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { migratedDatabase } from './support/database.ts';
import type { MediaClient } from '../../media/src/assets.ts';
import { processAsset } from '../../media/src/process.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { plainPng } from '../../media/test/support/images.ts';
import { isShowcaseError, type ShowcaseError } from '../../showcase/src/errors.ts';
import {
  countGallery,
  getGalleryItem,
  listGallery,
  pictureUses,
  saveGalleryItem,
} from '../../showcase/src/gallery.ts';
import {
  pageOf,
  readPublicGallery,
  readPublicGalleryItem,
  readPublicTestimonials,
} from '../../showcase/src/public.ts';
import {
  publishGalleryItem,
  publishTestimonial,
  setOwnPhoto,
  setTestimonialPhoto,
  unpublishGalleryItem,
  unpublishTestimonial,
  withdrawOwn,
} from '../../showcase/src/pictures.ts';
import { noSocialPosts, type SocialPostInput, syncSocialPosts } from '../../showcase/src/social.ts';
import {
  getTestimonial,
  listTestimonials,
  nextWaiting,
  saveTestimonial,
} from '../../showcase/src/testimonials.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 120_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const DAN = '5eed0001-0000-4000-8000-000000000003';

let database: Migrated;
let root: string;
let stores: MediaStores;
/** Widths already given to an image, so that no two images share public copies. */
let nextWidth = 300;

const MODERATE: Context = {
  actor: {
    person: DAN,
    purpose: 'testimonials.moderate',
    permissions: ['testimonials.moderate'],
    regions: [],
    seasons: [],
    teams: [],
  },
};

const MANAGE: Context = {
  actor: {
    person: DAN,
    purpose: 'content.manage',
    permissions: ['content.manage'],
    regions: [],
    seasons: [],
    teams: [],
  },
};

function submitting(person: string): Context {
  return {
    actor: {
      person,
      purpose: 'testimonials.submit',
      permissions: [],
      regions: [],
      seasons: [SUMMER_CAMPS],
      teams: [],
    },
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  root = await mkdtemp(join(tmpdir(), 'showcase-rules-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

async function admin<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await admin<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

/** An image stored and processed, private and ready. */
async function readyImage(): Promise<string> {
  nextWidth += 40;
  const body = await plainPng(nextWidth, 200);
  const { id } = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  const outcome = await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  expect(outcome).toEqual({ id, state: 'ready' });
  return id;
}

/** An image accepted and not processed: its state is pending. */
async function pendingImage(): Promise<string> {
  nextWidth += 40;
  const body = await plainPng(nextWidth, 200);
  const { id } = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  return id;
}

async function visibilityOf(asset: string): Promise<string | null> {
  const [row] = await admin<{ visibility: string }>(
    `select visibility from media_asset where id = $1`,
    [asset],
  );
  return row?.visibility ?? null;
}

async function addPerson(name: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [name],
  );
}

async function addDraftSeason(): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, time_zone)
     values ('draft-' || gen_random_uuid()::text, '{"en":"Draft Example"}', 'UTC')
     returning id::text as value`,
  );
}

async function addTestimonial(
  options: {
    author?: string | null;
    name?: string;
    season?: string;
    consent?: boolean;
    quote?: Record<string, string>;
    photo?: string | null;
    status?: string;
  } = {},
): Promise<string> {
  const quote = options.quote ?? { en: 'Thank you' };
  const consent = options.consent ?? true;
  return adminValue<string>(
    `insert into testimonial (author_id, season_id, name, quote, original_locale, photo_asset_id, status,
                              consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
     values ($1, $2, $9, $3::jsonb, $4, $5, $6, case when $7 then 'self' end,
             case when $7 then 'online' end, case when $7 then $8::uuid end,
             case when $7 then now() end)
     returning id::text as value`,
    [
      options.author ?? null,
      options.season ?? SUMMER_CAMPS,
      JSON.stringify(quote),
      Object.keys(quote)[0] ?? 'en',
      options.photo ?? null,
      options.status ?? 'pending',
      consent,
      DAN,
      options.name ?? 'Ivo',
    ],
  );
}

async function addPicture(
  options: { asset: string; season?: string | null; alt?: boolean; consent?: boolean } = {
    asset: '',
  },
): Promise<string> {
  return adminValue<string>(
    `insert into gallery_item (asset_id, alt, season_id, consent_recorded_at, consent_recorded_by)
     values ($1, case when $3 then '{"en":"Children at a table"}'::jsonb end, $2,
             case when $4 then now() end, case when $4 then $5::uuid end)
     returning id::text as value`,
    [options.asset, options.season ?? null, options.alt ?? true, options.consent ?? true, DAN],
  );
}

/** The error a function ends in, when it is a refusal of this package. */
async function refusalOf(work: Promise<unknown>): Promise<ShowcaseError | null> {
  try {
    await work;
    return null;
  } catch (error) {
    if (isShowcaseError(error)) return error;
    throw error;
  }
}

function run<T>(work: (client: MediaClient) => Promise<T>): Promise<T> {
  return withClient(database.urls.app, work);
}

describe('P2-09 publishing (packages/showcase/src/pictures.ts)', () => {
  test(
    'a testimonial is refused with no_consent, invalid on quote, not_visible and not_ready, and published once none holds',
    async () => {
      const draft = await addDraftSeason();
      const photo = await readyImage();
      const unprocessed = await pendingImage();
      const publish = (id: string): Promise<unknown> =>
        run((client) => publishTestimonial({ client, stores, context: MODERATE, id, expected: 1 }));

      const noConsent = await refusalOf(publish(await addTestimonial({ consent: false })));
      expect(noConsent?.code).toBe('no_consent');

      const noEnglish = await refusalOf(
        publish(await addTestimonial({ quote: { ro: 'Mulțumesc' } })),
      );
      expect(noEnglish?.code).toBe('invalid');
      expect(noEnglish?.fields).toEqual(['quote']);

      const notVisible = await refusalOf(publish(await addTestimonial({ season: draft })));
      expect(notVisible?.code).toBe('not_visible');

      const notReady = await refusalOf(publish(await addTestimonial({ photo: unprocessed })));
      expect(notReady?.code).toBe('not_ready');
      expect(await visibilityOf(unprocessed)).toBe('private');

      // The control: a testimonial that holds none of the four is published, its portrait made public.
      const good = await addTestimonial({ photo });
      const result = await run((client) =>
        publishTestimonial({ client, stores, context: MODERATE, id: good, expected: 1 }),
      );
      expect(result.published).toEqual([photo]);
      expect(
        await adminValue<string>(`select status as value from testimonial where id = $1`, [good]),
      ).toBe('published');
      expect(await visibilityOf(photo)).toBe('public');
    },
    LONG_TIMEOUT,
  );

  test(
    'a picture is refused with invalid on alt, no_consent, not_visible and not_ready, and published once none holds',
    async () => {
      const draft = await addDraftSeason();
      const publish = (id: string): Promise<unknown> =>
        run((client) => publishGalleryItem({ client, stores, context: MANAGE, id, expected: 1 }));

      const noAlt = await refusalOf(
        publish(await addPicture({ asset: await readyImage(), alt: false })),
      );
      expect(noAlt?.code).toBe('invalid');
      expect(noAlt?.fields).toEqual(['alt']);

      const unasked = await readyImage();
      const noConsent = await refusalOf(
        publish(await addPicture({ asset: unasked, consent: false })),
      );
      expect(noConsent?.code).toBe('no_consent');
      expect(noConsent?.fields).toEqual(['consent']);
      expect(await visibilityOf(unasked)).toBe('private');

      const notVisible = await refusalOf(
        publish(await addPicture({ asset: await readyImage(), season: draft })),
      );
      expect(notVisible?.code).toBe('not_visible');

      const unprocessed = await pendingImage();
      const notReady = await refusalOf(publish(await addPicture({ asset: unprocessed })));
      expect(notReady?.code).toBe('not_ready');
      expect(await visibilityOf(unprocessed)).toBe('private');

      const asset = await readyImage();
      const good = await addPicture({ asset });
      const result = await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id: good, expected: 1 }),
      );
      expect(result.published).toEqual([asset]);
      expect(await visibilityOf(asset)).toBe('public');
    },
    LONG_TIMEOUT,
  );

  test(
    'the picture is made public before the mark and withdrawn again when the mark fails',
    async () => {
      const photo = await readyImage();
      const id = await addTestimonial({ photo });
      let publicWrites = 0;
      // A copy to the public store is followed, here, by another change of the testimonial, so that the
      // mark that publishes it meets a version it did not read.
      const interfering: MediaStores = {
        private: stores.private,
        public: {
          get: (name) => stores.public.get(name),
          delete: (name) => stores.public.delete(name),
          put: async (name, body, contentType) => {
            await stores.public.put(name, body, contentType);
            publicWrites += 1;
            if (publicWrites === 1) {
              await admin(`update testimonial set version = version + 1 where id = $1`, [id]);
            }
          },
        },
      };
      const failed = await refusalOf(
        run((client) =>
          publishTestimonial({ client, stores: interfering, context: MODERATE, id, expected: 1 }),
        ),
      );
      expect(failed?.code).toBe('stale');
      expect(publicWrites).toBeGreaterThan(0);
      expect(await visibilityOf(photo)).toBe('private');
      expect(
        await adminValue<string>(`select status as value from testimonial where id = $1`, [id]),
      ).toBe('pending');
      // The control: the same testimonial, read again at its new version, is published.
      const again = await run((client) =>
        publishTestimonial({ client, stores, context: MODERATE, id, expected: 2 }),
      );
      expect(again.published).toEqual([photo]);
      expect(await visibilityOf(photo)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});

describe('P1-23 E3 and E4: the consent of a picture, where it is used, and the words of a testimonial', () => {
  const managing = <T>(work: (client: Queryable) => Promise<T>): Promise<T> =>
    run((client) => withContext(client, MANAGE, () => work(client)));
  const moderating = <T>(work: (client: Queryable) => Promise<T>): Promise<T> =>
    run((client) => withContext(client, MODERATE, () => work(client)));

  test(
    'the consent of a picture is kept with its moment and who said it, and stays while the picture is shown',
    async () => {
      const id = await addPicture({ asset: await readyImage(), consent: false });
      const version = await managing((client) =>
        saveGalleryItem(client, { id, expected: 1, values: { consent: true } }),
      );
      expect(version).toBe(2);
      const [kept] = await admin<{ by: string; recent: boolean }>(
        `select consent_recorded_by::text as by, consent_recorded_at > now() - interval '5 minutes' as recent
           from gallery_item where id = $1`,
        [id],
      );
      expect(kept).toEqual({ by: DAN, recent: true });
      expect((await managing((client) => getGalleryItem(client, id))).consentAt).toBeInstanceOf(
        Date,
      );

      // What is the same already writes nothing: the version stays, and so does the moment.
      expect(
        await managing((client) =>
          saveGalleryItem(client, { id, expected: 2, values: { consent: true } }),
        ),
      ).toBe(2);

      await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id, expected: 2 }),
      );
      const shown = await refusalOf(
        managing((client) =>
          saveGalleryItem(client, { id, expected: 3, values: { consent: false } }),
        ),
      );
      expect(shown?.code).toBe('published');
      // The words alone leave the consent as it is.
      await managing((client) =>
        saveGalleryItem(client, { id, expected: 3, values: { caption: { en: 'At noon' } } }),
      );
      expect(
        await adminValue<boolean>(
          `select consent_recorded_at is not null as value from gallery_item where id = $1`,
          [id],
        ),
      ).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'the database refuses a picture shown without a consent, whoever writes the mark',
    async () => {
      const id = await addPicture({ asset: await readyImage(), consent: false });
      await expect(
        managing((client) =>
          client.query(`update gallery_item set published_at = now() where id = $1`, [id]),
        ),
      ).rejects.toMatchObject({ constraint: 'gallery_item_consent' });
    },
    LONG_TIMEOUT,
  );

  test(
    'the three views hold what is not on the site, what is, and the posts of our accounts',
    async () => {
      const before = await managing((client) => countGallery(client));
      const waiting = await addPicture({ asset: await readyImage() });
      const shown = await addPicture({ asset: await readyImage() });
      await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id: shown, expected: 1 }),
      );
      const after = await managing((client) => countGallery(client));
      expect(after).toEqual({
        waiting: before.waiting + 1,
        published: before.published + 1,
        accounts: before.accounts,
      });
      const idsOf = async (view: 'waiting' | 'published'): Promise<string[]> =>
        (await managing((client) => listGallery(client, view))).map((item) => item.id);
      expect(await idsOf('waiting')).toContain(waiting);
      expect(await idsOf('waiting')).not.toContain(shown);
      expect(await idsOf('published')).toContain(shown);
    },
    LONG_TIMEOUT,
  );

  test(
    'whoever keeps the library is told where a picture is used, and nobody else',
    async () => {
      const asset = await readyImage();
      const id = await addPicture({ asset });
      await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id, expected: 1 }),
      );
      expect(await managing((client) => pictureUses(client, asset))).toEqual([]);

      await run((client) =>
        withContext(
          client,
          {
            actor: { ...MANAGE.actor, purpose: 'seasons.manage', permissions: ['seasons.manage'] },
          },
          () =>
            client.query(
              `insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)`,
              [SUMMER_CAMPS, asset],
            ),
        ),
      );
      const page = await adminValue<string>(
        `insert into page (key) values ('about-us') on conflict (key) do update set key = excluded.key
         returning id::text as value`,
      );
      const draft = await adminValue<string>(
        `insert into page_revision (page_id, number, blocks, created_by)
         values ($1, (select coalesce(max(number), 0) + 1 from page_revision where page_id = $1), '[]', $2)
         returning id::text as value`,
        [page, DAN],
      );
      await admin(`insert into page_revision_media (revision_id, asset_id) values ($1, $2)`, [
        draft,
        asset,
      ]);
      expect(await managing((client) => pictureUses(client, asset))).toMatchObject([
        { kind: 'page', page: 'about-us' },
        { kind: 'season', season: SUMMER_CAMPS },
      ]);
      expect(await moderating((client) => pictureUses(client, asset))).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a testimonial whose words name a village or a team is not published, and the record says so',
    async () => {
      const place = await adminValue<string>(
        `insert into location (name) values ('Lunca Mică') returning id::text as value`,
      );
      await admin(`insert into team (season_id, location_id, name) values ($1, $2, 'Harbour')`, [
        SUMMER_CAMPS,
        place,
      ]);
      const publish = (id: string): Promise<unknown> =>
        run((client) => publishTestimonial({ client, stores, context: MODERATE, id, expected: 1 }));

      const village = await addTestimonial({ quote: { en: 'The children of lunca mica sang' } });
      expect((await refusalOf(publish(village)))?.code).toBe('names_place');
      expect((await moderating((client) => getTestimonial(client, village))).namesPlace).toBe(true);
      const team = await addTestimonial({ quote: { en: 'Thank you', ro: 'Mulțumesc, Harbour!' } });
      expect((await refusalOf(publish(team)))?.code).toBe('names_place');
      // The name stands over the words on the site: what follows the first name is asked too.
      const behind = await addTestimonial({ name: 'Ana din Lunca Mică' });
      const told = await refusalOf(publish(behind));
      expect([told?.code, told?.fields]).toEqual(['names_place', undefined]);
      const joined = await addTestimonial({ name: 'Ana, Harbour' });
      expect((await refusalOf(publish(joined)))?.code).toBe('names_place');
      expect((await moderating((client) => getTestimonial(client, joined))).namesPlace).toBe(true);
      await expect(
        moderating((client) =>
          client.query(`update testimonial set status = 'published' where id = $1`, [joined]),
        ),
      ).rejects.toMatchObject({ constraint: 'testimonial_names_place' });
      // A first name that is also the name of a team is what somebody is called.
      const called = await addTestimonial({ name: 'Harbour' });
      expect(await refusalOf(publish(called))).toBeNull();

      // The controls: the same word without the capitals of the name, and the words of nobody's place.
      const word = await addTestimonial({ quote: { en: 'We saw the harbour at dawn' } });
      expect(await refusalOf(publish(word))).toBeNull();
      expect((await moderating((client) => getTestimonial(client, word))).namesPlace).toBe(false);

      // A translation may join one that is on the site, and it names no place either.
      const learnt = await refusalOf(
        moderating((client) =>
          saveTestimonial(client, {
            id: word,
            expected: 2,
            values: {
              name: 'Ivo',
              quote: { en: 'We saw the harbour at dawn', ro: 'Zorii din Lunca Mică' },
              originalLocale: 'en',
              place: null,
              season: SUMMER_CAMPS,
            },
          }),
        ),
      );
      expect(learnt?.code).toBe('names_place');
    },
    LONG_TIMEOUT,
  );

  test(
    'the next one that waits follows in the order of the list, and the first comes after the last',
    async () => {
      await admin(`update testimonial set status = 'declined' where status = 'pending'`);
      const first = await addTestimonial();
      const second = await addTestimonial();
      expect(await moderating((client) => nextWaiting(client, first))).toBe(second);
      expect(await moderating((client) => nextWaiting(client, second))).toBe(first);
      await admin(`update testimonial set status = 'declined' where id = $1`, [second]);
      expect(await moderating((client) => nextWaiting(client, first))).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09 taking down (takeDown of pictures.ts)', () => {
  test(
    'staff take a published testimonial back to pending and its portrait is withdrawn, unless a picture still shows it',
    async () => {
      const alone = await readyImage();
      const shared = await readyImage();
      const first = await addTestimonial({ photo: alone });
      const second = await addTestimonial({ photo: shared });
      const picture = await addPicture({ asset: shared });
      for (const id of [first, second]) {
        await run((client) =>
          publishTestimonial({ client, stores, context: MODERATE, id, expected: 1 }),
        );
      }
      await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id: picture, expected: 1 }),
      );
      expect(await visibilityOf(alone)).toBe('public');

      const taken = await run((client) =>
        unpublishTestimonial({ client, stores, context: MODERATE, id: first, expected: 2 }),
      );
      expect(taken.withdrawn).toEqual([alone]);
      expect(await visibilityOf(alone)).toBe('private');
      expect(
        await adminValue<string>(`select status as value from testimonial where id = $1`, [first]),
      ).toBe('pending');

      const kept = await run((client) =>
        unpublishTestimonial({ client, stores, context: MODERATE, id: second, expected: 2 }),
      );
      expect(kept.withdrawn).toEqual([]);
      expect(await visibilityOf(shared)).toBe('public');

      // The picture's own take-down then withdraws the file, nothing else naming it.
      const down = await run((client) =>
        unpublishGalleryItem({ client, stores, context: MANAGE, id: picture, expected: 2 }),
      );
      expect(down.withdrawn).toEqual([shared]);
      expect(await visibilityOf(shared)).toBe('private');
    },
    LONG_TIMEOUT,
  );

  test(
    'H7: a picture whose copy the store kept when it was taken off loses it when it is taken off again',
    async () => {
      const asset = await readyImage();
      const id = await addPicture({ asset });
      await run((client) =>
        publishGalleryItem({ client, stores, context: MANAGE, id, expected: 1 }),
      );
      const names = await adminValue<string[]>(
        `select array_agg(v ->> 'public_name') as value
           from media_asset, jsonb_array_elements(variants) v where id = $1`,
        [asset],
      );
      const left = async (): Promise<number> => {
        const files = await readdir(join(root, 'public'));
        return names.filter((name) => files.includes(name)).length;
      };
      expect(await left()).toBe(names.length);

      // The public store fails at its first deletion alone.
      let fails = true;
      const failing: MediaStores = {
        private: stores.private,
        public: {
          put: (key, body, contentType) => stores.public.put(key, body, contentType),
          get: (key) => stores.public.get(key),
          delete: (key) => {
            if (!fails) return stores.public.delete(key);
            fails = false;
            return Promise.reject(new Error('The disk of the example is away'));
          },
        },
      };
      const down = (expected: number) =>
        run((client) =>
          unpublishGalleryItem({ client, stores: failing, context: MANAGE, id, expected }),
        );
      const first = await down(2);
      expect([first.withdrawn, first.notWithdrawn]).toEqual([[], [asset]]);
      expect(await visibilityOf(asset)).toBe('public');
      expect(await left()).toBeGreaterThan(0);

      const second = await down(3);
      expect([second.withdrawn, second.notWithdrawn]).toEqual([[asset], []]);
      expect(await visibilityOf(asset)).toBe('private');
      expect(await left()).toBe(0);

      // Once more finds a private picture and leaves it, with no second mark and no second record.
      expect((await down(3)).withdrawn).toEqual([]);
      expect(
        await admin(
          `select action from audit_event where entity_id = $1 and action = 'gallery_item.unpublish'`,
          [id],
        ),
      ).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'an author withdraws their own testimonial for good, waiting or shown, and a second withdrawal is refused',
    async () => {
      const ivo = await addPerson('Ivo');
      const id = await addTestimonial({ author: ivo });
      const withdrawn = await run((client) =>
        withdrawOwn({
          client,
          stores,
          context: submitting(ivo),
          season: SUMMER_CAMPS,
          expected: 1,
        }),
      );
      expect(withdrawn.notWithdrawn).toEqual([]);
      expect(
        await adminValue<string>(`select status as value from testimonial where id = $1`, [id]),
      ).toBe('withdrawn');
      const again = await refusalOf(
        run((client) =>
          withdrawOwn({
            client,
            stores,
            context: submitting(ivo),
            season: SUMMER_CAMPS,
            expected: 2,
          }),
        ),
      );
      // Neither a new mark nor a new state: the row is out of the author's reach once withdrawn.
      expect(again).not.toBeNull();

      // A shown one: the portrait is withdrawn with it.
      const ona = await addPerson('Ona');
      const photo = await readyImage();
      const shown = await addTestimonial({ author: ona, photo });
      await run((client) =>
        publishTestimonial({ client, stores, context: MODERATE, id: shown, expected: 1 }),
      );
      const own = await run((client) =>
        withdrawOwn({
          client,
          stores,
          context: submitting(ona),
          season: SUMMER_CAMPS,
          expected: 2,
        }),
      );
      expect(own.withdrawn).toEqual([photo]);
      expect(await visibilityOf(photo)).toBe('private');
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09 portraits (setPhoto of pictures.ts)', () => {
  test(
    'a portrait is not set while the testimonial is published',
    async () => {
      const photo = await readyImage();
      const other = await readyImage();
      const id = await addTestimonial({ photo });
      await run((client) =>
        publishTestimonial({ client, stores, context: MODERATE, id, expected: 1 }),
      );
      const refused = await refusalOf(
        run((client) =>
          setTestimonialPhoto({ client, stores, context: MODERATE, id, expected: 2, asset: other }),
        ),
      );
      expect(refused?.code).toBe('published');
      expect(
        await adminValue<string>(
          `select photo_asset_id::text as value from testimonial where id = $1`,
          [id],
        ),
      ).toBe(photo);
      // The control: once taken back to pending, the same change goes through.
      await run((client) =>
        unpublishTestimonial({ client, stores, context: MODERATE, id, expected: 2 }),
      );
      await run((client) =>
        setTestimonialPhoto({ client, stores, context: MODERATE, id, expected: 3, asset: other }),
      );
      expect(
        await adminValue<string>(
          `select photo_asset_id::text as value from testimonial where id = $1`,
          [id],
        ),
      ).toBe(other);
    },
    LONG_TIMEOUT,
  );

  test(
    'the replaced asset is deleted, and the same asset set again is not',
    async () => {
      const first = await readyImage();
      const second = await readyImage();
      const id = await addTestimonial({ photo: first });
      const same = await run((client) =>
        setTestimonialPhoto({ client, stores, context: MODERATE, id, expected: 1, asset: first }),
      );
      expect(same.deleted).toEqual([]);
      expect(await admin(`select 1 from media_asset where id = $1`, [first])).toHaveLength(1);
      const replaced = await run((client) =>
        setTestimonialPhoto({ client, stores, context: MODERATE, id, expected: 2, asset: second }),
      );
      expect(replaced.deleted).toEqual([first]);
      expect(await admin(`select 1 from media_asset where id = $1`, [first])).toHaveLength(0);
      expect(await admin(`select 1 from media_asset where id = $1`, [second])).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    "an author's photo records their online consent again; staff's leaves it cleared",
    async () => {
      const ivo = await addPerson('Ivo');
      const staffRow = await addTestimonial({ author: null });
      const own = await addTestimonial({ author: ivo, consent: false });
      const photo = await readyImage();
      await run((client) =>
        setOwnPhoto({
          client,
          stores,
          context: submitting(ivo),
          season: SUMMER_CAMPS,
          expected: 1,
          asset: photo,
        }),
      );
      const [after] = await admin<{ by: string | null; means: string | null; at: Date | null }>(
        `select consent_given_by as by, consent_means as means, consent_recorded_at as at
           from testimonial where id = $1`,
        [own],
      );
      expect(after?.by).toBe('self');
      expect(after?.means).toBe('online');
      expect(after?.at).not.toBeNull();

      const staffPhoto = await readyImage();
      await run((client) =>
        setTestimonialPhoto({
          client,
          stores,
          context: MODERATE,
          id: staffRow,
          expected: 1,
          asset: staffPhoto,
        }),
      );
      const [staff] = await admin<{ by: string | null; at: Date | null }>(
        `select consent_given_by as by, consent_recorded_at as at from testimonial where id = $1`,
        [staffRow],
      );
      expect(staff?.by).toBeNull();
      expect(staff?.at).toBeNull();
    },
    LONG_TIMEOUT,
  );
});

function post(overrides: Partial<SocialPostInput> & { externalId: string }): SocialPostInput {
  return {
    provider: 'instagram',
    permalink: 'https://www.example.org/p/1',
    caption: 'A week at the camp',
    likeCount: 3,
    commentCount: 1,
    postedAt: new Date('2026-12-01T10:00:00Z'),
    image: null,
    ...overrides,
  };
}

describe('P2-09 sync (packages/showcase/src/social.ts)', () => {
  test(
    'a post is kept once by provider and external id, its picture stored once with an unpublished gallery item',
    async () => {
      const image = new Uint8Array(await plainPng(520, 200));
      const sync = (posts: SocialPostInput[]): ReturnType<typeof syncSocialPosts> =>
        withClient(database.urls.admin, (client) =>
          syncSocialPosts({ client, store: stores.private, reader: () => Promise.resolve(posts) }),
        );
      const first = await sync([post({ externalId: 'sync-1', image })]);
      expect(first).toMatchObject({ read: 1, added: 1, updated: 0, pictures: 1, skipped: 0 });
      const items = await admin<{ source: string; published_at: Date | null; asset_id: string }>(
        `select g.source, g.published_at, g.asset_id::text as asset_id
           from gallery_item g join social_post p on p.id = g.social_post_id
          where p.external_id = 'sync-1'`,
      );
      expect(items).toHaveLength(1);
      expect(items[0]?.source).toBe('instagram');
      expect(items[0]?.published_at).toBeNull();

      // The same post again, with a new caption and new counts: updated, not added, and no second picture.
      const second = await sync([
        post({
          externalId: 'sync-1',
          image,
          caption: 'A new caption',
          likeCount: 9,
          commentCount: 4,
        }),
      ]);
      expect(second).toMatchObject({ added: 0, updated: 1, pictures: 0 });
      const [row] = await admin<{ caption: string; like_count: number; comment_count: number }>(
        `select caption, like_count, comment_count from social_post where external_id = 'sync-1'`,
      );
      expect(row).toEqual({ caption: 'A new caption', like_count: 9, comment_count: 4 });
      expect(
        await admin(
          `select 1 from gallery_item g join social_post p on p.id = g.social_post_id where p.external_id = 'sync-1'`,
        ),
      ).toHaveLength(1);

      // The key is the provider and the id together: another network's post of the same id is a new post.
      const other = await sync([post({ externalId: 'sync-1', provider: 'facebook' })]);
      expect(other).toMatchObject({ added: 1, updated: 0 });
      expect(await admin(`select 1 from social_post where external_id = 'sync-1'`)).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'a post with an id out of form is skipped; a caption loses control characters and is cut to 2,200 code points',
    async () => {
      const long = `Line one\nLine two\u0007 ${'\u{1F600}'.repeat(2300)}`;
      const result = await withClient(database.urls.admin, (client) =>
        syncSocialPosts({
          client,
          store: stores.private,
          reader: () =>
            Promise.resolve([
              post({ externalId: 'not valid!' }),
              post({ externalId: 'sync-caption', caption: long }),
            ]),
        }),
      );
      expect(result).toMatchObject({ read: 2, added: 1, skipped: 1 });
      expect(
        await admin(`select 1 from social_post where external_id = 'not valid!'`),
      ).toHaveLength(0);
      const [row] = await admin<{ caption: string; length: number; controls: boolean }>(
        `select caption, char_length(caption) as length,
                caption ~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]' as controls
           from social_post where external_id = 'sync-caption'`,
      );
      expect(row?.length).toBe(2200);
      expect(row?.controls).toBe(false);
      expect(row?.caption.startsWith('Line one\nLine two ')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test('the stand-in reader returns nothing', async () => {
    expect(await noSocialPosts(null)).toEqual([]);
  });
});

describe('P2-09 public paging (packages/showcase/src/public.ts)', () => {
  test(
    'a page out of range or out of form reads as the first; the pages follow the newest-first order',
    async () => {
      expect(pageOf(null)).toBe(1);
      for (const bad of ['0', '-1', 'abc', '1.5', '', '1000000']) expect(pageOf(bad)).toBe(1);
      expect(pageOf('2')).toBe(2);

      const names: string[] = [];
      for (let index = 1; index <= 30; index += 1) {
        const name = `Paging ${String(index).padStart(2, '0')}`;
        names.push(name);
        await admin(
          `insert into testimonial (season_id, name, quote, original_locale, status, published_at,
                                    consent_given_by, consent_means, consent_recorded_at)
           values ($1, $2, '{"en":"Thank you"}'::jsonb, 'en', 'published',
                   '2090-01-01T00:00:00Z'::timestamptz + make_interval(days => $3::int),
                   'self', 'online', now())`,
          [SUMMER_CAMPS, name, index],
        );
      }
      const readPage = (asked: number): ReturnType<typeof readPublicTestimonials> =>
        withClient(database.urls.web, (client) => readPublicTestimonials(client, asked));
      const first = await readPage(1);
      expect(first.pages).toBeGreaterThanOrEqual(2);
      expect(first.items).toHaveLength(24);
      // Newest first: the last of the thirty leads the first page.
      expect(first.items.slice(0, 3).map((item) => item.name)).toEqual([
        'Paging 30',
        'Paging 29',
        'Paging 28',
      ]);
      const second = await readPage(2);
      expect(second.page).toBe(2);
      expect(second.items[0]?.name).toBe('Paging 06');
      // A page beyond the last is the first.
      const beyond = await readPage(first.pages + 5);
      expect(beyond.page).toBe(1);
      expect(beyond.items.map((item) => item.name)).toEqual(first.items.map((item) => item.name));
    },
    LONG_TIMEOUT,
  );

  test(
    'the gallery counts each source, filters by source, and a picture knows its previous and next',
    async () => {
      const read = (
        filter: 'all' | 'upload' | 'instagram' | 'facebook',
      ): ReturnType<typeof readPublicGallery> =>
        withClient(database.urls.web, (client) => readPublicGallery(client, { filter, page: 1 }));
      const before = (await read('all')).counts;

      const publicAsset = async (): Promise<string> =>
        adminValue<string>(
          `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                                    visibility, processed_at, published_at)
           values ('image', 'image/png', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1000,
                   400, 300, 'ready',
                   jsonb_build_array(jsonb_build_object('format', 'webp', 'width', 400, 'height', 300,
                                     'bytes', 1000, 'public_name', md5(gen_random_uuid()::text) || '.webp')),
                   'public', now(), now())
           returning id::text as value`,
        );
      const posts = await admin<{ id: string }>(
        `insert into social_post (provider, external_id, posted_at)
         values ('instagram', 'count-ig', now()), ('facebook', 'count-fb', now()) returning id::text as id`,
      );
      const [instagramPost, facebookPost] = posts;
      const add = async (source: string, post: string | null, at: string): Promise<string> =>
        adminValue<string>(
          `insert into gallery_item (source, social_post_id, asset_id, alt, published_at)
           values ($1, $2, $3, '{"en":"Children at a table"}'::jsonb, $4::timestamptz)
           returning id::text as value`,
          [source, post, await publicAsset(), at],
        );
      const newest = await add('upload', null, '2091-01-03T00:00:00Z');
      const middle = await add('instagram', instagramPost?.id ?? null, '2091-01-02T00:00:00Z');
      const oldest = await add('facebook', facebookPost?.id ?? null, '2091-01-01T00:00:00Z');
      await add('upload', null, '2091-01-04T00:00:00Z');

      const all = await read('all');
      expect(all.counts.upload - before.upload).toBe(2);
      expect(all.counts.instagram - before.instagram).toBe(1);
      expect(all.counts.facebook - before.facebook).toBe(1);
      const instagram = await read('instagram');
      expect(instagram.total).toBe(all.counts.instagram);
      expect(instagram.items.every((item) => item.source === 'instagram')).toBe(true);
      expect(instagram.items.map((item) => item.id)).toContain(middle);

      const view = await withClient(database.urls.web, (client) =>
        readPublicGalleryItem(client, middle),
      );
      // The list runs newest first: the one before `middle` is newer, the one after is older.
      expect(view?.previous).toBe(newest);
      expect(view?.next).toBe(oldest);
    },
    LONG_TIMEOUT,
  );

  test(
    'the gallery filters by season, and a picture keeps the neighbours and the page of that choice',
    async () => {
      const [camps, past] = (
        await admin<{ id: string; slug: string }>(
          `select id::text as id, slug from season where state <> 'draft' order by starts_on desc limit 2`,
        )
      ).map((row) => row);
      if (camps === undefined || past === undefined) throw new Error('the seed has two seasons');
      const add = async (season: string, day: number): Promise<string> =>
        adminValue<string>(
          `with asset as (
             insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                                      visibility, processed_at, published_at)
             values ('image', 'image/png', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 1000,
                     400, 300, 'ready',
                     jsonb_build_array(jsonb_build_object('format', 'webp', 'width', 400, 'height', 300,
                                       'bytes', 1000, 'public_name', md5(gen_random_uuid()::text) || '.webp')),
                     'public', now(), now())
             returning id)
           insert into gallery_item (source, asset_id, alt, season_id, published_at)
           select 'upload', asset.id, '{"en":"A field in summer"}'::jsonb, $1,
                  '2092-01-01T00:00:00Z'::timestamptz + make_interval(days => $2::int)
             from asset
           returning id::text as value`,
          [season, day],
        );
      // Newest last: a picture of the other season stands between each two of this one.
      const mine: string[] = [];
      const theirs: string[] = [];
      for (let index = 0; index < 27; index += 1) {
        mine.push(await add(camps.id, index * 2));
        if (index < 3) theirs.push(await add(past.id, index * 2 + 1));
      }
      const web = <T>(work: Parameters<typeof withClient<T>>[1]): Promise<T> =>
        withClient(database.urls.web, work);

      const first = await web((client) =>
        readPublicGallery(client, { filter: 'all', season: camps.slug, page: 1 }),
      );
      expect(first.season).toBe(camps.slug);
      expect(first.items.every((item) => item.season?.slug === camps.slug)).toBe(true);
      expect(first.pages).toBeGreaterThanOrEqual(2);
      expect(first.seasons.map((season) => season.slug)).toEqual(
        expect.arrayContaining([camps.slug, past.slug]),
      );
      // A season no picture carries is read as every season.
      const unknown = await web((client) =>
        readPublicGallery(client, { filter: 'all', season: 'no-such-season', page: 1 }),
      );
      expect(unknown.season).toBeNull();
      expect(unknown.total).toBe(
        Object.values(unknown.counts).reduce((sum, count) => sum + count, 0),
      );

      const oldest = mine[0] ?? '';
      const choice = { filter: 'all', season: camps.slug } as const;
      const among = await web((client) => readPublicGalleryItem(client, oldest, choice));
      expect(among).toMatchObject({ previous: mine[1], page: 2, chosen: true });
      const every = await web((client) => readPublicGalleryItem(client, oldest));
      expect(every?.previous).toBe(theirs[0]);
      // A picture of another season than the address names stands among all of them.
      const other = await web((client) => readPublicGalleryItem(client, theirs[0] ?? '', choice));
      expect(other).toMatchObject({ previous: mine[1], next: oldest, chosen: false });
    },
    LONG_TIMEOUT,
  );
});

describe('P2-09 panel reads (testimonials.ts, gallery.ts)', () => {
  interface Event {
    subject: string;
    kind: string;
    row_count: number;
    filter: Record<string, unknown>;
  }

  /** The records of reads `work` writes, as they stand in `data_access_event` for the context's person. */
  async function eventsOf(
    context: Context,
    work: (client: Queryable) => Promise<unknown>,
  ): Promise<Event[]> {
    const before = await adminValue<number>(
      `select coalesce(max(id), 0)::int as value from data_access_event`,
    );
    await withClient(database.urls.app, (client) => withContext(client, context, work));
    return admin<Event>(
      `select subject, kind, row_count, filter from data_access_event
        where id > $1 and actor_person = $2 order by id`,
      [before, DAN],
    );
  }

  test(
    'a list and a single read of testimonials each write one record of the read',
    async () => {
      const id = await addTestimonial({ status: 'declined' });
      const listed = await eventsOf(MODERATE, (client) => listTestimonials(client, 'declined'));
      expect(listed).toHaveLength(1);
      expect(listed[0]?.subject).toBe('testimonial');
      expect(listed[0]?.kind).toBe('read');
      expect(listed[0]?.filter).toEqual({ status: 'declined' });
      expect(listed[0]?.row_count).toBeGreaterThanOrEqual(1);

      const single = await eventsOf(MODERATE, (client) => getTestimonial(client, id));
      expect(single).toHaveLength(1);
      expect(single[0]?.subject).toBe('testimonial');
      expect(single[0]?.filter).toEqual({ id });
      expect(single[0]?.row_count).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a list and a single read of gallery items each write one record of the read',
    async () => {
      const item = await addPicture({ asset: await readyImage() });
      const listed = await eventsOf(MANAGE, (client) => listGallery(client, 'waiting'));
      expect(listed).toHaveLength(1);
      expect(listed[0]?.subject).toBe('gallery_item');
      expect(listed[0]?.filter).toEqual({ view: 'waiting' });
      expect(listed[0]?.row_count).toBeGreaterThanOrEqual(1);

      const single = await eventsOf(MANAGE, (client) => getGalleryItem(client, item));
      expect(single).toHaveLength(1);
      expect(single[0]?.subject).toBe('gallery_item');
      expect(single[0]?.filter).toEqual({ id: item });
      expect(single[0]?.row_count).toBe(1);
    },
    LONG_TIMEOUT,
  );
});
