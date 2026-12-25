/**
 * The key dates as they are drawn (docs/slices/P1-S2.md, acceptance test 10 and decisions 9 and 16), through
 * Astro's container API: `Agenda.astro` with the rows `agendaItems` gives of seasons and public events, and
 * the page `/calendar` with its readers replaced: the dates right under the page's name, the ones gone by
 * folded, a month's grid, the sentence without a season, the empty state and the error page. Words are read from `@platform/i18n` by key, never copied here.
 */
import { readFile } from 'node:fs/promises';

import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { PublicEvent } from '@platform/season/events/public';
import type { PublicSeason } from '@platform/season/public';

import { agendaItems, byMonth, calendarSeasons } from '../src/calendar.ts';
import Agenda from '../src/components/Agenda.astro';
import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import type * as EventsModule from '../src/events.ts';
import { publicEvents } from '../src/events.ts';
import CalendarPage from '../src/pages/calendar.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as SeasonModule from '../src/season.ts';
import { publicSeasons, SeasonReadError } from '../src/season.ts';
import { testLocals, testSettings } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});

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
  place: null,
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
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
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
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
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

/** The rows drawn: one `details` for each date. */
function rowsOf(markup: string): Element[] {
  return elements(markup, 'details').filter((row) => row.attributes.has('data-agenda-row'));
}

// ---------------------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------------------

async function renderAgenda(
  seasons: readonly PublicSeason[],
  events: readonly PublicEvent[] = [],
  locale: Locale = 'en',
  now = NOW,
  zoned = false,
): Promise<string> {
  const items = agendaItems(calendarSeasons(seasons, locale, now), events, {
    locale,
    now,
    t: translator(locale),
  });
  const container = await AstroContainer.create();
  return container.renderToString(Agenda, {
    props: { months: byMonth(items, locale), next: items.find((item) => !item.past)?.id, zoned },
    locals: testLocals(locale, { path: '/calendar' }),
    partial: true,
  });
}

