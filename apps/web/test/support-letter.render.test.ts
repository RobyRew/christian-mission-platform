/**
 * The support letter (docs/slices/P1-07.md, acceptance test 26 and rulings 19 to 23), drawn through Astro's
 * container API on Donate, the page that was Get involved: one line under "Help without money" that leads to the
 * letter on Get ready (docs/slices/P1-22.md, 3.14), and nothing without one. The letter is the first public
 * resource, by position, of kind `support_letter` tagged with the featured season. Beside it, its place among the
 * materials of Get ready, and the answer of the address a link leads to.
 *
 * The page's readers are replaced: `publicResources` gives the invented resources of each test,
 * `pageContent` the page's own revision, and the featured season is handed in through the locals, as
 * `featuredFor` keeps it. Words are read from `@platform/i18n` by key, never copied here.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PageKey } from '@platform/content/blocks';
import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import { directoryStore } from '@platform/media/store';
import type { PublicResource } from '@platform/resources/listing';
import type { PublicSeason } from '@platform/season/public';

import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import type * as EventsModule from '../src/events.ts';
import { GET } from '../src/pages/files/[name].ts';
import GetInvolvedPage from '../src/pages/get-involved.astro';
import ReadyPage from '../src/pages/rules.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ResourcesModule from '../src/resources.ts';
import { publicResources, ResourceReadError, supportLetter } from '../src/resources.ts';
import type * as SeasonModule from '../src/season.ts';
import { testLocals } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});

vi.mock('../src/resources.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ResourcesModule>();
  return { ...original, publicResources: vi.fn(() => Promise.resolve([])) };
});

// Get ready reads the dates too; these tests draw it without any.
vi.mock('../src/season.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SeasonModule>();
  return { ...original, publicSeasons: () => Promise.resolve([]) };
});
vi.mock('../src/events.ts', async (importOriginal) => {
  const original = await importOriginal<typeof EventsModule>();
  return { ...original, publicEvents: () => Promise.resolve([]) };
});

vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn(() => Promise.resolve(null)) };
});

// ---------------------------------------------------------------------------------------------------------
// Invented pages, seasons and letters
// ---------------------------------------------------------------------------------------------------------

type Tag = PublicResource['seasons'][number];
type Item = PublicResource['items'][number];
type PdfItem = Extract<Item, { type: 'pdf' }>;

const CURRENT: Tag = {
  slug: 'example-camps-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027' },
  startsOn: '2027-07-05',
  archived: false,
};
const PAST: Tag = {
  slug: 'example-camps-2025',
  name: { en: 'Example Camps 2025' },
  startsOn: '2025-07-07',
  archived: true,
};

/** The season of the tag `tag` as the public site reads it, featured. */
function featured(tag: Tag): PublicSeason {
  return {
    id: '00000000-0000-4000-8000-0000000000aa',
    slug: tag.slug,
    name: tag.name,
    place: null,
    kind: 'mission',
    state: 'announced',
    featured: true,
    timeZone: 'Europe/Chisinau',
    registrationOpensOn: null,
    registrationClosesOn: null,
    trainingDay: null,
    startsOn: null,
    endsOn: null,
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    startsAt: null,
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
  };
}

/** The address of a published file: 32 hexadecimal characters and the extension, as the public store names it. */
function fileOf(digit: string): string {
  return `/files/${digit.repeat(32)}.pdf`;
}

const PDF_EN: PdfItem = { locale: 'en', type: 'pdf', href: fileOf('a'), bytes: 48_000 };
const PDF_RO: PdfItem = { locale: 'ro', type: 'pdf', href: fileOf('b'), bytes: 1_500_000 };
const PDF_ES: PdfItem = { locale: 'es', type: 'pdf', href: fileOf('c'), bytes: 230_400 };

let made = 0;

