/**
 * Acceptance test 25 of docs/slices/P1-08.md, drawn through Astro's container API (after the review, ruling
 * 13): the list's sections per kind, a PDF as a link to its public file with its download name and size, a
 * link as stored without a target, the season names in the visitor's language or English with an archived
 * one marked, a description as typed, the active filter marked `aria-current`, and the two empty states.
 * Ruling 12: the page keeps only the resources with an item, so one without draws no card, offers no season
 * and no kind, and is never the default.
 *
 * The page's readers are replaced: `publicResources` gives the invented resources below, `pageContent`
 * gives no page, and the featured season is handed in through the locals, as `featuredFor` keeps it. Words
 * are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { type Locale, translator } from '@platform/i18n';
import type { PublicResource, ResourceFilter } from '@platform/resources/listing';
import type { PublicSeason } from '@platform/season/public';

import ResourceCard from '../src/components/resources/ResourceCard.astro';
import ResourceFilterView from '../src/components/resources/ResourceFilter.astro';
import ResourceSeason from '../src/components/resources/ResourceSeason.astro';
import ResourceList from '../src/components/resources/ResourceList.astro';
import type * as ContentModule from '../src/content.ts';
import ResourcesPage from '../src/pages/resources.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ResourcesModule from '../src/resources.ts';
import { publicResources } from '../src/resources.ts';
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

vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn(() => Promise.resolve(null)) };
});

// ---------------------------------------------------------------------------------------------------------
// Invented resources
// ---------------------------------------------------------------------------------------------------------

const CURRENT = {
  slug: 'example-camps-2027',
  name: { en: 'Example Camps 2027', ro: 'Tabere exemplu 2027' },
  startsOn: '2027-07-05',
  archived: false,
};
const PAST = {
  slug: 'example-camps-2025',
  name: { en: 'Example Camps 2025', ro: 'Tabere exemplu 2025' },
  startsOn: '2025-07-07',
  archived: true,
};
/** A season only a resource without an item carries. */
const LONELY = {
  slug: 'example-autumn-2026',
  name: { en: 'Example Autumn 2026' },
  startsOn: '2026-10-01',
  archived: false,
};

const LESSON: PublicResource = {
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'lesson',
  title: { en: 'The lantern lesson', ro: 'Lecția felinarului' },
  description: { en: 'Read it before {season.start}.\nBring a lantern.\n\nA second paragraph.' },
  position: 1,
  seasons: [CURRENT],
  items: [
    { locale: 'en', type: 'link', href: 'https://example.org/lessons/lantern?part=1' },
    { locale: 'ro', type: 'link', href: 'https://example.org/lessons/felinar' },
  ],
};
const SONG: PublicResource = {
  id: '00000000-0000-4000-8000-000000000002',
  kind: 'song',
  title: { en: 'Morning river song', ro: 'Cântecul râului' },
  description: null,
  position: 1,
  seasons: [CURRENT],
  items: [
    { locale: 'ro', type: 'pdf', href: '/files/a1b2c3.pdf', bytes: 1_500_000 },
    { locale: 'en', type: 'pdf', href: '/files/d4e5f6.pdf', bytes: 2_048 },
  ],
};
const PAST_GAME: PublicResource = {
  id: '00000000-0000-4000-8000-000000000003',
  kind: 'game',
  title: { en: 'Hide the lantern' },
  description: null,
  position: 1,
  seasons: [PAST],
  items: [{ locale: 'en', type: 'link', href: '/rules' }],
};
const UNTAGGED_GAME: PublicResource = {
  id: '00000000-0000-4000-8000-000000000004',
  kind: 'game',
  title: { en: 'Pass the river stone' },
  description: null,
  position: 2,
  seasons: [],
  items: [{ locale: 'en', type: 'link', href: 'https://example.org/games/stone' }],
};
/** Published with no visible item (As built, ruling 6): the page draws nothing of it (ruling 12). */
const EMPTY_PLANNING: PublicResource = {
  id: '00000000-0000-4000-8000-000000000005',
  kind: 'planning',
  title: { en: 'Unseen planning sheet' },
  description: null,
  position: 1,
  seasons: [LONELY],
  items: [],
};

const ALL_RESOURCES = [LESSON, SONG, PAST_GAME, UNTAGGED_GAME];

