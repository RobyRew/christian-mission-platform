/**
 * The home page of the public site as a visitor receives it (docs/slices/P1-06.md, acceptance tests 17, 18,
 * 19 and 22): the site is run in this process by the framework's development server, on a port the system
 * chooses on the loopback interface, and asked over HTTP, so that the middleware, the frame, the page and the
 * error page all take part. The database is a migrated and seeded one of its own, read as `web_ro`.
 *
 * The middleware reads the settings once, when the server takes its first request, so each set of settings
 * has a server of its own: one with the seeded database, one without a database address.
 *
 * The markup is read with the small reader below, so that no assertion depends on the order of a tag's
 * attributes or on the elements a text is split into.
 */
import { fileURLToPath } from 'node:url';

import { PHONE_MEDIA } from '@platform/home/poster';
import { translator } from '@platform/i18n';
import { dev } from 'astro';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import { SEED_SEASON_STATE_TEXTS, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';

const LONG_TIMEOUT = 180_000;

/** The directory of the service: the framework finds its configuration there. */
const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));

const WEB_ORIGIN = 'https://mission.example.org';
const APP_ORIGIN = 'https://apply.example.org';
const ORGANISATION = 'Example Mission';

const [SEEDED] = SEED_SEASONS;
if (SEEDED === undefined) throw new Error('The seed has no season');
const SEASON = SEEDED;

/** Where the seeded season's apply action leads (decision 6). */
const APPLY = `${APP_ORIGIN}/apply/${SEASON.slug}`;

/** The seeded words of the season's state. */
const WORDS = SEED_SEASON_STATE_TEXTS.find(
  (row) => row.seasonId === SEASON.id && row.state === SEASON.state,
);

// ---------------------------------------------------------------------------------------------------------
// Reading the markup.
// ---------------------------------------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** A text as the browser reads it from markup: the character references written out. */
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X'))
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The attributes of every start tag named `name`, each as a map; an attribute without a value maps to ''. */
function startTags(html: string, name: string): Map<string, string>[] {
  const tags: Map<string, string>[] = [];
  for (const match of html.matchAll(new RegExp(`<${name}(?=[\\s>/])([^>]*)>`, 'gi'))) {
    const attributes = new Map<string, string>();
    const written = match[1] ?? '';
    for (const attribute of written.matchAll(
      /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g,
    )) {
      const key = attribute[1];
      if (key === undefined) continue;
      attributes.set(key.toLowerCase(), decode(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
    }
    tags.push(attributes);
  }
  return tags;
}

/** The inner markup of every element named `name` (elements of that name are not nested in these pages). */
function inners(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`<${name}(?=[\\s>])[^>]*>([\\s\\S]*?)</${name}>`, 'gi'))].map(
    (match) => match[1] ?? '',
  );
}

/** The one element named `name`; the test fails when the page has none or more than one. */
function only(html: string, name: string): string {
  const found = inners(html, name);
  if (found.length !== 1)
    throw new Error(`The page has ${String(found.length)} <${name}> elements`);
  return found[0] ?? '';
}

/** The text of a piece of markup, as read: no scripts, no tags, references written out, spaces collapsed. */
function textOf(html: string): string {
  return decode(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every object the page gives as structured data, the members of an array or a graph included. */
function structuredData(head: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const add = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) add(item);
      return;
    }
    if (typeof value !== 'object' || value === null) return;
    const record = value as Record<string, unknown>;
    found.push(record);
    if ('@graph' in record) add(record['@graph']);
  };
  for (const match of head.matchAll(
    /<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    add(JSON.parse(match[1] ?? 'null') as unknown);
  }
  return found;
}

/** The objects of the structured data whose type is `Event`. */
function events(head: string): Record<string, unknown>[] {
  return structuredData(head).filter((item) => item['@type'] === 'Event');
}

