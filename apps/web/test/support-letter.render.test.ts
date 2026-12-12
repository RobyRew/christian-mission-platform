/**
 * The support letter (docs/slices/P1-07.md, acceptance test 26 and rulings 19 to 23), drawn through Astro's
 * container API on the page Get involved: the first public resource, by position, of kind `support_letter`
 * tagged with the featured season, one link per item with the page's language first, and nothing without
 * one. Beside it, its place in the list of `/resources`, and the answer of the address a link leads to.
 *
 * The page's readers are replaced: `publicResources` gives the invented resources of each test,
 * `pageContent` the page's own revision and the Rules page, and the featured season is handed in through the
 * locals, as `featuredFor` keeps it. Words are read from `@platform/i18n` by key, never copied here.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PageKey } from '@platform/content/blocks';
import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALE_NAMES, LOCALES, translator } from '@platform/i18n';
import { directoryStore } from '@platform/media/store';
import { type PublicResource, sizeLabel } from '@platform/resources/listing';
import type { PublicSeason } from '@platform/season/public';

import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import { GET } from '../src/pages/files/[name].ts';
import GetInvolvedPage from '../src/pages/get-involved.astro';
import ResourcesPage from '../src/pages/resources.astro';
import type * as ResourcesModule from '../src/resources.ts';
import { publicResources, ResourceReadError } from '../src/resources.ts';
import { testLocals } from './support/locals.ts';

vi.mock('../src/resources.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ResourcesModule>();
  return { ...original, publicResources: vi.fn(() => Promise.resolve([])) };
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
  rules: {
    key: 'rules',
    publishedAt: PUBLISHED_AT,
    blocks: [
      {
        key: 'bcards00001',
        type: 'rule_cards',
        cards: [
          {
            tone: 'bring',
            title: { en: 'For the night' },
            items: [{ key: 'ilantern001', text: { en: 'An invented lantern' } }],
          },
        ],
      },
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

/** Get involved with the readers giving `resources`, and the season of `season` featured. */
async function renderPage(
  resources: PublicResource[],
  options: { locale?: Locale; season?: Tag | null } = {},
): Promise<{ status: number; markup: string }> {
  vi.mocked(publicResources).mockResolvedValue(resources);
  return renderAsRead(options);
}

/** Get involved with the readers as the test left them. */
async function renderAsRead(
  options: { locale?: Locale; season?: Tag | null } = {},
): Promise<{ status: number; markup: string }> {
  const { locale = 'en', season = CURRENT } = options;
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(GetInvolvedPage, {
    locals: {
      ...testLocals(locale, { path: '/get-involved' }),
      featured: Promise.resolve(season === null ? null : featured(season)),
    },
    request: new Request('https://www.example.org/get-involved'),
  });
  return { status: response.status, markup: await response.text() };
}

/** The list of `/resources` with the readers as the test left them, the current season featured. */
async function renderResources(locale: Locale): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ResourcesPage, {
    locals: {
      ...testLocals(locale, { path: '/resources' }),
      featured: Promise.resolve(featured(CURRENT)),
    },
    request: new Request('https://www.example.org/resources'),
  });
}

/** The section of the support letter: the one whose heading is the letter's; null without one. */
function letterSection(markup: string, locale: Locale = 'en'): Element | null {
  const title = translator(locale)('getInvolved.letter.title');
  const found = elements(markup, 'section').filter((section) =>
    elements(section.inner, 'h2').some((heading) => heading.text === title),
  );
  if (found.length > 1) throw new Error('the letter is drawn twice');
  return found[0] ?? null;
}

/** The addresses the letter's section leads to, in order; null when no letter is drawn. */
function letterHrefs(markup: string, locale: Locale = 'en'): string[] | null {
  const section = letterSection(markup, locale);
  if (section === null) return null;
  return elements(section.inner, 'a').map((link) => link.attributes.get('href') ?? '');
}