/** A season as the public site reads it, featured, with the slug and name of `season`. */
function featured(season: { slug: string; name: { en: string; ro?: string } }): PublicSeason {
  return {
    id: '00000000-0000-4000-8000-0000000000aa',
    slug: season.slug,
    name: season.name,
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
  return unescapeEntities(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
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

/** The links of `markup` whose address is `href`. */
function linksTo(markup: string, href: string): Element[] {
  return elements(markup, 'a').filter((link) => link.attributes.get('href') === href);
}

/** The cards drawn: one `article` for each resource. */
function cards(markup: string): Element[] {
  return elements(markup, 'article');
}

/** The card whose title is `title`. */
function cardOf(markup: string, title: string): Element {
  const found = cards(markup).filter((card) => card.text.includes(title));
  if (found.length !== 1) throw new Error(`${String(found.length)} cards hold ${title}`);
  const [card] = found;
  if (card === undefined) throw new Error(`no card holds ${title}`);
  return card;
}

// ---------------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------------

async function renderList(
  resources: readonly PublicResource[],
  filter: ResourceFilter,
  locale: Locale = 'en',
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ResourceList, {
    props: { resources, filter, locale },
    locals: testLocals(locale, { path: '/resources' }),
    partial: true,
  });
}

async function renderFilter(
  resources: readonly PublicResource[],
  filter: ResourceFilter,
  locale: Locale = 'en',
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ResourceFilterView, {
    props: { resources, filter, locale },
    locals: testLocals(locale, { path: '/resources' }),
    partial: true,
  });
}

async function renderSeasons(
  resources: readonly PublicResource[],
  filter: ResourceFilter,
  locale: Locale = 'en',
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ResourceSeason, {
    props: { resources, filter, locale },
    locals: testLocals(locale, { path: '/resources' }),
    partial: true,
  });
}

async function renderCard(resource: PublicResource, locale: Locale = 'en'): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ResourceCard, {
    props: { resource, locale },
    locals: testLocals(locale, { path: '/resources' }),
    partial: true,
  });
}

/** The whole page at `/resources` with `query`, the readers giving `resources` and the featured season. */
async function renderPage(
  resources: PublicResource[],
  season: PublicSeason | null,
  query = '',
): Promise<string> {
  vi.mocked(publicResources).mockResolvedValue(resources);
  const container = await AstroContainer.create();
  const locals = { ...testLocals('en', { path: '/resources' }), featured: Promise.resolve(season) };
  return container.renderToString(ResourcesPage, {
    locals,
    request: new Request(`https://www.example.org/resources${query}`),
  });
}

const t = translator('en');

beforeEach(() => {
  vi.mocked(publicResources).mockResolvedValue([]);
});

// ---------------------------------------------------------------------------------------------------------
// Test 25
// ---------------------------------------------------------------------------------------------------------

describe('test 25: the list', () => {
  test('one section per kind, labelled by its heading, in the order lesson, song, game', async () => {
    const markup = await renderList(ALL_RESOURCES, { season: 'all', kind: 'all' });
    const sections = elements(markup, 'section');
    expect(sections.map((section) => section.attributes.get('aria-labelledby'))).toEqual([
      'resources-lesson',
      'resources-song',
      'resources-game',
    ]);
    const headings = elements(markup, 'h2');
    expect(headings.map((heading) => [heading.attributes.get('id'), heading.text])).toEqual([
      ['resources-lesson', t('resources.public.kind.lesson')],
      ['resources-song', t('resources.public.kind.song')],
      ['resources-game', t('resources.public.kind.game')],
    ]);
    const [lessons, songs, games] = sections;
    expect(cards(lessons?.inner ?? '').map((card) => card.text)).toEqual([
      expect.stringContaining(LESSON.title.en),
    ]);
    expect(cards(songs?.inner ?? '').map((card) => card.text)).toEqual([
      expect.stringContaining(SONG.title.en),
    ]);
    // The two games share their kind's section, by position.
    expect(cards(games?.inner ?? '').map((card) => card.text)).toEqual([
      expect.stringContaining(PAST_GAME.title.en),
      expect.stringContaining(UNTAGGED_GAME.title.en),
    ]);
  });

  test('without a resource: the sentence that nothing is published, and no section', async () => {
    const markup = await renderList([], { season: 'all', kind: 'all' });
    expect(textOf(markup)).toBe(t('resources.public.emptyAll'));
    expect(elements(markup, 'section')).toEqual([]);
    expect(elements(markup, 'a')).toEqual([]);
  });

  test('with nothing under the filter: the sentence and the link to every season', async () => {
    const markup = await renderList(ALL_RESOURCES, { season: 'example-unknown', kind: 'all' });
    expect(textOf(markup)).toContain(t('resources.public.emptySeason'));
    expect(cards(markup)).toEqual([]);
    const links = elements(markup, 'a');
    expect(links.map((link) => [link.attributes.get('href'), link.text])).toEqual([
      ['/resources?season=all', t('resources.public.toAllSeasons')],
    ]);
  });

  test.each(['ro', 'es'] as const)('the empty states in %s', async (locale) => {
    const words = translator(locale);
    expect(textOf(await renderList([], { season: 'all', kind: 'all' }, locale))).toBe(
      words('resources.public.emptyAll'),
    );
    const markup = await renderList(
      ALL_RESOURCES,
      { season: 'example-unknown', kind: 'all' },
      locale,
    );
    expect(textOf(markup)).toContain(words('resources.public.emptySeason'));
    expect(textOf(markup)).toContain(words('resources.public.toAllSeasons'));
  });
});