/** The links of the head that preload an image. */
function imagePreloads(head: string): Map<string, string>[] {
  return startTags(head, 'link').filter(
    (link) => link.get('rel')?.toLowerCase() === 'preload' && link.get('as') === 'image',
  );
}

// ---------------------------------------------------------------------------------------------------------
// Reading the log.
// ---------------------------------------------------------------------------------------------------------

interface Line {
  level: string;
  msg: string;
  service: string;
  [field: string]: unknown;
}

function isLine(value: unknown): value is Line {
  return (
    typeof value === 'object' &&
    value !== null &&
    'service' in value &&
    value.service === 'web' &&
    'level' in value &&
    typeof value.level === 'string'
  );
}

/**
 * The lines the service writes while a test runs. The site runs in this process, and its log writes one
 * line of JSON to the standard output for each event: those lines are kept, and every other write, of
 * either stream, is kept as text and passed on.
 */
function captureLog(): { lines: Line[]; written: string[] } {
  const lines: Line[] = [];
  const written: string[] = [];
  const keep = (chunk: string | Uint8Array): boolean => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    written.push(text);
    let ours = false;
    for (const part of text.split('\n')) {
      if (!part.startsWith('{')) continue;
      try {
        const parsed: unknown = JSON.parse(part);
        if (isLine(parsed)) {
          lines.push(parsed);
          ours = true;
        }
      } catch {
        // Not a line of the service's log.
      }
    }
    return ours;
  };
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);
    vi.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) =>
      keep(chunk) ? true : original(chunk),
    );
  }
  return { lines, written };
}

// ---------------------------------------------------------------------------------------------------------
// The site and the database.
// ---------------------------------------------------------------------------------------------------------

interface RunningSite {
  origin: string;
  stop(): Promise<void>;
}

/**
 * The site with these settings, served by the framework's development server in this process. Every
 * optional setting the test does not give is empty, which counts as not set, so a value in the environment
 * of the run changes nothing.
 */
async function startSite(settings: Record<string, string>): Promise<RunningSite> {
  const environment: Record<string, string> = {
    WEB_ROBOTS: '',
    WEB_PREVIEW: '',
    ANALYTICS_SCRIPT_URL: '',
    ANALYTICS_WEBSITE_ID: '',
    DONATE_PAYPAL_BUTTON_ID: '',
    FILES_PUBLIC_DIR: '',
    DATABASE_WEB_URL: '',
    // The framework neither reports its use nor asks the registry for a newer version.
    ASTRO_TELEMETRY_DISABLED: '1',
    ASTRO_DISABLE_UPDATE_CHECK: 'true',
    // The framework's development server adds no route handler while VITEST is set
    // (astro/dist/vite-plugin-astro-server/plugin.js), so every page would answer Vite's "Cannot GET".
    // An empty value counts as unset there; vi.unstubAllEnvs gives the runner its value back.
    VITEST: '',
    WEB_ORIGIN,
    ORG_NAME: ORGANISATION,
    APP_ORIGIN,
    ...settings,
  };
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
  const server = await dev({
    root: WEB_ROOT,
    logLevel: 'silent',
    devToolbar: { enabled: false },
    server: { host: '127.0.0.1', port: 0 },
    // Nothing is watched and no dependency is prepared for a browser: the test only asks for pages.
    vite: { server: { watch: null }, optimizeDeps: { noDiscovery: true } },
  });
  return {
    origin: `http://127.0.0.1:${String(server.address.port)}`,
    stop: () => server.stop(),
  };
}

interface Visit {
  status: number;
  html: string;
  head: string;
  main: string;
}

/** A page of `site` as a visitor whose browser asks for English receives it. */
async function visit(site: RunningSite, path: string): Promise<Visit> {
  const response = await fetch(new URL(path, site.origin), {
    headers: { 'accept-language': 'en' },
    redirect: 'manual',
  });
  const html = await response.text();
  expect(response.headers.get('content-type') ?? '').toMatch(/^text\/html/);
  return { status: response.status, html, head: only(html, 'head'), main: only(html, 'main') };
}