/** The page at `/calendar`, whose frame reads the featured season `featured` gives. */
async function renderPage(
  options: { locale?: Locale; featured?: Promise<PublicSeason | null>; query?: string } = {},
): Promise<{ status: number; markup: string }> {
  const container = await AstroContainer.create();
  const settings = testSettings({ WEB_ROBOTS: 'index' });
  const response = await container.renderToResponse(CalendarPage, {
    locals: {
      ...testLocals(options.locale ?? 'en', { path: '/calendar', settings }),
      featured: options.featured ?? Promise.resolve(null),
    },
    request: new Request(`https://www.example.org/calendar${options.query ?? ''}`),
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
  vi.mocked(publicEvents).mockReset().mockResolvedValue([]);
  vi.mocked(pageContent).mockReset().mockResolvedValue(null);
});

// ---------------------------------------------------------------------------------------------------------
// Test 10
// ---------------------------------------------------------------------------------------------------------

/** An invented public event of two hours, cancelled or not. */
const MEETING: PublicEvent = {
  id: '5eed0007-0000-4000-8000-000000000001',
  kind: 'meeting',
  title: { en: 'Example <i>open</i> meeting', ro: 'Întâlnire deschisă exemplu' },
  description: { en: 'An invented evening.' },
  place: 'Example Hall, Exampletown',
  startsAt: new Date('2027-07-10T15:00:00Z'),
  endsAt: new Date('2027-07-10T17:00:00Z'),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
  updatedAt: new Date('2027-01-01T00:00:00Z'),
};
const CANCELLED: PublicEvent = {
  ...MEETING,
  id: '5eed0007-0000-4000-8000-000000000002',
  title: { en: 'Example picnic' },
  startsAt: new Date('2027-06-05T15:00:00Z'),
  endsAt: new Date('2027-06-05T17:00:00Z'),
  cancelled: true,
};

describe('test 10: the rows of the agenda', () => {
  test('one section per month, labelled by its own h2, its rows in the order of the days', async () => {
    const markup = await renderAgenda([SUMMER, AUTUMN], [CANCELLED, MEETING]);
    const headings = elements(markup, 'h2');
    expect(headings.map((heading) => heading.text)).toEqual([
      'January 2027',
      'May 2027',
      'June 2027',
      'July 2027',
      'August 2027',
      'September 2027',
      'October 2027',
    ]);
    expect(
      elements(markup, 'section').map((section) => section.attributes.get('aria-labelledby')),
    ).toEqual(headings.map((heading) => heading.attributes.get('id')));
    const days = rowsOf(markup).map((row) =>
      elements(row.inner, 'time')[0]?.attributes.get('datetime'),
    );
    expect(days).toEqual([...days].sort());
    // A key date and an event stand in one list, written the same way.
    expect(rowsOf(markup)).toHaveLength(6 + 3 + 2);
  });

  test.each(LOCALES)(
    'each key date holds its label, its weekday and its number in %s',
    async (locale) => {
      const t = translator(locale);
      const rows = rowsOf(await renderAgenda([SUMMER], [], locale));
      const [season] = calendarSeasons([SUMMER], locale, NOW);
      expect(rows).toHaveLength(season?.dates.length ?? -1);
      season?.dates.forEach((date, place) => {
        const row = rows[place];
        expect(row?.text).toContain(t(date.label));
        const [time] = elements(row?.inner ?? '', 'time');
        expect(time?.attributes.get('datetime')).toBe(date.day);
        expect(time?.text).toContain(String(Number(date.day.slice(8))));
        expect(time?.text).toContain(date.weekday);
      });
    },
  );

  test('the start says its hour, and its zone once the row is open', async () => {
    const [start] = rowsOf(await renderAgenda([SUMMER])).filter((row) =>
      row.text.includes(translator('en')('mission.date.start')),
    );
    const instants = elements(start?.inner ?? '', 'time').map((time) =>
      time.attributes.get('datetime'),
    );
    expect(instants).toEqual(['2027-07-15', '2027-07-15T07:00:00.000Z']);
    const [summary] = elements(start?.inner ?? '', 'summary');
    expect(summary?.text).toContain('10:00');
    expect(summary?.text).not.toContain('GMT');
    expect(start?.text).toContain('10:00 (GMT+3)');
  });

  test('hours of two zones each name their own in the closed row, the training’s too', async () => {
    const abroad = { ...MEETING, timeZone: 'Europe/Madrid' };
    const markup = await renderAgenda([SUMMER], [abroad], 'en', NOW, true);
    const summaries = rowsOf(markup).map((row) => elements(row.inner, 'summary')[0]?.text ?? '');
    expect(summaries.filter((text) => text.includes('GMT'))).toEqual([
      expect.stringContaining('17:00 – 19:00 (GMT+2) , Example Hall'),
      expect.stringContaining('11:00 (GMT+3) , Hall of the Example Church'),
      expect.stringContaining('10:00 (GMT+3)'),
    ]);
  });

  test('the training says its hour and its place, which leads to a map', async () => {
    const [training] = rowsOf(await renderAgenda([SUMMER])).filter((row) =>
      row.text.includes(translator('en')('mission.date.trainingDay')),
    );
    // One sentence with commas (docs/slices/P1-22.md, 3.14), each of its parts an element here.
    expect(training?.text).toContain('11:00 , Hall of the Example Church , 12 Meadow Lane');
    const maps = elements(training?.inner ?? '', 'a').filter((link) =>
      (link.attributes.get('href') ?? '').startsWith('https://www.google.com/maps/'),
    );
    expect(maps).toHaveLength(1);
  });

  test('the next date is said in words, and no other is', async () => {
    const t = translator('en');
    const rows = rowsOf(await renderAgenda([SUMMER], [MEETING]));
    const marked = rows.filter((row) => row.text.includes(` ${t('mission.date.next')} `));
    expect(marked.map((row) => row.attributes.get('id'))).toEqual([`event-${MEETING.id}`]);
  });

  test('a cancelled event says so, is offered no file, and is never the next one', async () => {
    const t = translator('en');
    const [row] = rowsOf(await renderAgenda([], [CANCELLED]));
    expect(row?.text).toContain(t('events.cancelled'));
    expect(row?.inner).toContain('line-through');
    expect(row?.inner).not.toContain('.ics');
  });

  test('an event leads to its own calendar file, and an online one to no map', async () => {
    const online = { ...MEETING, place: 'Online' };
    const [row] = rowsOf(await renderAgenda([], [online]));
    expect(elements(row?.inner ?? '', 'a').map((link) => link.attributes.get('href'))).toEqual([
      `/calendar/event-${MEETING.id}.ics`,
    ]);
  });

  test('a season is named only beside the dates of another', async () => {
    const alone = await renderAgenda([SUMMER]);
    expect(textOf(alone)).not.toContain(SUMMER.name.en);
    const both = await renderAgenda([SUMMER, AUTUMN]);
    expect(textOf(both)).toContain(SUMMER.name.en);
    // Written as a text: its markup is not read as markup.
    expect(textOf(both)).toContain(AUTUMN.name.en);
    expect(both).not.toContain('<b>Autumn</b>');
  });

  test('a title shown in English on a page in another language says so', async () => {
    const titles = async (locale: Locale) =>
      elements(await renderAgenda([], [CANCELLED, MEETING], locale), 'h3').map((title) => [
        title.text,
        title.attributes.get('lang'),
      ]);
    expect(await titles('ro')).toEqual([
      ['Example picnic', 'en'],
      ['Întâlnire deschisă exemplu', undefined],
    ]);
    expect(await titles('en')).toEqual([
      ['Example picnic', undefined],
      ['Example <i>open</i> meeting', undefined],
    ]);
  });

  test('a cancelled event stays in its place, struck through, in the type of every other title', async () => {
    const markup = await renderAgenda([SUMMER], [CANCELLED]);
    const [title] = elements(markup, 'h3').filter((heading) => heading.text === 'Example picnic');
    expect(title?.attributes.get('class')).toContain('line-through');
    expect(title?.attributes.get('class')).toContain('text-body');
  });

  test('no style attribute and no style element', async () => {
    const markup = await renderAgenda([SUMMER, AUTUMN], [MEETING]);
    expect(markup).toContain('<section');
    expect(markup).not.toMatch(/\sstyle\s*=/);
    expect(markup).not.toMatch(/<style\b/);
  });

  test.each(['components/Agenda.astro', 'components/MonthCalendar.astro', 'pages/calendar.astro'])(
    'the source of %s writes no markup of its own making',
    async (file) => {
      const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
      expect(source.trimStart().startsWith('---')).toBe(true);
      const template = source.replace(/^\s*---[\s\S]*?\n---/, '');
      expect(template).not.toMatch(/set:html|define:vars|\sstyle\s*=|<style\b/);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// The page's two views, at the clock of the process: the dates are far ahead or a little behind it
// ---------------------------------------------------------------------------------------------------------

describe('the views of /calendar', () => {
  const t = translator('en');
  const AHEAD: PublicEvent = {
    ...MEETING,
    startsAt: new Date('2099-07-10T15:00:00Z'),
    endsAt: new Date('2099-07-10T17:00:00Z'),
  };

  test('the list folds what has gone by under "Earlier", after what is to come', async () => {
    const gone = {
      ...CANCELLED,
      startsAt: new Date(Date.now() - 3 * 86_400_000),
      endsAt: new Date(Date.now() - 2 * 86_400_000),
    };
    vi.mocked(publicEvents).mockResolvedValue([gone, AHEAD]);
    const { markup } = await renderPage();
    const places = [`id="event-${AHEAD.id}"`, t('events.public.earlier'), `id="event-${gone.id}"`];
    expect(places.map((piece) => markup.indexOf(piece))).not.toContain(-1);
    expect(places.map((piece) => markup.indexOf(piece))).toEqual(
      places.map((piece) => markup.indexOf(piece)).sort((a, b) => a - b),
    );
  });

  test('the month opens on the first that holds something, its day a link to its row', async () => {
    vi.mocked(publicEvents).mockResolvedValue([AHEAD]);
    const { markup } = await renderPage({ query: '?view=month' });
    expect(textOf(markup)).toContain('July 2099');
    const [table] = elements(markup, 'table');
    expect(
      elements(table?.inner ?? '', 'a').map((link) => [link.attributes.get('href'), link.text]),
    ).toEqual([[`#event-${AHEAD.id}`, '10 Example <i>open</i> meeting']]);
    expect(markup).toContain(`id="event-${AHEAD.id}"`);
  });

  test('the days of a mission between its first and its last lead to its beginning', async () => {
    vi.mocked(publicSeasons).mockResolvedValue([
      { ...SUMMER, startsOn: '2099-07-29', endsOn: '2099-08-03', trainingDay: null },
    ]);
    const linksOf = async (query: string) => {
      const [table] = elements((await renderPage({ query })).markup, 'table');
      return elements(table?.inner ?? '', 'a').map((link) => [
        link.attributes.get('href'),
        elements(link.inner, 'time')[0]?.attributes.get('datetime'),
      ]);
    };
    expect(await linksOf('?month=2099-07')).toEqual([
      ['#date-larkspur-summer-2027-start', '2099-07-29'],
      ['#date-larkspur-summer-2027-start', '2099-07-30'],
      ['#date-larkspur-summer-2027-start', '2099-07-31'],
    ]);
    // A month without the beginning leads to the end, whose row it has.
    expect(await linksOf('?month=2099-08')).toEqual([
      ['#date-larkspur-summer-2027-end', '2099-08-01'],
      ['#date-larkspur-summer-2027-end', '2099-08-02'],
      ['#date-larkspur-summer-2027-end', '2099-08-03'],
    ]);
  });

  test('an empty month says so and leads to the next date', async () => {
    vi.mocked(publicEvents).mockResolvedValue([AHEAD]);
    const { markup } = await renderPage({ query: '?month=2099-03' });
    expect(textOf(markup)).toContain(t('events.month.none'));
    const next = elements(markup, 'a').filter(
      (link) => link.attributes.get('href') === `/calendar?month=2099-07#event-${AHEAD.id}`,
    );
    expect(next.map((link) => link.text)).toEqual([
      t('events.month.toNext', { date: '10 Jul', title: AHEAD.title.en }),
    ]);
  });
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
    expect(markup).toContain('id="date-larkspur-summer-2027-start"');
    expect(markup).toContain('id="date-willow-autumn-2027-start"');
    expect(textOf(markup)).not.toContain(t('calendar.none'));
    expect(markup).not.toMatch(NOINDEX);
    // Without a public event there is no feed and no file of them to offer.
    expect(markup).not.toContain('/events.ics');
    expect(textOf(markup)).not.toContain(t('events.public.subscribe'));
    expect(markup).not.toMatch(/"@type":\s*"Event"/);
  });

  test('the dates stand right under the page’s name, and its words after them', async () => {
    vi.mocked(publicSeasons).mockResolvedValue([SUMMER]);
    vi.mocked(pageContent).mockResolvedValue(WORDS);
    const { markup } = await renderPage({ featured: Promise.resolve(SUMMER) });
    const places = [
      '<h1',
      'id="date-larkspur-summer-2027-start"',
      'An invented word on the year.',
    ].map((piece) => markup.indexOf(piece));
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
      expect(markup).not.toContain('id="date-');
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
      expect(markup).not.toContain('id="date-');
      expect(textOf(markup)).not.toContain('An invented word on the year.');
      expect(markup).toMatch(NOINDEX);
      expect(markup).not.toContain('rel="canonical"');
    },
  );
});