describe('test 25: a card', () => {
  test('a PDF is a link to its public file with its download name and size', async () => {
    const markup = await renderCard(SONG);
    const [english] = linksTo(markup, '/files/d4e5f6.pdf');
    expect(english?.attributes.get('download')).toBe('Morning river song (EN).pdf');
    expect(english?.attributes.get('type')).toBe('application/pdf');
    expect(english?.attributes.has('target')).toBe(false);
    expect(english?.text).toMatch(/\b2\s?kB\b/);
    expect(english?.text).toContain(t('resources.public.language.en'));

    const [romanian] = linksTo(markup, '/files/a1b2c3.pdf');
    // The title in the item's language.
    expect(romanian?.attributes.get('download')).toBe('Cântecul râului (RO).pdf');
    expect(romanian?.text).toMatch(/1\.5\s?MB/);

    // The visitor's language first, then English, Romanian, Spanish.
    expect(elements(markup, 'a').map((link) => link.attributes.get('href'))).toEqual([
      '/files/d4e5f6.pdf',
      '/files/a1b2c3.pdf',
    ]);
  });

  test('in Romanian, the Romanian PDF first and the size in its format', async () => {
    const markup = await renderCard(SONG, 'ro');
    expect(elements(markup, 'a').map((link) => link.attributes.get('href'))).toEqual([
      '/files/a1b2c3.pdf',
      '/files/d4e5f6.pdf',
    ]);
    expect(linksTo(markup, '/files/a1b2c3.pdf')[0]?.text).toMatch(/1,5\s?MB/);
  });

  test('a link keeps its address as stored, with no target and no download', async () => {
    const markup = await renderCard(LESSON);
    for (const item of LESSON.items) {
      const [link] = linksTo(markup, item.href);
      expect([item.href, link === undefined]).toEqual([item.href, false]);
      expect(link?.attributes.has('target')).toBe(false);
      expect(link?.attributes.has('download')).toBe(false);
      expect(link?.attributes.get('hreflang')).toBe(item.locale);
    }
    expect(linksTo(markup, LESSON.items[0]?.href ?? '')[0]?.text).toContain(
      t('resources.public.language.en'),
    );
  });

  test('one button in the visitor’s language, the others by their codes, each said whole', async () => {
    const links = elements(await renderCard(LESSON, 'ro'), 'a');
    const words = translator('ro');
    expect(links).toHaveLength(2);
    expect(links[0]?.attributes.get('hreflang')).toBe('ro');
    expect(links[0]?.text).toContain(words('resources.public.open'));
    expect(links[1]?.text).toContain('EN');
    expect(links[1]?.text).toContain(
      words('resources.public.openIn', { language: words('resources.public.language.en') }),
    );
  });

  test('without the visitor’s language the button names the one it opens', async () => {
    const markup = await renderCard(UNTAGGED_GAME, 'es');
    const [link] = elements(markup, 'a');
    expect(link?.text).toContain(`${translator('es')('resources.public.open')} · EN`);
    // On a phone the button is its icon, and the code stands under the title.
    expect(markup).toMatch(/sm:hidden[^>]*>\s*EN\s*</);
  });

  test('the seasons of a resource are no pill on it: the season is chosen in one place', async () => {
    expect(await renderCard({ ...PAST_GAME, seasons: [CURRENT, PAST] })).not.toContain(
      CURRENT.name.en,
    );
  });

  test('a description as typed: a {…} kept, a line break as <br>, a blank line between paragraphs', async () => {
    const markup = await renderCard(LESSON);
    const paragraphs = elements(markup, 'p');
    expect(paragraphs.map((paragraph) => paragraph.text)).toEqual([
      'Read it before {season.start}. Bring a lantern.',
      'A second paragraph.',
    ]);
    const [first] = paragraphs;
    expect(first?.inner.match(/<br\s*\/?>/g)).toHaveLength(1);
    expect(first?.inner.replace(/<br\s*\/?>/g, '')).not.toMatch(/</);
  });

  test('a description written as markup stays text', async () => {
    const markup = await renderCard({
      ...LESSON,
      description: { en: '<b>Bold</b> & plain' },
    });
    expect(markup).toContain('&lt;b&gt;Bold&lt;/b&gt;');
    expect(markup).not.toContain('<b>');
  });
});

