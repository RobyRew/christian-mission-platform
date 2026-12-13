/**
 * The key dates as they are drawn (docs/slices/P1-S2.md, acceptance test 10 and decisions 9 and 16), through
 * Astro's container API: `KeyDates.astro` with the seasons `calendarSeasons` gives, and the page `/calendar`
 * with its readers replaced: the list under the page's words, the sentence without a season, the empty
 * state and the error page. Words are read from `@platform/i18n` by key, never copied here.
 */
import { readFile } from 'node:fs/promises';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import { calendarSeasons } from '../src/calendar.ts';
import KeyDates from '../src/components/KeyDates.astro';
import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import type * as EventsModule from '../src/events.ts';
import CalendarPage from '../src/pages/calendar.astro';
import type * as SeasonModule from '../src/season.ts';
import { publicSeasons, SeasonReadError } from '../src/season.ts';
import { testLocals, testSettings } from './support/locals.ts';

vi.mock('../src/season.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SeasonModule>();
  return { ...original, publicSeasons: vi.fn(() => Promise.resolve([])) };
});

// The page reads the public events too (docs/slices/P2-07.md); these tests draw it without any.
vi.mock('../src/events.ts', async (importOriginal) => {
  const original = await importOriginal<typeof EventsModule>();
  return { ...original, publicEvents: vi.fn(() => Promise.resolve([])) };
});

vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn(() => Promise.resolve(null)) };
});

// ---------------------------------------------------------------------------------------------------------
// Invented seasons
// ---------------------------------------------------------------------------------------------------------

/** 1 June 2027: the registration of the first season has opened and closed, and nothing else has passed. */
const NOW = new Date('2027-06-01T09:00:00Z');

const SUMMER: PublicSeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-summer-2027',
  name: { en: 'Larkspur Summer Season', ro: 'Sezonul de vară Larkspur' },
  kind: 'mission',
  state: 'preparation',
  featured: true,
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-15',
  startsOn: '2027-07-15',
  endsOn: '2027-07-25',
  evaluationDay: '2027-09-05',
  startHour: null,
  startsAt: new Date('2027-07-15T07:00:00Z'),
  trainingVenue: 'Hall of the Example Church',
  trainingAddress: '12 Meadow Lane, Exampletown',
  trainingHour: '11:00',
  hero: null,
  words: null,
  costs: [],
};

const AUTUMN: PublicSeason = {
  ...SUMMER,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  slug: 'willow-autumn-2027',
  name: { en: 'Willow <b>Autumn</b> & Harvest' },
  state: 'announced',
  featured: false,
  registrationOpensOn: '2027-08-01',
  registrationClosesOn: null,
  trainingDay: null,
  startsOn: '2027-10-10',
  endsOn: '2027-10-17',
  evaluationDay: null,
  startsAt: new Date('2027-10-10T07:00:00Z'),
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

/** The items of each season's list, in order. */
function itemsOf(section: Element | undefined): Element[] {
  const [list] = elements(section?.inner ?? '', 'ol');
  return elements(list?.inner ?? '', 'li');
}

// ---------------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------------

async function renderList(
  seasons: readonly PublicSeason[],
  locale: Locale = 'en',
  now = NOW,
): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(KeyDates, {
    props: { seasons: calendarSeasons(seasons, locale, now) },
    locals: testLocals(locale, { path: '/calendar' }),
    partial: true,
  });
}

/** The page at `/calendar`, whose frame reads the featured season `featured` gives. */
async function renderPage(
  options: { locale?: Locale; featured?: Promise<PublicSeason | null> } = {},
): Promise<{ status: number; markup: string }> {
  const container = await AstroContainer.create();
  const settings = testSettings({ WEB_ROBOTS: 'index' });
  const response = await container.renderToResponse(CalendarPage, {
    locals: {
      ...testLocals(options.locale ?? 'en', { path: '/calendar', settings }),
      featured: options.featured ?? Promise.resolve(null),
    },
    request: new Request('https://www.example.org/calendar'),
  });
  return { status: response.status, markup: await response.text() };
}

