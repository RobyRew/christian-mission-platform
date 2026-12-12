/**
 * Acceptance test 19 of docs/slices/P1-08.md (decision 12): what the public site reads of the resources, as
 * `web_ro`, through the three views. The rows are written by the superuser, so that each case (an
 * unpublished resource, a draft season's tag, a PDF that is not public) stands as written.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { migratedDatabase } from '../../db/test/support/database.ts';
import { publishAsset } from '../../media/src/publish.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import type { PublicResource } from '../src/listing.ts';
import { readPublicResources } from '../src/public.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 120_000;

let database: Migrated;
let root: string;
let stores: MediaStores;
let pdfCount = 0;

const ANNOUNCED_NAME = { en: 'Example Summer', ro: 'Vară exemplu' };
const ARCHIVED_NAME = { en: 'Example Past Summer' };
const DRAFT_NAME = { en: 'Example Hidden Summer' };

interface Fixture {
  announcedSlug: string;
  archivedSlug: string;
  draftSlug: string;
  publicPdf: { id: string; publicName: string; bytes: number };
  privatePdf: string;
  /** Published, tagged with the announced, the archived and the draft season; three items. */
  lesson: string;
  /** Unpublished, tagged with the announced season, with a link. */
  hidden: string;
  /** Published, untagged, with a link and a description. */
  song: string;
  /** Published, untagged, whose one item is a PDF that is not public. */
  game: string;
  /** A published support letter of the announced season: a public PDF and a link. */
  letter: string;
  /** A support letter of the announced season that is not published. */
  hiddenLetter: string;
}

let fixture: Fixture;