describe('test 25: the filter', () => {
  /** The links of `markup`: where each leads, whether it is the one in use, and its words. */
  const drawn = (markup: string) =>
    elements(markup, 'a').map((link) => ({
      href: link.attributes.get('href'),
      current: link.attributes.get('aria-current') ?? null,
      text: link.text,
    }));

  test('the kinds as one row of links that keep the season, the one in use aria-current', async () => {
    const markup = await renderFilter(ALL_RESOURCES, { season: CURRENT.slug, kind: 'song' });
    expect(drawn(markup)).toEqual([
      {
        href: `/resources?season=${CURRENT.slug}`,
        current: null,
        text: t('resources.public.allKinds'),
      },
      {
        href: `/resources?season=${CURRENT.slug}&kind=lesson`,
        current: null,
        text: t('resources.public.kind.lesson'),
      },
      {
        href: `/resources?season=${CURRENT.slug}&kind=song`,
        current: 'true',
        text: t('resources.public.kind.song'),
      },
    ]);
    // Told from the others by more than a colour: a mark beside the link in use.
    expect(elements(markup, 'a').map((link) => link.inner.includes('<svg'))).toEqual([
      false,
      false,
      true,
    ]);
  });

  test('the seasons as one control that names the one in use and lists the others, past ones apart', async () => {
    const markup = await renderSeasons(ALL_RESOURCES, { season: CURRENT.slug, kind: 'song' });
    const [summary] = elements(markup, 'summary');
    expect(summary?.text).toContain(CURRENT.name.en);
    expect(drawn(markup)).toEqual([
      { href: '/resources?season=all', current: null, text: t('resources.public.allSeasons') },
      { href: `/resources?season=${CURRENT.slug}`, current: 'true', text: CURRENT.name.en },
      { href: `/resources?season=${PAST.slug}`, current: null, text: PAST.name.en },
    ]);
    expect(textOf(markup)).toContain(t('resources.public.pastSeasons'));
    // No Romanian name: the English one, marked as such.
    const romanian = await renderSeasons(
      [{ ...SONG, seasons: [LONELY] }],
      { season: 'all', kind: 'all' },
      'ro',
    );
    expect(romanian).toMatch(new RegExp(`<span lang="en">\\s*${LONELY.name.en}`));
  });

  test('every season and every kind in use: each control marks its first link', async () => {
    const all: ResourceFilter = { season: 'all', kind: 'all' };
    const current = (markup: string) =>
      drawn(markup)
        .filter((link) => link.current === 'true')
        .map((link) => link.text);
    expect(current(await renderSeasons(ALL_RESOURCES, all))).toEqual([
      t('resources.public.allSeasons'),
    ]);
    expect(current(await renderFilter(ALL_RESOURCES, all))).toEqual([
      t('resources.public.allKinds'),
    ]);
  });

  test('without a resource, nothing is drawn', async () => {
    expect((await renderFilter([], { season: 'all', kind: 'all' })).trim()).toBe('');
  });
});

