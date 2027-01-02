/**
 * The testimonials and the library of pictures of the place Website (docs/slices/P1-22.md, 3.8; docs/slices/P1-23.md,
 * steps E3 and E4) from the posts of their pages to the rows and the files: the actions and the readers of
 * src/components/showcase run for the Director of the seed on a database of the file's own, with two stores on the
 * disk. How the pages draw and what they answer is in testimonials.render.test.ts and pictures.render.test.ts; the
 * store's own rules are in packages/db/test/rules-p2-09-showcase.integration.test.ts. Every name is invented; the
 * pictures are plain colours.
 */
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { processAsset } from '../../../packages/media/src/process.ts';
import { directoryStore, type MediaStores } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import { isShowcaseError } from '@platform/showcase/errors';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { plainPng } from '../../../packages/media/test/support/images.ts';
import {
  namedInPicture,
  performNewTestimonial,
  performPictureAction,
  performTestimonialAction,
  publishPictures,
} from '../src/components/showcase/actions.ts';
import { canPublish, readLibrary } from '../src/components/showcase/library.ts';
import { afterPost, lackOf, readTold } from '../src/components/showcase/told.ts';

const LONG_TIMEOUT = 180_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let director: Actor;
let root: string;
let stores: MediaStores;

async function rows<R>(text: string, values: unknown[] = []): Promise<R[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as R[],
  );
}

/** A post as a form sends it. */
const form = (fields: Readonly<Record<string, string>>): URLSearchParams =>
  new URLSearchParams(fields);

/** What a page reads for the Director at `path`. */
const locals = () =>
  ({ requestId: 'example-request-id', services: () => ({ pool }) }) as unknown as App.Locals;
const at = (path: string) => ({
  url: new URL(path, 'https://app.example.org'),
  locale: 'en' as const,
  page: 'example',
});

/** The code a refused post is refused with. */
async function refusal(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    if (!isShowcaseError(error)) throw error;
    return error.code;
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'app-library-'));
  for (const [name, setting] of [
    ['private', 'FILES_PRIVATE_DIR'],
    ['public', 'FILES_PUBLIC_DIR'],
  ] as const) {
    await mkdir(join(root, name));
    process.env[setting] = join(root, name);
  }
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 6);
  const ana = SEED_PEOPLE.find((person) => person.givenName === 'Ana')?.id ?? '';
  const loaded = await loadActor(pool, ana, { secondFactor: true });
  if (loaded === undefined) throw new Error('The seed holds no Director');
  director = loaded;
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

interface Kept {
  status: string;
  version: number;
  by: string | null;
  means: string | null;
}

async function kept(id: string): Promise<Kept | undefined> {
  const [row] = await rows<Kept>(
    `select status, version, consent_given_by as by, consent_means as means from testimonial where id = $1`,
    [id],
  );
  return row;
}

/** Adds a testimonial as the form of the page posts it, and gives its id. */
async function given(name: string, words: string): Promise<string> {
  const { id } = await performNewTestimonial(
    pool,
    director,
    form({ action: 'testimonial.add', name, originalLocale: 'en', 'quote.en': words }),
  );
  return id;
}