/** The anchors of a page that lead to `address`. */
function linksTo(html: string, address: string): Map<string, string>[] {
  return startTags(html, 'a').filter((anchor) => anchor.get('href') === address);
}

/** The bar's apply pill of the frame (src/components/SiteHeader.astro marks it `data-bar-apply`). */
function pills(html: string): Map<string, string>[] {
  return startTags(html, 'a').filter((anchor) => anchor.has('data-bar-apply'));
}

/** The elements that carry the hero's apply anchor (decision 5). */
function applyAnchors(html: string): Map<string, string>[] {
  const found: Map<string, string>[] = [];
  for (const match of html.matchAll(
    /<([a-z][a-z0-9-]*)(?=[\s>/])[^>]*\bdata-apply-anchor\b[^>]*>/gi,
  )) {
    const name = match[1];
    if (name !== undefined) found.push(...startTags(match[0], name));
  }
  return found;
}

const DEFAULT_SEASON = {
  state: SEASON.state ?? 'registration_open',
  featured: true,
  startsOn: SEASON.startsOn ?? null,
  endsOn: SEASON.endsOn ?? null,
  hero: null as string | null,
};

type SeasonChange = Partial<typeof DEFAULT_SEASON>;

let database: MigratedDatabase;

/**
 * Sets the seeded season's state, feature, days and hero picture. The guard of the table refuses a change
 * outside a context, and a state moves one step at a time; the superuser sets the guard and the history
 * aside for this one transaction, as no service role could.
 */
async function changeSeason(change: SeasonChange): Promise<void> {
  const wanted = { ...DEFAULT_SEASON, ...change };
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('alter table season disable trigger season_guard');
    await client.query('alter table season disable trigger season_after_state');
    await client.query(
      `update season set state = $2, featured = $3, starts_on = $4, ends_on = $5, hero_asset_id = $6
        where id = $1`,
      [SEASON.id, wanted.state, wanted.featured, wanted.startsOn, wanted.endsOn, wanted.hero],
    );
    await client.query('alter table season enable always trigger season_guard');
    await client.query('alter table season enable always trigger season_after_state');
    await client.query('commit');
  });
}

/** A hex name of a published copy, distinct for each `seed`. */
function copyName(seed: number, format: 'avif' | 'webp'): string {
  return `${seed.toString(16).padStart(32, 'c')}.${format}`;
}

/** A generated picture's variants: the phone budget of decision 15 is 120 000 bytes. */
const HERO_VARIANTS = [
  { format: 'avif', width: 320, height: 213, bytes: 30_000, public_name: copyName(1, 'avif') },
  { format: 'avif', width: 640, height: 427, bytes: 90_000, public_name: copyName(2, 'avif') },
  { format: 'avif', width: 960, height: 640, bytes: 125_000, public_name: copyName(3, 'avif') },
  { format: 'avif', width: 1290, height: 860, bytes: 240_000, public_name: copyName(4, 'avif') },
  { format: 'webp', width: 640, height: 427, bytes: 110_000, public_name: copyName(5, 'webp') },
  { format: 'webp', width: 1290, height: 860, bytes: 300_000, public_name: copyName(6, 'webp') },
] as const;