describe('ruling 12: the page works from the resources with an item', () => {
  test('a resource with no item draws no card, offers no season and no kind, and is not the default', async () => {
    const markup = await renderPage([...ALL_RESOURCES, EMPTY_PLANNING], featured(LONELY));
    expect(markup).not.toContain(EMPTY_PLANNING.title.en);
    expect(markup).not.toContain(LONELY.name.en);
    expect(markup).not.toContain(`season=${LONELY.slug}`);
    expect(markup).not.toContain('kind=planning');
    expect(
      elements(markup, 'section').map((section) => section.attributes.get('aria-labelledby')),
    ).not.toContain('resources-planning');
    // The featured season is carried by the empty resource alone, so the default is every season. The
    // language switch of the frame marks its own link; the filter's links lead to `/resources?…`.
    const current = elements(markup, 'a').filter(
      (link) =>
        link.attributes.get('aria-current') === 'true' &&
        (link.attributes.get('href') ?? '').startsWith('/resources?'),
    );
    expect(current.map((link) => link.attributes.get('href'))).toEqual([
      '/resources?season=all',
      '/resources?season=all',
    ]);
    expect(cards(markup)).toHaveLength(ALL_RESOURCES.length);
  });

  test('a season asked for in the address that only an empty resource carries is read as absent', async () => {
    const markup = await renderPage(
      [...ALL_RESOURCES, EMPTY_PLANNING],
      featured(CURRENT),
      `?season=${LONELY.slug}&kind=planning`,
    );
    expect(markup).not.toContain(EMPTY_PLANNING.title.en);
    // The default of decision 13: the featured season, which a resource with an item carries.
    expect(cardOf(markup, LESSON.title.en).text).not.toBe('');
    expect(
      elements(markup, 'summary')
        .map((summary) => summary.text)
        .join(),
    ).toContain(CURRENT.name.en);
    expect(markup).not.toContain(UNTAGGED_GAME.title.en);
  });

  test('only resources without an item: the sentence that nothing is published, and no filter', async () => {
    const markup = await renderPage([EMPTY_PLANNING], featured(LONELY));
    expect(textOf(markup)).toContain(t('resources.public.emptyAll'));
    expect(markup).not.toContain(EMPTY_PLANNING.title.en);
    expect(markup).not.toContain('/resources?season=');
    expect(cards(markup)).toEqual([]);
  });
});

describe('the search by title above a long list of songs', () => {
  const songs = (count: number): PublicResource[] =>
    Array.from({ length: count }, (_, index) => ({
      ...SONG,
      id: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
      position: index + 1,
      title: { en: `Invented song ${String(index)}`, ro: `Cântecul inventat ${String(index)}` },
    }));

  test('is not drawn for twelve songs and is for thirteen', async () => {
    expect(await renderPage(songs(12), featured(CURRENT))).not.toContain('role="search"');
    expect(await renderPage(songs(13), featured(CURRENT))).toContain('role="search"');
  });

  test('stays with its words from one kind to another', async () => {
    const markup = await renderPage(
      [...songs(13), LESSON],
      featured(CURRENT),
      `?season=${CURRENT.slug}&kind=lesson&q=river`,
    );
    expect(markup).toMatch(/<input[^>]*type="search"[^>]*value="river"/);
    expect(linksTo(markup, `/resources?season=${CURRENT.slug}&kind=song&q=river`)).toHaveLength(1);
    expect(linksTo(markup, `/resources?season=${CURRENT.slug}&q=river`)).toHaveLength(1);
  });

  test('without a script the address filters: a title in any language, without its marks', async () => {
    const shown = async (query: string): Promise<number> => {
      const markup = await renderPage(songs(13), featured(CURRENT), query);
      return [...markup.matchAll(/<li([^>]*)data-search-key/g)].filter(
        (row) => !/\bhidden\b/.test((row[1] ?? '').replace(/class="[^"]*"/, '')),
      ).length;
    };
    expect(await shown('')).toBe(13);
    expect(await shown('?q=cantec+12')).toBe(1);
    expect(await shown('?q=nothing-of-the-kind')).toBe(0);
    expect(await renderPage(songs(13), featured(CURRENT), '?q=nothing')).toContain(
      t('resources.public.noMatch'),
    );
  });
});