describe('a testimonial that was given', () => {
  test(
    'waits without a consent, is not published before one is written down by hand, and the next one opens after it',
    async () => {
      const id = await given('Marina', 'I would go again tomorrow.');
      const post = (fields: Readonly<Record<string, string>>): Promise<string> =>
        performTestimonialAction(pool, director, id, form(fields));
      expect(await kept(id)).toEqual({ status: 'pending', version: 1, by: null, means: null });

      const publish = { action: 'testimonial.publish', expected: '1' };
      expect(await refusal(post(publish))).toBe('no_consent');
      const consent = { action: 'testimonial.consent', expected: '1' };
      expect(await refusal(post({ ...consent, givenBy: 'self' }))).toBe('invalid');
      expect(await kept(id)).toEqual({ status: 'pending', version: 1, by: null, means: null });
      await post({ ...consent, givenBy: 'self', means: 'spoken' });
      expect(await kept(id)).toEqual({
        status: 'pending',
        version: 2,
        by: 'self',
        means: 'spoken',
      });

      const done = await post({ ...publish, expected: '2' });
      expect((await kept(id))?.status).toBe('published');
      // The seed holds one more that waits, which opens with the line of this one.
      const { url } = at(`/admin/testimonials/${id}`);
      const to = new URL(await afterPost(pool, director, url, { id, done }), url);
      expect(to.pathname).toMatch(/^\/website\/testimonials\/[0-9a-f-]{36}$/);
      expect(to.pathname).not.toContain(id);
      expect([to.searchParams.get('done'), to.searchParams.get('was')]).toEqual([done, id]);
      const next = to.pathname.split('/')[3];
      const { told } = await readTold(locals(), director, next, at(`${to.pathname}${to.search}`));
      expect(told?.status).toBe('pending');
      expect(told?.open?.id).toBe(next);
    },
    LONG_TIMEOUT,
  );

  test(
    'that names a village of a season is not published, though the consent is there, and the page is told why',
    async () => {
      const [village] = await rows<{ name: string }>(
        `select name from location order by length(name) desc limit 1`,
      );
      const id = await given('Petru', `The days in ${village?.name ?? ''} were the best.`);
      const post = (fields: Readonly<Record<string, string>>): Promise<string> =>
        performTestimonialAction(pool, director, id, form(fields));
      await post({
        action: 'testimonial.consent',
        expected: '1',
        givenBy: 'self',
        means: 'in_writing',
      });
      expect(await refusal(post({ action: 'testimonial.publish', expected: '2' }))).toBe(
        'names_place',
      );
      expect((await kept(id))?.status).toBe('pending');
      const { told } = await readTold(locals(), director, id, at(`/website/testimonials/${id}`));
      expect(told?.open === undefined ? undefined : lackOf(told.open)).toBe('names');
    },
    LONG_TIMEOUT,
  );
});

let width = 400;

/** A picture that was added, prepared and given its words, as the library holds it. */
async function described(words: string): Promise<{ id: string; asset: string }> {
  width += 40;
  const body = await plainPng(width, 300);
  const { id: asset } = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['image'] }),
  );
  await withClient(database.urls.worker, (client) =>
    processAsset({ client, store: stores.private, id: asset }),
  );
  const [row] = await rows<{ id: string }>(
    `insert into gallery_item (asset_id, alt) values ($1, $2) returning id::text as id`,
    [asset, JSON.stringify({ en: words })],
  );
  return { id: row?.id ?? '', asset };
}