function generatedPdf(): Buffer {
  pdfCount += 1;
  return Buffer.from(
    `%PDF-1.4\n% example ${String(pdfCount)}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'latin1',
  );
}

async function readyPdf(): Promise<{ id: string; bytes: number }> {
  const body = generatedPdf();
  const result = await withClient(database.urls.app, (client) =>
    acceptUpload({ client, store: stores.private, body, kinds: ['pdf'] }),
  );
  return { id: result.id, bytes: body.length };
}

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'resources-public-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };

  const shown = await readyPdf();
  const published = await withClient(database.urls.app, (client) =>
    publishAsset({ client, stores, id: shown.id }),
  );
  if (published.publicName === null) throw new Error('the published PDF has no public name');
  const hiddenPdf = await readyPdf();
  const suffix = randomBytes(4).toString('hex');

  fixture = await withClient(database.urls.admin, async (client) => {
    const season = async (
      slug: string,
      state: string,
      name: Record<string, string>,
      startsOn: string | null,
    ): Promise<string> => {
      const result = await client.query<{ id: string }>(
        `insert into season (slug, name, kind, time_zone, state, featured, registration_opens_on,
                             registration_closes_on, starts_on, ends_on)
         values ($1, $2::jsonb, 'mission', 'Europe/Bucharest', $3, false, $4::date, $5::date,
                 $6::date, $7::date)
         returning id`,
        [
          slug,
          JSON.stringify(name),
          state,
          startsOn === null ? null : '2027-01-10',
          startsOn === null ? null : '2027-03-31',
          startsOn,
          startsOn === null ? null : '2027-07-10',
        ],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no season');
      return row.id;
    };
    const announcedSlug = `example-summer-${suffix}`;
    const archivedSlug = `example-past-${suffix}`;
    const draftSlug = `example-hidden-${suffix}`;
    const announced = await season(announcedSlug, 'announced', ANNOUNCED_NAME, '2027-07-01');
    const archived = await season(archivedSlug, 'archived', ARCHIVED_NAME, null);
    const draft = await season(draftSlug, 'draft', DRAFT_NAME, null);

    // Each resource with its tags and items in one transaction: the deferred check of decision 7 reads
    // the published ones at the commit.
    const resource = async (options: {
      kind: string;
      title: Record<string, string>;
      description: Record<string, string> | null;
      position: number;
      published: boolean;
      seasons: string[];
      items: { locale: string; asset?: string; url?: string }[];
    }): Promise<string> => {
      await client.query('begin');
      try {
        const result = await client.query<{ id: string }>(
          `insert into resource (kind, title, description, position, published_at)
           values ($1, $2::jsonb, $3::jsonb, $4, $5) returning id`,
          [
            options.kind,
            JSON.stringify(options.title),
            options.description === null ? null : JSON.stringify(options.description),
            options.position,
            options.published ? new Date() : null,
          ],
        );
        const [row] = result.rows;
        if (row === undefined) throw new Error('no resource');
        for (const seasonId of options.seasons) {
          await client.query(
            `insert into resource_season (resource_id, season_id) values ($1, $2)`,
            [row.id, seasonId],
          );
        }
        for (const item of options.items) {
          await client.query(
            `insert into resource_item (resource_id, locale, asset_id, url) values ($1, $2, $3, $4)`,
            [row.id, item.locale, item.asset ?? null, item.url ?? null],
          );
        }
        await client.query('commit');
        return row.id;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      }
    };

    const lesson = await resource({
      kind: 'lesson',
      title: { en: 'Example lesson', ro: 'Lecție exemplu' },
      description: null,
      position: 1,
      published: true,
      seasons: [announced, archived, draft],
      items: [
        { locale: 'en', asset: shown.id },
        { locale: 'ro', url: 'https://example.org/lesson-ro' },
        { locale: 'es', asset: hiddenPdf.id },
      ],
    });
    const hidden = await resource({
      kind: 'planning',
      title: { en: 'Example plan' },
      description: null,
      position: 1,
      published: false,
      seasons: [announced],
      items: [{ locale: 'en', url: 'https://example.org/plan' }],
    });
    const song = await resource({
      kind: 'song',
      title: { en: 'Example song' },
      description: { en: 'Sing it {loud}.\nTwice.' },
      position: 1,
      published: true,
      seasons: [],
      items: [{ locale: 'en', url: '/rules' }],
    });
    const game = await resource({
      kind: 'game',
      title: { en: 'Example game' },
      description: null,
      position: 1,
      published: true,
      seasons: [],
      items: [{ locale: 'en', asset: hiddenPdf.id }],
    });
    const letter = await resource({
      kind: 'support_letter',
      title: { en: 'Example support letter', ro: 'Scrisoare exemplu' },
      description: null,
      position: 2,
      published: true,
      seasons: [announced],
      items: [
        { locale: 'ro', asset: shown.id },
        { locale: 'en', url: 'https://example.org/letter-en' },
      ],
    });
    const hiddenLetter = await resource({
      kind: 'support_letter',
      title: { en: 'Example letter being written' },
      description: null,
      position: 1,
      published: false,
      seasons: [announced],
      items: [{ locale: 'en', asset: shown.id }],
    });

    return {
      announcedSlug,
      archivedSlug,
      draftSlug,
      publicPdf: { id: shown.id, publicName: published.publicName ?? '', bytes: shown.bytes },
      privatePdf: hiddenPdf.id,
      lesson,
      hidden,
      song,
      game,
      letter,
      hiddenLetter,
    };
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

async function read(): Promise<PublicResource[]> {
  return withClient(database.urls.web, (client) => readPublicResources(client));
}

function byId(resources: readonly PublicResource[], id: string): PublicResource {
  const found = resources.find((resource) => resource.id === id);
  if (found === undefined) throw new Error('the resource was not read');
  return found;
}

interface ItemViewRow {
  resource_id: string;
  locale: string;
  url: string | null;
  public_name: string | null;
}

/** The rows of `resource_item_public` as `web_ro` reads them. */
async function itemRows(): Promise<ItemViewRow[]> {
  return withClient(database.urls.web, async (client) => {
    const result = await client.query<ItemViewRow>(
      `select resource_id, locale, url, public_name from resource_item_public`,
    );
    return result.rows;
  });
}

function sortedBy<T>(values: readonly T[], key: (value: T) => string): T[] {
  return [...values].sort((a, b) => key(a).localeCompare(key(b)));
}

describe('19: readPublicResources as web_ro', () => {
  test(
    '19: the address it reads through connects as web_ro',
    async () => {
      const role = await withClient(database.urls.web, async (client) => {
        const found = await client.query<{ name: string }>('select current_user as name');
        return found.rows[0]?.name;
      });
      expect(role).toBe('web_ro');
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives the published resources only',
    async () => {
      const resources = await read();
      expect(resources.map((resource) => resource.id).sort()).toEqual(
        [fixture.lesson, fixture.song, fixture.game, fixture.letter].sort(),
      );
      expect(resources.map((resource) => resource.id)).not.toContain(fixture.hidden);
      expect(resources.map((resource) => resource.id)).not.toContain(fixture.hiddenLetter);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives each its kind, texts and position',
    async () => {
      const resources = await read();
      expect(byId(resources, fixture.lesson)).toMatchObject({
        kind: 'lesson',
        title: { en: 'Example lesson', ro: 'Lecție exemplu' },
        description: null,
        position: 1,
      });
      expect(byId(resources, fixture.song)).toMatchObject({
        kind: 'song',
        title: { en: 'Example song' },
        description: { en: 'Sing it {loud}.\nTwice.' },
        position: 1,
      });
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives the tags of seasons out of draft only, an archived one with archived true',
    async () => {
      const lesson = byId(await read(), fixture.lesson);
      expect(sortedBy(lesson.seasons, (season) => season.slug)).toEqual(
        sortedBy(
          [
            {
              slug: fixture.announcedSlug,
              name: ANNOUNCED_NAME,
              startsOn: '2027-07-01',
              archived: false,
            },
            { slug: fixture.archivedSlug, name: ARCHIVED_NAME, startsOn: null, archived: true },
          ],
          (season) => season.slug,
        ),
      );
      expect(JSON.stringify(lesson)).not.toContain(fixture.draftSlug);
      expect(JSON.stringify(lesson)).not.toContain(DRAFT_NAME.en);
      expect(byId(await read(), fixture.song).seasons).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives the items with the public name and byte size of a public PDF, and no item whose PDF is not public',
    async () => {
      const resources = await read();
      const lesson = byId(resources, fixture.lesson);
      expect(sortedBy(lesson.items, (item) => item.locale)).toEqual([
        {
          locale: 'en',
          type: 'pdf',
          href: `/files/${fixture.publicPdf.publicName}`,
          bytes: fixture.publicPdf.bytes,
        },
        { locale: 'ro', type: 'link', href: 'https://example.org/lesson-ro' },
      ]);
      expect(byId(resources, fixture.song).items).toEqual([
        { locale: 'en', type: 'link', href: '/rules' },
      ]);
      // A published resource whose only PDF is private is still read, with no item (the lead's ruling).
      expect(byId(resources, fixture.game).items).toEqual([]);
      expect(JSON.stringify(resources)).not.toContain(fixture.privatePdf);
      expect(JSON.stringify(resources)).not.toContain(fixture.publicPdf.id);
    },
    LONG_TIMEOUT,
  );

  test(
    'P1-07, ruling 19: gives a support letter after the other kinds, with its season and its files',
    async () => {
      const resources = await read();
      expect(resources.map((resource) => resource.kind)).toEqual([
        'lesson',
        'song',
        'game',
        'support_letter',
      ]);
      const letter = byId(resources, fixture.letter);
      expect(letter).toMatchObject({
        kind: 'support_letter',
        title: { en: 'Example support letter', ro: 'Scrisoare exemplu' },
        position: 2,
      });
      expect(letter.seasons.map((season) => season.slug)).toEqual([fixture.announcedSlug]);
      expect(sortedBy(letter.items, (item) => item.locale)).toEqual([
        { locale: 'en', type: 'link', href: 'https://example.org/letter-en' },
        {
          locale: 'ro',
          type: 'pdf',
          href: `/files/${fixture.publicPdf.publicName}`,
          bytes: fixture.publicPdf.bytes,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives the items of resource_item_public to web_ro for published resources only',
    async () => {
      // Decision 12: the view itself holds no item of an unpublished resource, whatever the code reading
      // it keeps.
      const found = await itemRows();
      expect(found.map((row) => row.resource_id)).not.toContain(fixture.hidden);
      expect(found.map((row) => row.resource_id)).not.toContain(fixture.hiddenLetter);
      expect(found.filter((row) => row.resource_id === fixture.song)).toEqual([
        { resource_id: fixture.song, locale: 'en', url: '/rules', public_name: null },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: gives the items of resource_item_public to web_ro with no row for a PDF that is not public',
    async () => {
      // Decision 12: an item whose PDF is private is no row of the view, not a row without its name.
      const found = await itemRows();
      expect(found.filter((row) => row.resource_id === fixture.game)).toEqual([]);
      expect(
        sortedBy(
          found.filter((row) => row.resource_id === fixture.lesson),
          (row) => row.locale,
        ),
      ).toEqual([
        {
          resource_id: fixture.lesson,
          locale: 'en',
          url: null,
          public_name: fixture.publicPdf.publicName,
        },
        {
          resource_id: fixture.lesson,
          locale: 'ro',
          url: 'https://example.org/lesson-ro',
          public_name: null,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: web_ro cannot select resource, resource_season, resource_item or media_asset',
    async () => {
      for (const table of ['resource', 'resource_season', 'resource_item', 'media_asset']) {
        const code = await withClient(database.urls.web, async (client) => {
          try {
            await client.query(`select * from ${table} limit 1`);
            return 'read';
          } catch (error) {
            return (error as { code?: string }).code ?? 'no code';
          }
        });
        expect([table, code]).toEqual([table, '42501']);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '19: each view has exactly the columns of decision 12',
    async () => {
      const columns = await withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ table_name: string; column_name: string }>(
          `select table_name, column_name from information_schema.columns
            where table_schema = 'public'
              and table_name in ('resource_public', 'resource_season_public', 'resource_item_public')
            order by table_name, ordinal_position`,
        );
        const found: Record<string, string[]> = {};
        for (const row of result.rows) {
          (found[row.table_name] ??= []).push(row.column_name);
        }
        return found;
      });
      expect(columns).toEqual({
        resource_item_public: ['resource_id', 'locale', 'url', 'public_name', 'byte_size'],
        resource_public: ['id', 'kind', 'title', 'description', 'position'],
        resource_season_public: ['resource_id', 'slug', 'name', 'starts_on', 'archived'],
      });
    },
    LONG_TIMEOUT,
  );
});