/** A published picture with `HERO_VARIANTS`; no file is written, the page names the copies only. */
async function insertPicture(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                                processed_at, visibility, published_at)
       values ('image', 'image/png', $1, 4096, 1290, 860, 'ready', $2::jsonb, now(), 'public', now())
       returning id`,
      ['d'.repeat(64), JSON.stringify(HERO_VARIANTS)],
    );
    const id = inserted.rows[0]?.id;
    if (id === undefined) throw new Error('The picture was not inserted');
    return id;
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The site on the seeded database.
// ---------------------------------------------------------------------------------------------------------

describe('the home page on the seeded database, read as web_ro', () => {
  let site: RunningSite;

  beforeAll(async () => {
    site = await startSite({ DATABASE_WEB_URL: database.urls.web });
    // The first request compiles the page and its styles.
    await (await fetch(new URL('/', site.origin))).text();
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await site.stop();
    vi.unstubAllEnvs();
  }, LONG_TIMEOUT);

  afterEach(async () => {
    await changeSeason({});
  }, LONG_TIMEOUT);

  test(
    "17: / draws the seeded season's words, the apply action to APP_ORIGIN + /apply/summer-camps-2027, the facts with the seeded costs, the steps and the questions",
    async () => {
      if (WORDS === undefined) throw new Error('The seed has no words for the state of its season');
      const page = await visit(site, '/');
      expect(page.status).toBe(200);
      const text = textOf(page.main);

      // The hero: the season's name above its one headline, which is the season's words for its state.
      expect(textOf(only(page.main, 'h1'))).toBe(WORDS.headline['en']);
      expect(inners(page.html, 'h1')).toHaveLength(1);
      expect(text).toContain(SEASON.name['en']);
      expect(text.indexOf(SEASON.name['en'] ?? '')).toBeLessThan(
        text.indexOf(WORDS.headline['en'] ?? ''),
      );
      expect(text).toContain(WORDS.sentence?.['en']);
      // With a featured season the hero block's own words give way to the season's (decision 5).
      expect(text).not.toContain('A summer that stays with you.');

      // The main action leads to the season's apply address, and it is the one anchor of the bar's pill.
      const anchors = applyAnchors(page.main);
      expect(anchors).toHaveLength(1);
      expect(anchors[0]?.get('href')).toBe(APPLY);
      expect(linksTo(page.main, APPLY).length).toBeGreaterThanOrEqual(1);

      // The facts: the block's items, and the contribution of every region (no region is detected from
      // a browser that asks for English alone), as the season's costs give them.
      for (const value of ['Five villages', 'Anyone over 16', 'Eight to twelve people']) {
        expect(text).toContain(value);
      }
      const money = (minor: number, currency: string): string =>
        new Intl.NumberFormat('en', { style: 'currency', currency }).format(minor / 100);
      expect(text).toContain(money(30000, 'USD'));
      expect(text).toContain(money(10000, 'EUR'));
      expect(text).toContain('A voluntary contribution');

      // The steps and the questions of the seeded page.
      for (const words of [
        'How it works',
        'One form, in about ten minutes.',
        'Hear back',
        'A coordinator writes to you.',
        'Questions',
        'Do I need to speak Romanian?',
        'Where do we sleep?',
        'With families of the village, two to a room.',
      ]) {
        expect(text).toContain(words);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '18: the frame shows the apply pill on another page while the featured season is in registration_open, and in no other state',
    async () => {
      const open = await visit(site, '/no-such-page');
      expect(open.status).toBe(404);
      const shown = pills(open.html);
      expect(shown.length).toBeGreaterThanOrEqual(1);
      expect(shown.every((pill) => pill.get('href') === APPLY)).toBe(true);

      for (const state of ['announced', 'preparation', 'in_mission', 'thanks'] as const) {
        await changeSeason({ state });
        const page = await visit(site, '/no-such-page');
        expect(page.status, state).toBe(404);
        expect(pills(page.html), state).toEqual([]);
        expect(page.html, state).not.toContain(`/apply/${SEASON.slug}`);
      }

      // No featured season: no pill either.
      await changeSeason({ featured: false });
      const none = await visit(site, '/no-such-page');
      expect(pills(none.html)).toEqual([]);
      expect(none.html).not.toContain(`/apply/${SEASON.slug}`);
    },
    LONG_TIMEOUT,
  );

  test(
    "18: a read of the season that fails in the frame gives no pill and one log line with the name and the code; on / it answers 500 with the error page, and no line holds the driver's message",
    async () => {
      const t = translator('en');
      // The server refuses web_ro's read of the seasons, and only that read: the pages stay readable.
      await withClient(database.urls.admin, (client) =>
        client.query('revoke select on season_public from web_ro'),
      );
      try {
        const frame = captureLog();
        const other = await visit(site, '/no-such-page');
        expect(other.status).toBe(404);
        expect(pills(other.html)).toEqual([]);
        expect(other.html).not.toContain(`/apply/${SEASON.slug}`);
        expect(frame.lines).toHaveLength(1);
        expect(frame.lines[0]).toMatchObject({ level: 'error', code: '42501' });
        expect(typeof frame.lines[0]?.['error']).toBe('string');
        expect(frame.lines[0]?.['error']).not.toBe('');
        vi.restoreAllMocks();

        const home = captureLog();
        const page = await visit(site, '/');
        expect(page.status).toBe(500);
        expect(textOf(only(page.head, 'title'))).toContain(t('error.server.title'));
        expect(page.html).not.toContain(`/apply/${SEASON.slug}`);
        expect(home.lines.length).toBeGreaterThanOrEqual(1);
        expect(home.lines.some((line) => line['code'] === '42501')).toBe(true);
        const everything = [...home.written, ...frame.written].join('\n');
        expect(everything).not.toMatch(/permission denied/i);
        expect(everything).not.toContain('season_public');
        expect(page.html).not.toMatch(/permission denied/i);
      } finally {
        vi.restoreAllMocks();
        await withClient(database.urls.admin, (client) =>
          client.query('grant select on season_public to web_ro'),
        );
      }

      // With the right given back, the frame shows the pill again.
      expect(pills((await visit(site, '/no-such-page')).html).length).toBeGreaterThanOrEqual(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '22: the head of / holds the Event JSON-LD while a season is featured with a start day, and no image preload while the hero has no picture',
    async () => {
      const page = await visit(site, '/');
      expect(page.status).toBe(200);
      expect(imagePreloads(page.head)).toEqual([]);

      const found = events(page.head);
      expect(found).toHaveLength(1);
      const [event] = found;
      expect(event).toMatchObject({ name: SEASON.name['en'], endDate: SEASON.endsOn });
      expect(String(event?.['eventStatus'])).toMatch(/EventScheduled$/);
      expect(String(event?.['eventAttendanceMode'])).toMatch(/OfflineEventAttendanceMode$/);
      expect(event?.['organizer']).toMatchObject({ name: ORGANISATION });
      const organizer = event?.['organizer'];
      const organizerUrl =
        typeof organizer === 'object' && organizer !== null && 'url' in organizer
          ? String(organizer.url)
          : '';
      expect(new URL(organizerUrl).origin).toBe(WEB_ORIGIN);
      expect(new URL(String(event?.['url'])).origin).toBe(WEB_ORIGIN);
      // The start instant: 10:00 in Bucharest on 2 August, the seed leaving the start hour null.
      expect(new Date(String(event?.['startDate'])).toISOString()).toBe('2027-08-02T07:00:00.000Z');
      // The season holds no public place.
      expect(event).not.toHaveProperty('location');
      // The organisation's own data stays beside it.
      expect(structuredData(page.head).some((item) => item['@type'] === 'Organization')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    "22: the head of / preloads the phone poster when the season's hero has a picture: its AVIF variants within 120 000 bytes",
    async () => {
      const picture = await insertPicture();
      await changeSeason({ hero: picture });

      const page = await visit(site, '/');
      expect(page.status).toBe(200);
      const preloads = imagePreloads(page.head);
      expect(preloads).toHaveLength(1);
      const [preload] = preloads;
      expect(preload?.get('type')).toBe('image/avif');
      expect(preload?.get('fetchpriority')).toBe('high');
      // The phone source's media query: a wide screen does not fetch a copy it never draws (ruling 4).
      expect(preload?.get('media')).toBe(PHONE_MEDIA);
      expect(preload?.get('imagesizes') ?? '').not.toBe('');
      const sources = preload?.get('imagesrcset') ?? '';
      expect(sources).toContain(copyName(1, 'avif'));
      expect(sources).toContain(copyName(2, 'avif'));
      // Above the budget, or not AVIF: never preloaded on a phone.
      expect(sources).not.toContain(copyName(3, 'avif'));
      expect(sources).not.toContain(copyName(4, 'avif'));
      expect(sources).not.toContain('.webp');
      expect(events(page.head)).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '22: the head of / holds neither the Event nor a preload with no featured season',
    async () => {
      await changeSeason({ featured: false });
      const unfeatured = await visit(site, '/');
      expect(unfeatured.status).toBe(200);
      expect(events(unfeatured.head)).toEqual([]);
      expect(imagePreloads(unfeatured.head)).toEqual([]);
      // The organisation's data is still there: only the event is left out.
      expect(structuredData(unfeatured.head).some((item) => item['@type'] === 'Organization')).toBe(
        true,
      );

      // A featured season without a start day is not drawn here: the database refuses it, since a
      // featured season is in a public state (season_featured_public) and a season in a public state has
      // its start and end days (season_public_dates, migration 0016), and a check stays on while the
      // triggers are off.
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The site without a database.
// ---------------------------------------------------------------------------------------------------------

describe('the home page without DATABASE_WEB_URL', () => {
  let site: RunningSite;

  beforeAll(async () => {
    site = await startSite({ DATABASE_WEB_URL: '' });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await site.stop();
    vi.unstubAllEnvs();
  }, LONG_TIMEOUT);

  test(
    'the bar, its menu and the footer each lead to the sign-in: the portal at APP_ORIGIN + /home',
    async () => {
      const page = await visit(site, '/');
      // The owner, 2026-12-14: the control panel had no way in from the public site.
      const signIns = startTags(page.html, 'a').filter((anchor) => anchor.has('data-sign-in'));
      expect(signIns.map((anchor) => anchor.get('href'))).toEqual([
        `${APP_ORIGIN}/home`,
        `${APP_ORIGIN}/home`,
        `${APP_ORIGIN}/home`,
      ]);
      expect(linksTo(only(page.html, 'footer'), `${APP_ORIGIN}/home`)).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '19: / answers 200 with the evergreen default hero and nothing else',
    async () => {
      const page = await visit(site, '/');
      expect(page.status).toBe(200);

      // The evergreen headline is the organisation's name, with no sentence, no action and no picture.
      expect(inners(page.html, 'h1')).toHaveLength(1);
      expect(textOf(only(page.main, 'h1'))).toBe(ORGANISATION);
      expect(applyAnchors(page.html)).toEqual([]);
      expect(pills(page.html)).toEqual([]);
      expect(startTags(page.main, 'img')).toEqual([]);
      expect(startTags(page.main, 'picture')).toEqual([]);
      // After the hero only Prepare, which is layout and not a block: its cards follow the pages that
      // exist (docs/slices/P1-06.md, decision 17), and P1-07, P1-08 and P1-S2 add /rules, /resources and
      // /calendar (each names "the home page's Prepare card" as P1-06's). No facts, no story, no final call.
      const t = translator('en');
      expect(startTags(page.main, 'a').map((tag) => tag.get('href'))).toEqual([
        '/resources',
        '/rules',
        '/calendar',
      ]);
      expect(inners(page.main, 'h2').map(textOf)).toEqual([t('home.prepare.heading')]);
      expect(startTags(page.main, 'details')).toEqual([]);
      expect(textOf(page.main)).toBe(
        [
          ORGANISATION,
          t('home.prepare.heading'),
          t('nav.resources'),
          t('home.prepare.resources'),
          t('nav.rules'),
          t('home.prepare.rules'),
          t('nav.calendar'),
          t('home.prepare.calendar'),
        ].join(' '),
      );
      // No season and no picture: neither event data nor a preload.
      expect(events(page.head)).toEqual([]);
      expect(imagePreloads(page.head)).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
