/**
 * The drawn pictures as a visitor and a crawler receive them (docs/slices/P1-21.md): the head of every page of the site
 * in three languages, with a featured season, without one and without a picture, and `/files/<32 hex>.jpg` while the
 * view shows a picture and after it has left the view. The site runs in this process under the framework's
 * development server, on a migrated and seeded database of its own, read as `web_ro`.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LOCALES, translate } from '@platform/i18n';
import { pictureFileHeaders } from '@platform/media/serve';
import { directoryStore } from '@platform/media/store';
import type { PublicPicture } from '@platform/season/pictures/public';
import { dev } from 'astro';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import { SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { MOVED_PATHS } from '../src/moved.ts';
import { PAGE_PATHS } from '../src/routes.ts';
import { CARD, drawnSet, pictureName } from './support/pictures.ts';

const LONG_TIMEOUT = 180_000;
const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB_ORIGIN = 'https://mission.example.org';
const ORGANISATION = 'Example Mission';

const [SEEDED] = SEED_SEASONS;
if (SEEDED === undefined) throw new Error('The seed has no season');
const SEASON = SEEDED;

const BODY = new Uint8Array([255, 216, 255, 224, 9, 8, 7]);
/** The copy of the gallery's photograph, which no preview may name. */
const PHOTOGRAPH = `${'e'.repeat(32)}.webp`;

let database: MigratedDatabase;
let directory = '';
let origin = '';
let stop: () => Promise<void>;
let photo = '';
let galleryItem = '';
let drawn: PublicPicture[] = [];

const admin = <T>(
  work: (query: (sql: string, values?: unknown[]) => Promise<T[]>) => Promise<T[]>,
) =>
  withClient(database.urls.admin, (client) =>
    work(async (sql, values = []) => (await client.query(sql, values)).rows as T[]),
  );

/** A change of the season with the table's guard set aside, as no service role could. */
async function changeSeason(set: string, values: unknown[] = []): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('alter table season disable trigger season_guard');
    await client.query(`update season set ${set} where id = $1`, [SEASON.id, ...values]);
    await client.query('alter table season enable always trigger season_guard');
    await client.query('commit');
  });
}

async function insertPictures(pictures: readonly PublicPicture[]): Promise<void> {
  await admin(async (query) => {
    for (const one of pictures) {
      await query(
        `insert into season_picture
           (season_id, style, photo_asset_id, language, format, name, width, height, bytes, recipe)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 7, $9)`,
        [
          one.season,
          one.photo === null ? one.style : 'photo',
          one.photo,
          one.language,
          one.format,
          one.name,
          one.width,
          one.height,
          one.name.slice(0, 32).repeat(2),
        ],
      );
    }
    return [];
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  directory = await mkdtemp(join(tmpdir(), 'web-pictures-'));

  const [asset] = await admin<{ id: string }>((query) =>
    query(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                                processed_at, visibility, published_at)
       values ('image', 'image/png', $1, 4096, 1290, 860, 'ready', $2::jsonb, now(), 'public', now())
       returning id`,
      [
        'd'.repeat(64),
        JSON.stringify([
          { format: 'webp', width: 1290, height: 860, bytes: 3000, public_name: PHOTOGRAPH },
        ]),
      ],
    ),
  );
  photo = asset?.id ?? '';
  const [item] = await admin<{ id: string }>((query) =>
    query(
      `insert into gallery_item (asset_id, alt, caption, published_at)
       values ($1, '{"en": "An invented scene"}', '{"en": "An evening by the lake"}', now()) returning id`,
      [photo],
    ),
  );
  galleryItem = item?.id ?? '';
  await changeSeason('place = $2::jsonb', [JSON.stringify({ en: 'Example Valley' })]);
  await admin((query) =>
    query('insert into season_photo (season_id, asset_id, position) values ($1, $2, 1)', [
      SEASON.id,
      photo,
    ]),
  );
  drawn = drawnSet(SEASON.id).map((one) => (one.photo === null ? one : { ...one, photo }));
  await insertPictures([CARD, ...drawn]);
  const store = directoryStore(directory);
  for (const { name } of [CARD, ...drawn]) await store.put(name, BODY, 'image/jpeg');

  const settings = {
    WEB_ROBOTS: '',
    WEB_PREVIEW: '',
    ANALYTICS_SCRIPT_URL: '',
    ANALYTICS_WEBSITE_ID: '',
    DONATE_PAYPAL_BUTTON_ID: '',
    FILES_PUBLIC_DIR: directory,
    DATABASE_WEB_URL: database.urls.web,
    ASTRO_TELEMETRY_DISABLED: '1',
    ASTRO_DISABLE_UPDATE_CHECK: 'true',
    // The framework's development server adds no route handler while VITEST is set (home.integration.test.ts).
    VITEST: '',
    WEB_ORIGIN,
    ORG_NAME: ORGANISATION,
    APP_ORIGIN: 'https://apply.example.org',
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
  const server = await dev({
    root: WEB_ROOT,
    logLevel: 'silent',
    devToolbar: { enabled: false },
    server: { host: '127.0.0.1', port: 0 },
    vite: { server: { watch: null }, optimizeDeps: { noDiscovery: true } },
  });
  origin = `http://127.0.0.1:${String(server.address.port)}`;
  stop = () => server.stop();
}, LONG_TIMEOUT);

afterAll(async () => {
  await stop();
  vi.unstubAllEnvs();
  await rm(directory, { recursive: true, force: true });
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The head of every page
// ---------------------------------------------------------------------------------------------------------

const decoded = (text: string): string =>
  text.replace(/&(#\d+|amp|quot|lt|gt);/g, (whole, name: string) =>
    name.startsWith('#')
      ? String.fromCodePoint(Number(name.slice(1)))
      : ({ amp: '&', quot: '"', lt: '<', gt: '>' }[name] ?? whole),
  );

interface PageHead {
  status: number;
  title: string;
  /** Each named line, with every value it has. */
  meta: Map<string, string[]>;
  html: string;
}

async function headOf(path: string, language?: string): Promise<PageHead> {
  const address = new URL(path, origin);
  if (language !== undefined) address.searchParams.set('lang', language);
  const response = await fetch(address, { headers: { 'accept-language': 'en' } });
  const html = await response.text();
  const meta = new Map<string, string[]>();
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/g)) {
    const name = /\s(?:name|property)="([^"]*)"/.exec(tag)?.[1];
    const content = /\scontent="([^"]*)"/.exec(tag)?.[1];
    if (name === undefined || content === undefined) continue;
    meta.set(name, [...(meta.get(name) ?? []), decoded(content)]);
  }
  const title = decoded(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '');
  return { status: response.status, title, meta, html };
}