/** A resource of its own id, a support letter of the current season unless `fields` says otherwise. */
function letter(fields: Partial<PublicResource> = {}): PublicResource {
  made += 1;
  return {
    id: `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
    kind: 'support_letter',
    title: { en: 'Example letter to a sponsor' },
    description: null,
    position: 1,
    seasons: [CURRENT],
    items: [PDF_EN],
    ...fields,
  };
}

const PUBLISHED_AT = new Date('2026-11-30T10:00:00Z');

const PAGES: Partial<Record<PageKey, PublishedPage>> = {
  'get-involved': {
    key: 'get-involved',
    publishedAt: PUBLISHED_AT,
    blocks: [
      { key: 'brich000001', type: 'rich_text', body: { en: 'An invented way to take part.' } },
    ],
    skipped: [],
    images: new Map(),
  },
};

// ---------------------------------------------------------------------------------------------------------
// A small reader of the markup
// ---------------------------------------------------------------------------------------------------------

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function unescapeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g, (whole, hex, dec, name) => {
    if (typeof hex === 'string') return String.fromCodePoint(Number.parseInt(hex, 16));
    if (typeof dec === 'string') return String.fromCodePoint(Number.parseInt(dec, 10));
    return typeof name === 'string' ? (NAMED[name] ?? whole) : whole;
  });
}

const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attributesOf(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    const [, name, double, single, bare] = match;
    if (name === undefined) continue;
    found.set(name.toLowerCase(), unescapeEntities(double ?? single ?? bare ?? ''));
  }
  return found;
}

/** The text of a piece of markup: its tags dropped, its entities read, its spaces folded. */
function textOf(markup: string): string {
  return folded(unescapeEntities(markup.replace(/<[^>]*>/g, ' ')));
}

/** `text` with each run of spaces as one, the narrow space `Intl` writes before a unit included. */
function folded(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

interface Element {
  attributes: Map<string, string>;
  inner: string;
  text: string;
}

/** Every element `tag` of `markup` that holds no element of its own tag, in the order of the markup. */
function elements(markup: string, tag: string): Element[] {
  const pattern = new RegExp(`<${tag}\\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\\s\\S]*?)</${tag}>`, 'g');
  return [...markup.matchAll(pattern)].map((match) => ({
    attributes: attributesOf(match[1] ?? ''),
    inner: match[2] ?? '',
    text: textOf(match[2] ?? ''),
  }));
}

// ---------------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------------

interface PageOptions {
  locale?: Locale;
  season?: Tag | null;
  state?: PublicSeason['state'];
}

/** Donate with the readers giving `resources`, and the season of `season` featured. */
async function renderPage(
  resources: PublicResource[],
  options: PageOptions = {},
): Promise<{ status: number; markup: string }> {
  vi.mocked(publicResources).mockResolvedValue(resources);
  return renderAsRead(options);
}

/** Donate with the readers as the test left them. */
async function renderAsRead(
  options: PageOptions = {},
): Promise<{ status: number; markup: string }> {
  const { locale = 'en', season = CURRENT, state = 'announced' } = options;
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(GetInvolvedPage, {
    locals: {
      ...testLocals(locale, { path: '/get-involved' }),
      featured: Promise.resolve(season === null ? null : { ...featured(season), state }),
    },
    request: new Request('https://www.example.org/get-involved'),
  });
  return { status: response.status, markup: await response.text() };
}

/** Get ready with the readers as the test left them, the current season featured. */
async function renderReady(locale: Locale, query: string): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ReadyPage, {
    locals: {
      ...testLocals(locale, { path: '/rules' }),
      featured: Promise.resolve(featured(CURRENT)),
    },
    request: new Request(`https://www.example.org/rules${query}`),
  });
}

/** The lines of the page that lead to the letter. */
function letterRows(markup: string): Element[] {
  return elements(markup, 'a').filter((link) => link.attributes.get('href') === '/rules#letter');
}

/** Nothing of a letter in `markup`: neither its words nor a link to a file. */
function expectNoLetter(markup: string, locale: Locale = 'en'): void {
  const t = translator(locale);
  expect(letterRows(markup)).toEqual([]);
  expect(textOf(markup)).not.toContain(t('getInvolved.letter.title'));
  expect(textOf(markup)).not.toContain(t('getInvolved.letter.text'));
  expect(markup).not.toContain('href="/files/');
}

beforeEach(() => {
  vi.mocked(publicResources).mockReset().mockResolvedValue([]);
  vi.mocked(pageContent)
    .mockReset()
    .mockImplementation((key) => Promise.resolve(PAGES[key] ?? null));
});