/** Nothing of a letter in `markup`: neither its words nor a link to a file. */
function expectNoLetter(markup: string, locale: Locale = 'en'): void {
  const t = translator(locale);
  expect(letterSection(markup, locale)).toBeNull();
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

describe('test 26: the support letter on Get involved', () => {
  test.each([
    ['en', ['en', 'ro', 'es']],
    ['ro', ['ro', 'en', 'es']],
    ['es', ['es', 'en', 'ro']],
  ] as const)(
    'one download per language in %s, the page’s language first',
    async (locale, languages) => {
      const t = translator(locale);
      const items = { en: PDF_EN, ro: PDF_RO, es: PDF_ES };
      // Given in an order that is no page's.
      const { status, markup } = await renderPage([letter({ items: [PDF_ES, PDF_RO, PDF_EN] })], {
        locale,
      });
      expect(status).toBe(200);
      const section = letterSection(markup, locale);
      expect(section?.text).toContain(t('getInvolved.letter.text'));
      const links = elements(section?.inner ?? '', 'a');
      expect(links.map((link) => link.attributes.get('href'))).toEqual(
        languages.map((language) => items[language].href),
      );
      languages.forEach((language, index) => {
        const item = items[language];
        // The language's own name, whatever the page's language, and the size as /resources writes it.
        expect(links[index]?.text).toContain(
          t('getInvolved.letter.download', { language: LOCALE_NAMES[language] }),
        );
        expect(links[index]?.text).toContain(folded(sizeLabel(item.bytes, locale)));
      });
    },
  );

  test('a language without a file has no link', async () => {
    const { markup } = await renderPage([letter({ items: [PDF_ES, PDF_RO] })], { locale: 'en' });
    expect(letterHrefs(markup)).toEqual([PDF_RO.href, PDF_ES.href]);
  });

  test('stands under the packing list', async () => {
    const t = translator('en');
    const { markup } = await renderPage([letter()]);
    const headings = elements(markup, 'h2').map((heading) => heading.text);
    const packing = headings.indexOf(t('getInvolved.packing'));
    expect(packing).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf(t('getInvolved.letter.title'))).toBe(packing + 1);
  });

  test('is drawn without a packing list too', async () => {
    vi.mocked(pageContent).mockImplementation((key) =>
      Promise.resolve(key === 'rules' ? null : (PAGES[key] ?? null)),
    );
    const { status, markup } = await renderPage([letter()]);
    expect(status).toBe(200);
    expect(textOf(markup)).not.toContain(translator('en')('getInvolved.packing'));
    expect(letterHrefs(markup)).toEqual([PDF_EN.href]);
  });

  test('a web address is a link as /resources draws one, in its place among the languages', async () => {
    const link: Item = { locale: 'ro', type: 'link', href: 'https://example.org/letter?part=1' };
    const letters = [letter({ items: [PDF_ES, link, PDF_EN] })];
    const { markup } = await renderPage(letters, { locale: 'ro' });
    expect(letterHrefs(markup, 'ro')).toEqual([link.href, PDF_EN.href, PDF_ES.href]);
    const [drawn] = elements(letterSection(markup, 'ro')?.inner ?? '', 'a');

    // The same item on the list of the resources, drawn by the page that sets the form.
    const list = await renderResources('ro');
    const listed = elements(list, 'a').find((one) => one.attributes.get('href') === link.href);
    expect(listed).toBeDefined();
    expect(drawn?.text).toBe(listed?.text);
    for (const name of ['target', 'download', 'hreflang', 'type']) {
      expect([name, drawn?.attributes.get(name)]).toEqual([name, listed?.attributes.get(name)]);
    }
    expect(drawn?.attributes.has('target')).toBe(false);
    expect(drawn?.attributes.has('download')).toBe(false);
  });

  test('a file is downloaded under the name /resources gives it, in each language', async () => {
    const title = { en: 'Example letter to a sponsor', ro: 'Scrisoare exemplu' };
    const letters = [letter({ title, items: [PDF_EN, PDF_RO, PDF_ES] })];
    const { markup } = await renderPage(letters, { locale: 'ro' });
    const namesIn = (page: string): (readonly [string, string | undefined])[] =>
      elements(page, 'a')
        .map(
          (link) => [link.attributes.get('href') ?? '', link.attributes.get('download')] as const,
        )
        .filter(([href]) => href.startsWith('/files/'));

    const drawn = namesIn(letterSection(markup, 'ro')?.inner ?? '');
    expect(drawn.map(([href]) => href)).toEqual([PDF_RO.href, PDF_EN.href, PDF_ES.href]);
    for (const [, name] of drawn) expect(name).toMatch(/\.pdf$/);
    expect(new Map(drawn)).toEqual(new Map(namesIn(await renderResources('ro'))));
  });

  test('an address the site refuses as a link is not drawn, and a letter of that alone is none', async () => {
    const refused: Item = { locale: 'en', type: 'link', href: 'javascript:alert(1)' };
    const beside = await renderPage([letter({ items: [refused, PDF_RO] })]);
    expect(letterHrefs(beside.markup)).toEqual([PDF_RO.href]);
    expect(beside.markup).not.toContain('javascript:');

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

  test('the letter of the featured season shows beside the others', async () => {
    const { markup } = await renderPage([
      letter({ seasons: [PAST], items: [PDF_ES] }),
      letter({ seasons: [CURRENT], items: [PDF_RO], position: 2 }),
    ]);
    expect(letterHrefs(markup)).toEqual([PDF_RO.href]);
  });

  test('a letter tagged with another season too is the featured season’s', async () => {
    const { markup } = await renderPage([letter({ seasons: [PAST, CURRENT] })]);
    expect(letterHrefs(markup)).toEqual([PDF_EN.href]);
  });

  test('of two letters of the season, the first by position, wherever it was read', async () => {
    const first = letter({ position: 3, items: [PDF_RO] });
    const second = letter({ position: 12, items: [PDF_ES] });
    for (const given of [
      [first, second],
      [second, first],
    ]) {
      const { markup } = await renderPage(given);
      expect(letterHrefs(markup)).toEqual([PDF_RO.href]);
    }
  });

  test('a letter without an item to open does not hide the next one (ruling 23)', async () => {
    const { markup } = await renderPage([
      letter({ position: 1, items: [] }),
      letter({ position: 2, items: [PDF_RO] }),
    ]);
    expect(letterHrefs(markup)).toEqual([PDF_RO.href]);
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
    const { markup } = await renderPage([letter()]);
    const [href = ''] = letterHrefs(markup) ?? [];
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

describe('ruling 20: a failed reading answers the error page', () => {
  test.each(['the resources', 'the Rules page'])('with status 500 for %s', async (reading) => {
    if (reading === 'the resources') {
      vi.mocked(publicResources).mockRejectedValue(new ResourceReadError('ECONNREFUSED'));
    } else {
      vi.mocked(publicResources).mockResolvedValue([letter()]);
      vi.mocked(pageContent).mockImplementation((key) =>
        key === 'rules'
          ? Promise.reject(new ContentReadError('rules', 'ECONNREFUSED'))
          : Promise.resolve(PAGES[key] ?? null),
      );
    }
    const { status, markup } = await renderAsRead();
    expect(status).toBe(500);
    expect(textOf(markup)).toContain(translator('en')('error.server.title'));
    expect(textOf(markup)).not.toContain('An invented way to take part.');
    expectNoLetter(markup);
  });
});

describe('ruling 19: the support letter on /resources', () => {
  test.each(LOCALES)(
    'is the last section of the list, under its own kind, in %s',
    async (locale) => {
      const t = translator(locale);
      vi.mocked(publicResources).mockResolvedValue([
        letter(),
        letter({ kind: 'game', title: { en: 'Hide the lantern' } }),
      ]);
      const markup = await renderResources(locale);
      const headings = elements(markup, 'h2').map((heading) => heading.text);
      const games = headings.indexOf(t('resources.public.kind.game'));
      expect(games).toBeGreaterThanOrEqual(0);
      expect(headings.indexOf(t('resources.public.kind.support_letter'))).toBe(games + 1);
      const cards = elements(markup, 'article').map((card) => card.text);
      expect(cards.at(-1)).toContain('Example letter to a sponsor');
      const kinds = elements(markup, 'a').map((link) => link.attributes.get('href') ?? '');
      expect(kinds).toContain(`/resources?season=${CURRENT.slug}&kind=support_letter`);
    },
  );
});

describe('ruling 21: the words of the letter', () => {
  test('its name, its sentence and its link are three texts of their own in each language', () => {
    for (const locale of LOCALES) {
      const t = translator(locale);
      const words = [
        t('getInvolved.letter.title'),
        t('getInvolved.letter.text'),
        t('getInvolved.letter.download', { language: 'Example' }),
      ];
      expect(new Set(words).size, locale).toBe(3);
      expect(words[2], locale).toContain('(Example)');
      for (const word of words) expect(word, locale).not.toContain('getInvolved.');
    }
  });
});