const link = (language: string): string =>
  drawn.find((one) => one.format === 'link' && one.language === language)?.name ?? '';

/** Every page a visitor can open: the site's own, the gallery's photograph and Share. */
const pages = (): string[] => [...PAGE_PATHS, `/gallery/${galleryItem}`, '/share'];

async function everyHead(expected: (language: string) => string | undefined): Promise<void> {
  const seen = new Set<string>();
  for (const path of new Set(pages())) {
    for (const language of LOCALES) {
      const { status, meta } = await headOf(path, language);
      const what = `${path} in ${language}`;
      expect(status, what).toBe(200);
      const name = expected(language);
      expect(meta.get('og:image'), what).toEqual(
        name === undefined ? undefined : [`${WEB_ORIGIN}/files/${name}`],
      );
      expect(meta.get('twitter:card'), what).toEqual([
        name === undefined ? 'summary' : 'summary_large_image',
      ]);
      expect(meta.get('description')?.[0], what).toMatch(/\S/);
      expect(meta.get('og:description'), what).toEqual(meta.get('description'));
      expect(meta.get('og:url')?.[0], what).toBe(`${WEB_ORIGIN}${path}?lang=${language}`);
      seen.add(path);
    }
  }
  // Eight pages of the site beside the photograph and Share; an address that leads on has no head of its own.
  expect(seen.size).toBeGreaterThanOrEqual(10);
}