// ---------------------------------------------------------------------------------------------------------
// Test 26
// ---------------------------------------------------------------------------------------------------------

describe('test 26: the support letter on Donate', () => {
  test.each(LOCALES)(
    'one line in %s, with its words, to the letter on Get ready',
    async (locale) => {
      const t = translator(locale);
      const { status, markup } = await renderPage([letter({ items: [PDF_ES, PDF_RO, PDF_EN] })], {
        locale,
      });
      expect(status).toBe(200);
      expect(letterRows(markup)).toHaveLength(1);
      const [row] = letterRows(markup);
      expect(row?.text).toContain(t('getInvolved.letter.title'));
      expect(row?.text).toContain(t('getInvolved.letter.text'));
      // The files themselves are offered where the letter is, once.
      expect(markup).not.toContain('href="/files/');
    },
  );

  test('stands last under "Help without money", after the place', async () => {
    const { markup } = await renderPage([letter()]);
    const hrefs = elements(markup, 'a').map((link) => link.attributes.get('href'));
    expect(hrefs[hrefs.indexOf('/rules#letter') - 1]).toBe('/about?subject=place#write');
  });

  test('does not show once the mission is over: nobody asks for support then', async () => {
    expectNoLetter((await renderPage([letter()], { state: 'thanks' })).markup);
  });

  test('a letter whose every address the site refuses as a link is none', async () => {
    const refused: Item = { locale: 'en', type: 'link', href: 'javascript:alert(1)' };
    const beside = await renderPage([letter({ items: [refused, PDF_RO] })]);
    expect(letterRows(beside.markup)).toHaveLength(1);

    const alone = await renderPage([letter({ items: [refused] })]);
    expect(alone.status).toBe(200);
    expectNoLetter(alone.markup);
    expect(alone.markup).not.toContain('javascript:');
  });

  test('a letter tagged with another season does not show', async () => {
    const { status, markup } = await renderPage([
      letter({ seasons: [PAST] }),
      letter({ seasons: [], position: 2 }),
    ]);
    expect(status).toBe(200);
    expectNoLetter(markup);
  });

  // The line leads to one place whatever letter stands there: which one it is, is the reader's choice.
  test('is the letter of the featured season, among the others', () => {
    const given = letter({ seasons: [CURRENT], items: [PDF_RO], position: 2 });
    const past = letter({ seasons: [PAST], items: [PDF_ES] });
    expect(supportLetter([past, given], CURRENT.slug)?.id).toBe(given.id);
    const both = letter({ seasons: [PAST, CURRENT] });
    expect(supportLetter([both], CURRENT.slug)?.id).toBe(both.id);
  });

  test('of two letters of the season, the first by position, wherever it was read', () => {
    const first = letter({ position: 3, items: [PDF_RO] });
    const second = letter({ position: 12, items: [PDF_ES] });
    expect(supportLetter([first, second], CURRENT.slug)?.id).toBe(first.id);
    expect(supportLetter([second, first], CURRENT.slug)?.id).toBe(first.id);
  });

  test('a letter without an item to open does not hide the next one (ruling 23)', async () => {
    const given = letter({ position: 2, items: [PDF_RO] });
    const empty = letter({ position: 1, items: [] });
    expect(supportLetter([empty, given], CURRENT.slug)?.id).toBe(given.id);
    expect(letterRows((await renderPage([empty, given])).markup)).toHaveLength(1);
  });

  test('a resource of another kind of the season is no letter', async () => {
    const kinds = ['lesson', 'song', 'planning', 'game'] as const;
    const { markup } = await renderPage(kinds.map((kind) => letter({ kind })));
    expectNoLetter(markup);
  });

  test.each(LOCALES)('nothing shows in %s without a letter', async (locale) => {
    const { status, markup } = await renderPage([], { locale });
    expect(status).toBe(200);
    expectNoLetter(markup, locale);
  });

  test('nothing shows without a featured season, or for a letter without items', async () => {
    expectNoLetter((await renderPage([letter()], { season: null })).markup);
    expectNoLetter((await renderPage([letter({ items: [] })])).markup);
  });

  test('nothing shows on the page being written, which has no revision of its own', async () => {
    vi.mocked(pageContent).mockImplementation((key) =>
      Promise.resolve(key === 'get-involved' ? null : (PAGES[key] ?? null)),
    );
    const { status, markup } = await renderPage([letter()]);
    expect(status).toBe(200);
    expect(textOf(markup)).toContain(translator('en')('pages.empty.text'));
    expectNoLetter(markup);
  });

  test('the resources are read once', async () => {
    await renderPage([letter()]);
    expect(publicResources).toHaveBeenCalledTimes(1);
  });

  test('a letter’s file is answered as an attachment', async () => {
    const { href } = PDF_EN;
    expect(href).toMatch(/^\/files\/[^/]+\.pdf$/);
    const name = href.slice('/files/'.length);
    const publicDir = await mkdtemp(join(tmpdir(), 'support-letter-'));
    try {
      await directoryStore(publicDir).put(
        name,
        new TextEncoder().encode('%PDF-1.4 example'),
        'application/pdf',
      );
      const context = { params: { name }, locals: { settings: { publicDir } } };
      const response = await GET(context as unknown as Parameters<typeof GET>[0]);
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('application/pdf');
      expect(response.headers.get('Content-Disposition')).toMatch(/^attachment\b/);
      await response.body?.cancel();
    } finally {
      await rm(publicDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Rulings 19 and 20: a failed reading, and the list of the resources
// ---------------------------------------------------------------------------------------------------------

describe('ruling 20: a failed reading', () => {
  // docs/slices/P1-22.md, 3.1, "One part failed": the letter is one line of a page whose purpose is the button.
  test('of the resources leaves out the line of the letter, and the rest stands', async () => {
    vi.mocked(publicResources).mockRejectedValue(new ResourceReadError('ECONNREFUSED'));
    const { status, markup } = await renderAsRead();
    expect(status).toBe(200);
    expect(textOf(markup)).toContain('An invented way to take part.');
    expect(textOf(markup)).toContain(translator('en')('getInvolved.place.name'));
    expectNoLetter(markup);
  });

  test('of the page answers the error page with status 500', async () => {
    vi.mocked(publicResources).mockResolvedValue([letter()]);
    vi.mocked(pageContent).mockRejectedValue(new ContentReadError('get-involved', 'ECONNREFUSED'));
    const { status, markup } = await renderAsRead();
    expect(status).toBe(500);
    expect(textOf(markup)).toContain(translator('en')('error.server.title'));
    expect(textOf(markup)).not.toContain('An invented way to take part.');
    expectNoLetter(markup);
  });
});

// The page `/resources` drew the letter as the last row of its list. Since docs/slices/P1-22.md, 3.14, the letter of the
// season has a part of its own on Get ready and is no row there; the letter of another season is one.
describe('ruling 19: the support letter on Get ready', () => {
  test.each(LOCALES)(
    'is its own part and no material, and another season’s is the last row with a chip, in %s',
    async (locale) => {
      const t = translator(locale);
      vi.mocked(publicResources).mockResolvedValue([
        letter(),
        letter({ seasons: [PAST], title: { en: 'Example letter of an older season' } }),
        letter({ kind: 'game', seasons: [PAST], title: { en: 'Hide the lantern' } }),
      ]);
      const markup = await renderReady(locale, `?season=${PAST.slug}&kind=all`);
      expect(markup).toContain('id="letter"');
      const cards = elements(markup, 'article').map((card) => card.text);
      expect(cards).toHaveLength(2);
      expect(cards.at(-1)).toContain('Example letter of an older season');
      const [chip] = elements(markup, 'a').filter(
        (link) =>
          link.attributes.get('href') ===
          `/rules?season=${PAST.slug}&kind=support_letter#materials`,
      );
      expect(chip?.text).toBe(t('resources.public.kind.support_letter'));
    },
  );
});

describe('ruling 21: the words of the letter', () => {
  test('its name and its sentence are two texts of their own in each language', () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const words = [t('getInvolved.letter.title'), t('getInvolved.letter.text')];
      expect(new Set(words).size, locale).toBe(2);
      for (const word of words) expect(word, locale).not.toContain('getInvolved.');
    }
  });
});