/** The page's own words: one paragraph. */
const WORDS: PublishedPage = {
  key: 'calendar',
  publishedAt: new Date('2026-11-30T10:00:00Z'),
  blocks: [
    { key: 'brich000001', type: 'rich_text', body: { en: 'An invented word on the year.' } },
  ],
  skipped: [],
  images: new Map(),
};

const NOINDEX = /<meta name="robots" content="noindex, nofollow"\s*\/?>/;

beforeEach(() => {
  vi.mocked(publicSeasons).mockReset().mockResolvedValue([]);
  vi.mocked(pageContent).mockReset().mockResolvedValue(null);
});

// ---------------------------------------------------------------------------------------------------------
// Test 10
// ---------------------------------------------------------------------------------------------------------

describe('test 10: KeyDates', () => {
  test('one section per season, in the order given, labelled by its own h2', async () => {
    const sections = elements(await renderList([SUMMER, AUTUMN]), 'section');
    expect(sections.map((section) => section.attributes.get('id'))).toEqual([
      'season-larkspur-summer-2027',
      'season-willow-autumn-2027',
    ]);
    const headings = sections.map((section) => elements(section.inner, 'h2'));
    expect(headings.map((found) => found.map((heading) => heading.text))).toEqual([
      [SUMMER.name.en],
      // Written as a text: its markup is not read as markup.
      [AUTUMN.name.en],
    ]);
    const ids = headings.map((found) => found[0]?.attributes.get('id') ?? '');
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain('');
    expect(sections.map((section) => section.attributes.get('aria-labelledby'))).toEqual(ids);
  });

  test.each(LOCALES)(
    'each item holds the label, the weekday and the date of its day in %s',
    async (locale) => {
      const t = translator(locale);
      const sections = elements(await renderList([SUMMER, AUTUMN], locale), 'section');
      const drawn = calendarSeasons([SUMMER, AUTUMN], locale, NOW);
      expect(sections).toHaveLength(drawn.length);
      drawn.forEach((season, index) => {
        const items = itemsOf(sections[index]);
        expect(items).toHaveLength(season.dates.length);
        season.dates.forEach((date, place) => {
          const item = items[place];
          expect(item?.text).toContain(t(date.label));
          expect(item?.text).toContain(date.weekday);
          const [time] = elements(item?.inner ?? '', 'time');
          expect(time?.attributes.get('datetime')).toBe(date.day);
          expect(time?.text).toContain(folded(date.date));
        });
      });
    },
  );

  test('the items stand in the order of the days, as the season gives them', async () => {
    const [summer, autumn] = elements(await renderList([SUMMER, AUTUMN]), 'section');
    const days = (section: Element | undefined): (string | undefined)[] =>
      itemsOf(section).map((item) => elements(item.inner, 'time')[0]?.attributes.get('datetime'));
    expect(days(summer)).toEqual([
      '2027-01-15',
      '2027-05-31',
      '2027-07-15',
      '2027-07-15',
      '2027-07-25',
      '2027-09-05',
    ]);
    expect(days(autumn)).toEqual(['2027-08-01', '2027-10-10', '2027-10-17']);
  });

  test.each(LOCALES)(
    'the start item alone holds a second time, with the instant, the hour and the zone, in %s',
    async (locale) => {
      const t = translator(locale);
      const [section] = elements(await renderList([SUMMER], locale), 'section');
      const items = itemsOf(section);
      const second = items.filter((item) => elements(item.inner, 'time').length > 1);
      expect(second).toHaveLength(1);
      const [start] = second;
      expect(start?.text).toContain(t('mission.date.start'));
      const times = elements(start?.inner ?? '', 'time');
      expect(times.map((time) => time.attributes.get('datetime'))).toEqual([
        '2027-07-15',
        '2027-07-15T07:00:00.000Z',
      ]);
      expect(times[1]?.text).toContain('GMT+3');
      expect(times[1]?.text).toContain('10:00');
      const given = calendarSeasons([SUMMER], locale, NOW)[0]?.dates.find(
        (date) => date.start !== undefined,
      )?.start;
      if (given === undefined) throw new Error('the season has no start');
      expect(start?.text).toContain(
        folded(t('calendar.startTime', { time: given.time, zone: given.zone })),
      );
    },
  );

  test.each(LOCALES)(
    'a past item holds the word for it, and no other does, in %s',
    async (locale) => {
      const t = translator(locale);
      const word = t('calendar.past');
      const [section] = elements(await renderList([SUMMER], locale), 'section');
      const items = itemsOf(section);
      expect(items.map((item) => item.text.includes(word))).toEqual([
        true,
        true,
        false,
        false,
        false,
        false,
      ]);
      // Visible to everyone: the element that holds the word is neither hidden nor for a screen reader alone.
      const holder = new RegExp(`<[a-z]+\\b([^>]*)>\\s*${word}\\s*<`).exec(items[0]?.inner ?? '');
      expect(holder).not.toBeNull();
      const attributes = attributesOf(holder?.[1] ?? '');
      expect(attributes.get('class') ?? '').not.toMatch(/\b(sr-only|hidden|invisible)\b/);
      expect(attributes.has('aria-hidden')).toBe(false);
      expect(attributes.has('hidden')).toBe(false);
    },
  );

  test('no word of the past before the first day, and one on every item after the last', async () => {
    const word = translator('en')('calendar.past');
    const marks = async (now: string): Promise<boolean[]> => {
      const markup = await renderList([SUMMER], 'en', new Date(now));
      return itemsOf(elements(markup, 'section')[0]).map((item) => item.text.includes(word));
    };
    expect(await marks('2026-12-01T12:00:00Z')).toEqual(Array(6).fill(false));
    expect(await marks('2027-12-01T12:00:00Z')).toEqual(Array(6).fill(true));
  });

  test('a season name in the locale, and the English one where the locale lacks it', async () => {
    const markup = await renderList([SUMMER, AUTUMN], 'ro');
    expect(elements(markup, 'h2').map((heading) => heading.text)).toEqual([
      SUMMER.name.ro,
      AUTUMN.name.en,
    ]);
  });

  test('a name shown in English on a page in another language says so, and no other does', async () => {
    const langs = async (locale: Locale): Promise<(string | undefined)[]> =>
      elements(await renderList([SUMMER, AUTUMN], locale), 'h2').map((heading) =>
        heading.attributes.get('lang'),
      );
    expect(await langs('ro')).toEqual([undefined, 'en']);
    expect(await langs('es')).toEqual(['en', 'en']);
    expect(await langs('en')).toEqual([undefined, undefined]);
  });

  test('the parts of an item are apart without the layout, as a copied text holds them', async () => {
    const t = translator('en');
    // The start day, gone by: the one item with all its parts.
    const now = new Date('2027-07-20T12:00:00Z');
    const start = calendarSeasons([SUMMER], 'en', now)[0]?.dates.find(
      (date) => date.start !== undefined,
    );
    if (start?.start === undefined) throw new Error('the season has no start');
    const [section] = elements(await renderList([SUMMER], 'en', now), 'section');
    // The tags taken out and nothing put in their place.
    const texts = itemsOf(section).map((item) =>
      folded(unescapeEntities(item.inner.replace(/<[^>]*>/g, ''))),
    );
    const { time, zone } = start.start;
    expect(texts).toContain(
      folded(
        [
          t(start.label),
          `${start.weekday}, ${start.date}`,
          t('calendar.startTime', { time, zone }),
          t('calendar.past'),
        ].join(' '),
      ),
    );
  });

  test('nothing is drawn without a season', async () => {
    expect((await renderList([])).trim()).toBe('');
  });

  test('no style attribute, no script and no style element', async () => {
    const markup = await renderList([SUMMER, AUTUMN]);
    expect(markup).toContain('<section');
    expect(markup).not.toMatch(/\sstyle\s*=/);
    expect(markup).not.toMatch(/<(script|style)\b/);
  });

  test.each(['components/KeyDates.astro', 'pages/calendar.astro'])(
    'the source of %s writes no markup of its own making and carries no script',
    async (file) => {
      const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
      expect(source.trimStart().startsWith('---')).toBe(true);
      const template = source.replace(/^\s*---[\s\S]*?\n---/, '');
      expect(template).not.toMatch(/set:html|define:vars|\sstyle\s*=|<(script|style)\b/);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// The page: decisions 3, 9 and 10
// ---------------------------------------------------------------------------------------------------------

describe('decision 9: what /calendar answers', () => {
  const t = translator('en');

  test('the seasons without a revision: the list under the page’s name, and no sentence for none', async () => {
    vi.mocked(publicSeasons).mockResolvedValue([SUMMER, AUTUMN]);
    const { status, markup } = await renderPage({ featured: Promise.resolve(SUMMER) });
    expect(status).toBe(200);
    expect(elements(markup, 'h1').map((heading) => heading.text)).toEqual([t('nav.calendar')]);
    expect(markup).toContain('id="season-larkspur-summer-2027"');
    expect(markup).toContain('id="season-willow-autumn-2027"');
    expect(textOf(markup)).not.toContain(t('calendar.none'));
    expect(markup).not.toMatch(NOINDEX);
    // Nothing of the full calendar is promised (decisions 3 and 14).
    const [main] = elements(markup, 'main');
    expect(main?.text).not.toMatch(/event|subscri|feed|download|\.ics/i);
    expect(markup).not.toMatch(/"@type":\s*"Event"/);
  });

  test('the page’s words stand between its name and the list', async () => {
    vi.mocked(publicSeasons).mockResolvedValue([SUMMER]);
    vi.mocked(pageContent).mockResolvedValue(WORDS);
    const { markup } = await renderPage({ featured: Promise.resolve(SUMMER) });
    const places = ['<h1', 'An invented word on the year.', 'id="season-larkspur-summer-2027"'].map(
      (piece) => markup.indexOf(piece),
    );
    expect(places).not.toContain(-1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
  });

  test.each(LOCALES)(
    'a revision and no season: its blocks and one sentence, in %s',
    async (locale) => {
      vi.mocked(pageContent).mockResolvedValue(WORDS);
      const { status, markup } = await renderPage({ locale });
      expect(status).toBe(200);
      expect(textOf(markup)).toContain('An invented word on the year.');
      expect(textOf(markup).split(translator(locale)('calendar.none'))).toHaveLength(2);
      expect(markup).not.toContain('id="season-');
      expect(markup).not.toMatch(NOINDEX);
    },
  );

  test('neither: the page being written, which asks not to be indexed', async () => {
    const { status, markup } = await renderPage();
    expect(status).toBe(200);
    expect(textOf(markup)).toContain(t('pages.empty.text'));
    expect(textOf(markup)).not.toContain(t('calendar.none'));
    expect(markup).toMatch(NOINDEX);
    expect(markup).toContain('<link rel="canonical" href="https://www.example.org/calendar">');
  });

  test.each(['publicSeasons', 'pageContent', 'featuredSeason'] as const)(
    'a failed reading of %s: the error page with status 500',
    async (name) => {
      vi.mocked(publicSeasons).mockResolvedValue([SUMMER]);
      vi.mocked(pageContent).mockResolvedValue(WORDS);
      let featured: Promise<PublicSeason | null> = Promise.resolve(SUMMER);
      if (name === 'publicSeasons') {
        vi.mocked(publicSeasons).mockRejectedValue(
          new SeasonReadError('public_seasons', 'ECONNREFUSED'),
        );
      } else if (name === 'pageContent') {
        vi.mocked(pageContent).mockRejectedValue(new ContentReadError('calendar', 'ECONNREFUSED'));
      } else {
        featured = Promise.reject(new SeasonReadError('featured_season', 'ECONNREFUSED'));
        // As `featuredFor` does: a rejection awaited later is not reported as unhandled.
        void featured.catch(() => undefined);
      }
      const { status, markup } = await renderPage({ featured });
      expect(status).toBe(500);
      expect(textOf(markup)).toContain(t('error.server.title'));
      expect(markup).not.toContain('id="season-');
      expect(textOf(markup)).not.toContain('An invented word on the year.');
      expect(markup).toMatch(NOINDEX);
      expect(markup).not.toContain('rel="canonical"');
    },
  );
});