describe('the head of every page, in three languages', () => {
  test(
    'has the picture of the featured season in the language',
    async () => {
      await everyHead(link);
    },
    LONG_TIMEOUT,
  );

  test(
    'names the season, its dates and its place on the home page, which /mission leads to',
    async () => {
      const home = await headOf('/', 'en');
      const name = SEASON.name['en'] ?? '';
      expect(home.title).toBe(ORGANISATION);
      expect(home.meta.get('og:title')).toEqual([`${name} · ${ORGANISATION}`]);
      expect(home.meta.get('og:description')?.[0]).toMatch(/\d{4} · Example Valley\. \S/);
      expect(home.meta.get('og:image:alt')).toEqual([`${ORGANISATION}, ${name}`]);
      // A preview asked of the address that stood in a link before is read at the home page.
      const mission = await fetch(new URL('/mission', origin), { redirect: 'manual' });
      expect(mission.status).toBe(301);
      expect(mission.headers.get('location')).toBe(`${WEB_ORIGIN}/#mission`);

      const event = [
        ...home.html.matchAll(/<script type="application\/ld\+json"[^>]*>(.*?)<\/script>/gs),
      ]
        .map(([, body]) => JSON.parse(body ?? '{}') as Record<string, unknown>)
        .find((data) => data['@type'] === 'Event');
      expect(event?.['location']).toEqual({
        '@type': 'Place',
        name: 'Example Valley',
        address: 'Example Valley',
      });
      expect(event?.['image']).toBe(`${WEB_ORIGIN}/files/${link('en')}`);
    },
    LONG_TIMEOUT,
  );

  test(
    'of a photograph of the gallery has its caption and never the photograph',
    async () => {
      const { html, meta } = await headOf(`/gallery/${galleryItem}`, 'en');
      expect(meta.get('og:description')).toEqual(['An evening by the lake']);
      const head = html.slice(0, html.indexOf('</head>'));
      expect(head).not.toContain(PHOTOGRAPH);
      // The page itself draws it: the head was not without it for want of a photograph.
      expect(html).toContain(PHOTOGRAPH);
    },
    LONG_TIMEOUT,
  );

  test(
    'of a page that is not there has no description, no picture and no address',
    async () => {
      const { status, meta } = await headOf('/nothing-here');
      expect(status).toBe(404);
      for (const name of ['og:image', 'og:url', 'description', 'og:description']) {
        expect(meta.get(name), name).toBeUndefined();
      }
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------------------

describe('/files/<name>.jpg', () => {
  const file = (name: string, method = 'GET'): Promise<Response> =>
    fetch(new URL(`/files/${name}`, origin), { method });

  test(
    'is the picture with its headers, for GET and for HEAD',
    async () => {
      const name = link('ro');
      for (const method of ['GET', 'HEAD']) {
        const response = await file(name, method);
        expect(response.status, method).toBe(200);
        for (const [header, value] of Object.entries(pictureFileHeaders())) {
          // The site adds its own policy to that of the file: both hold.
          expect(response.headers.get(header)?.split(', ')[0], `${method} ${header}`).toBe(
            value.split(', ')[0],
          );
        }
        const body = new Uint8Array(await response.arrayBuffer());
        expect(body, method).toEqual(method === 'GET' ? BODY : new Uint8Array());
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'is a 404 for a name no row has and for one out of form',
    async () => {
      for (const name of [pictureName(9999), `${'a'.repeat(31)}.jpg`, `${'A'.repeat(32)}.jpg`]) {
        expect((await file(name)).status, name).toBe(404);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'is a 404 from the moment its photograph leaves the site, and the drawn styles stay',
    async () => {
      const own = drawn.find(({ style }) => style === 'photo-1')?.name ?? '';
      const waves = drawn.find(({ style }) => style === 'waves')?.name ?? '';
      expect((await file(own)).status).toBe(200);
      await admin((query) =>
        query('update gallery_item set published_at = null where id = $1', [galleryItem]),
      );
      try {
        const gone = await file(own);
        expect(gone.status).toBe(404);
        expect(gone.headers.get('Cache-Control')).toBe('no-store');
        expect((await file(waves)).status).toBe(200);
      } finally {
        await admin((query) =>
          query('update gallery_item set published_at = now() where id = $1', [galleryItem]),
        );
      }
    },
    LONG_TIMEOUT,
  );
});

describe('/share', () => {
  const text = async (path: string): Promise<string> =>
    (await fetch(new URL(path, origin), { headers: { 'accept-language': 'en' } })).text();
  const region = (html: string): string => /<main\b[\s\S]*<\/main>/.exec(html)?.[0] ?? '';

  test(
    'is the default for what it does not know, and writes nothing of it',
    async () => {
      const plain = region(await text('/share'));
      expect(plain).toContain(`/files/${link('en')}`);
      for (const query of [
        '?format=poster&style=gold&in=zz',
        '?format=story&format=post',
        '?format=..%2f..%2fetc&style=%3Cscript%3E',
      ]) {
        expect(region(await text(`/share${query}`)), query).toBe(plain);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'and its panel ask not to be indexed, stand in no sitemap and set no language',
    async () => {
      const page = await headOf('/share?in=ro');
      expect(page.meta.get('robots')).toEqual(['noindex, nofollow']);
      const panel = await fetch(new URL('/share/panel?in=ro', origin), {
        headers: { 'accept-language': 'en' },
      });
      expect(panel.status).toBe(200);
      expect(panel.headers.get('X-Robots-Tag')).toBe('noindex');
      expect(panel.headers.get('Set-Cookie')).toBeNull();
      expect(await panel.text()).toContain(translate('ro', 'share.fits.story'));
      const sitemap = await text('/sitemap.xml');
      expect(sitemap).toContain('/rules');
      for (const moved of MOVED_PATHS) expect(sitemap).not.toContain(`${moved}<`);
      expect(sitemap).not.toContain('/share');
      const home = await text('/');
      expect(home.match(/href="[^"]*\/share[^"]*"/g)).toEqual(['href="/share?in=en"']);
    },
    LONG_TIMEOUT,
  );
});

// These two change what the whole site shows, so they are the last.
describe('the head of every page without the season’s pictures', () => {
  test(
    'has the organisation’s card without a featured season',
    async () => {
      await changeSeason('featured = false');
      await everyHead(() => CARD.name);
      expect((await headOf('/', 'en')).meta.get('og:title')).toEqual([ORGANISATION]);
      expect((await headOf('/', 'en')).html).not.toContain('data-share-open');
      expect((await fetch(new URL(`/files/${link('en')}`, origin))).status).toBe(404);
    },
    LONG_TIMEOUT,
  );

  test(
    'has no picture before one is drawn',
    async () => {
      await admin((query) => query('delete from season_picture'));
      await everyHead(() => undefined);
      await changeSeason('featured = true');
      const home = await headOf('/', 'en');
      expect(home.meta.get('og:image')).toBeUndefined();
      expect(home.html).toContain('data-share-open');
    },
    LONG_TIMEOUT,
  );
});