describe('the library of pictures', () => {
  const versionOf = async (id: string): Promise<number> =>
    (await rows<{ version: number }>(`select version from gallery_item where id = $1`, [id]))[0]
      ?.version ?? 0;
  const shown = async (ids: readonly string[]) =>
    rows<{ shown: boolean; consent: boolean }>(
      `select published_at is not null as shown, consent_recorded_at is not null as consent
         from gallery_item where id = any($1::uuid[])`,
      [ids],
    );

  test(
    'puts several on the site, each with the consent that was just given and its public copies',
    async () => {
      const pictures = [await described('A field'), await described('A river')];
      const ids = pictures.map(({ id }) => id);
      const { library } = await readLibrary(locals(), director, undefined, at('/website/pictures'));
      const items = library?.items.filter((item) => ids.includes(item.id)) ?? [];
      expect(items.map(canPublish)).toEqual([true, true]);
      expect(await readdir(join(root, 'public'))).toEqual([]);
      // One that was changed since it was ticked stays where it was, and is counted.
      const late = await described('A late one');
      const ticked = [
        ...items.map(({ id, version }) => ({ id, expected: version })),
        { id: late.id, expected: 9 },
      ];
      expect(await publishPictures(pool, director, ticked)).toEqual({ published: 2, refused: 1 });
      expect(await shown(ids)).toEqual(ids.map(() => ({ shown: true, consent: true })));
      expect(await shown([late.id])).toEqual([{ shown: false, consent: false }]);
      expect((await readdir(join(root, 'public'))).length).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'one whose box is not ticked is not published, and one whose box is keeps the consent',
    async () => {
      const { id } = await described('A hill');
      const publish = (expected: number, ticked: boolean): Promise<string> =>
        performPictureAction(
          pool,
          director,
          id,
          form({
            action: 'gallery.publish',
            expected: String(expected),
            'alt.en': 'A hill at dawn',
            consentAsked: 'yes',
            ...(ticked ? { consent: 'yes' } : {}),
          }),
        );
      expect(await refusal(publish(1, false))).toBe('no_consent');
      expect(await shown([id])).toEqual([{ shown: false, consent: false }]);
      await publish(await versionOf(id), true);
      expect(await shown([id])).toEqual([{ shown: true, consent: true }]);
    },
    LONG_TIMEOUT,
  );

  test(
    'one whose words name a village is not published with others, and its page asks before it is, or before they change',
    async () => {
      const [village] = await rows<{ name: string }>(
        `select name from location order by length(name) desc limit 1`,
      );
      const name = village?.name ?? '';
      const { id } = await described(`The team in ${name}`);
      expect(await publishPictures(pool, director, [{ id, expected: 1 }])).toEqual({
        published: 0,
        refused: 1,
      });
      expect(await shown([id])).toEqual([{ shown: false, consent: false }]);

      const asks = async (action: string, words: string): Promise<boolean | undefined> =>
        (
          await namedInPicture(
            pool,
            director,
            id,
            form({ action, expected: String(await versionOf(id)), 'alt.en': words }),
          )
        )?.village;
      expect(await asks('gallery.publish', `Ana in ${name}`)).toBe(true);
      expect(await asks('gallery.publish', 'Ana in the north')).toBeUndefined();
      // Nobody reads the words of a picture that is not on the site.
      expect(await asks('gallery.save', `Ana in ${name}`)).toBeUndefined();

      const answered = form({
        action: 'gallery.publish',
        expected: '1',
        'alt.en': `The church of ${name}`,
        consentAsked: 'yes',
        consent: 'yes',
      });
      await performPictureAction(pool, director, id, answered);
      expect(await shown([id])).toEqual([{ shown: true, consent: true }]);
      expect(await asks('gallery.save', `The church of ${name}`)).toBeUndefined();
      expect(await asks('gallery.save', `Ana in ${name}`)).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    'one that a season gives to share says so; taken off, nobody is given it, and the season keeps its choice',
    async () => {
      const { id, asset } = await described('A yard');
      await publishPictures(pool, director, [{ id, expected: 1 }]);
      const [season] = await rows<{ id: string; name: Record<string, string> }>(
        `select id::text as id, name from season
          where state not in ('draft', 'archived') order by starts_on limit 1`,
      );
      await rows(`insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)`, [
        season?.id,
        asset,
      ]);
      const uses = async () =>
        (await readLibrary(locals(), director, id, at(`/website/pictures/${id}`))).library?.open
          ?.uses;
      const given = async (): Promise<number> =>
        (await rows(`select from season_photo_usable where asset_id = $1`, [asset])).length;
      const chosen = [{ kind: 'season', season: season?.id, name: season?.name }];
      expect(await uses()).toEqual(chosen);
      expect(await given()).toBe(1);
      await performPictureAction(
        pool,
        director,
        id,
        form({ action: 'gallery.unpublish', expected: String(await versionOf(id)) }),
      );
      expect((await shown([id]))[0]?.shown).toBe(false);
      expect(await given()).toBe(0);
      expect(await uses()).toEqual(chosen);
    },
    LONG_TIMEOUT,
  );

  test(
    'records who opened the testimonials and the pictures, each once for one opening',
    async () => {
      const [last] = await rows<{ id: string }>(
        `select coalesce(max(id), 0)::text as id from data_access_event`,
      );
      await readTold(locals(), director, undefined, at('/website/testimonials'));
      await readLibrary(locals(), director, undefined, at('/website/pictures'));
      const reads = await rows<{ subject: string; reader: string }>(
        `select subject, actor_person::text as reader from data_access_event
          where id > $1::bigint and subject in ('testimonial', 'gallery_item') order by id`,
        [last?.id],
      );
      expect(reads).toEqual([
        { subject: 'testimonial', reader: director.person },
        { subject: 'gallery_item', reader: director.person },
      ]);
    },
    LONG_TIMEOUT,
  );
});
