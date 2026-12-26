/**
 * Get ready as it is drawn (docs/slices/P1-22.md, 3.14; src/pages/rules.astro), through Astro's container API with
 * the page's readers replaced: its parts and the links to them, the season's line, the other dates as rows and as a
 * month, what to bring and the rules, the letter, the materials, and what a failed reading costs. What a link of
 * one part keeps of another part's question is read from the addresses. Everything on it is invented; words are
 * read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { PublicResource } from '@platform/resources/listing';
import type { PublicEvent } from '@platform/season/events/public';
import type { PublicSeason } from '@platform/season/public';

import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import type * as EventsModule from '../src/events.ts';
import { EventReadError, publicEvents } from '../src/events.ts';
import ReadyPage from '../src/pages/rules.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ResourcesModule from '../src/resources.ts';
import { publicResources, ResourceReadError } from '../src/resources.ts';
import type * as SeasonModule from '../src/season.ts';
import { publicSeasons } from '../src/season.ts';
import { testLocals, testSettings } from './support/locals.ts';

// Every page reads the drawn pictures for its preview (docs/slices/P1-21.md); these tests draw it without any.
vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});
vi.mock('../src/season.ts', async (importOriginal) => {
  const original = await importOriginal<typeof SeasonModule>();
  return { ...original, publicSeasons: vi.fn() };
});
vi.mock('../src/events.ts', async (importOriginal) => {
  const original = await importOriginal<typeof EventsModule>();
  return { ...original, publicEvents: vi.fn() };
});
vi.mock('../src/resources.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ResourcesModule>();
  return { ...original, publicResources: vi.fn() };
});
vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn() };
});

// ---------------------------------------------------------------------------------------------------------
// An invented season, its dates, its page and its materials
// ---------------------------------------------------------------------------------------------------------

const NOW = new Date('2027-03-01T09:00:00Z');

const SEASON: PublicSeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-2027',
  name: { en: 'Larkspur Season', ro: 'Sezonul Larkspur' },
  place: null,
  kind: 'mission',
  state: 'registration_open',
  featured: true,
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  startsAt: new Date('2027-08-02T06:00:00Z'),
  trainingVenue: 'Example Hall',
  trainingAddress: '1 Example Street',
  trainingHour: '10:00',
  hero: null,
  words: null,
  costs: [],
};
const OTHER: PublicSeason = {
  ...SEASON,
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  slug: 'willow-2027',
  name: { en: 'Willow Season' },
  featured: false,
  state: 'announced',
  registrationOpensOn: null,
  registrationClosesOn: null,
  trainingDay: null,
  startsOn: '2027-10-10',
  endsOn: '2027-10-17',
  evaluationDay: null,
  startsAt: new Date('2027-10-10T06:00:00Z'),
};

const MEETING: PublicEvent = {
  id: '5eed0007-0000-4000-8000-000000000001',
  kind: 'meeting',
  title: { en: 'Example meeting' },
  description: { en: 'Bring a friend.' },
  place: 'Example Hall, Exampletown',
  startsAt: new Date('2027-04-10T15:00:00Z'),
  endsAt: new Date('2027-04-10T17:00:00Z'),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
  version: 1,
  updatedAt: new Date('2027-01-01T00:00:00Z'),
};
const GONE: PublicEvent = {
  ...MEETING,
  id: '5eed0007-0000-4000-8000-000000000002',
  title: { en: 'Example gathering' },
  startsAt: new Date('2026-12-19T15:00:00Z'),
  endsAt: new Date('2026-12-19T17:00:00Z'),
};

const item = (key: string, text: string): unknown => ({ key, text: { en: text } });
const RULES: PublishedPage = {
  key: 'rules',
  publishedAt: new Date('2026-12-01T00:00:00Z'),
  skipped: [],
  images: new Map(),
  blocks: [
    {
      key: 'bwords000001',
      type: 'rich_text',
      body: { en: '## Before you come\n\nThe training day is on {season.training_day}.' },
    },
    {
      key: 'bcards000001',
      type: 'rule_cards',
      heading: { en: 'The rules' },
      cards: [
        { tone: 'do', title: { en: 'We do' }, items: [item('iruledo0001', 'Arrive on time.')] },
        { tone: 'dont', title: { en: 'We do not' }, items: [item('iruleno0001', 'Leave alone.')] },
        {
          tone: 'bring',
          title: { en: 'What to bring' },
          items: [item('iruleba0001', 'A <b>towel</b>')],
        },
        { tone: 'note', title: { en: 'Dress' }, items: [item('iruledr0001', 'A warm layer.')] },
      ],
    },
  ] as never,
};

const TAG = { slug: SEASON.slug, name: SEASON.name, startsOn: SEASON.startsOn, archived: false };
const material = (
  id: string,
  kind: PublicResource['kind'],
  items: PublicResource['items'] = [
    { locale: 'en', type: 'pdf', href: `/files/${id}.pdf`, bytes: 340_000 },
  ],
): PublicResource => ({
  id,
  kind,
  title: { en: `Invented ${id}` },
  description: null,
  position: 1,
  seasons: [TAG],
  items,
});
const LETTER = material('letter', 'support_letter', [
  { locale: 'en', type: 'pdf', href: '/files/letter-en.pdf', bytes: 48_000 },
  { locale: 'ro', type: 'link', href: 'https://example.org/scrisoare' },
  { locale: 'es', type: 'link', href: 'javascript:alert(1)' },
]);
const LESSON = material('lesson', 'lesson');
const songs = (count: number): PublicResource[] =>
  Array.from({ length: count }, (_, index) => material(`song-${index}`, 'song'));

// ---------------------------------------------------------------------------------------------------------
// Drawing and reading
// ---------------------------------------------------------------------------------------------------------

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.mocked(pageContent)
    .mockReset()
    .mockImplementation((key) => Promise.resolve(key === 'rules' ? RULES : null));
  vi.mocked(publicSeasons).mockReset().mockResolvedValue([SEASON, OTHER]);
  vi.mocked(publicEvents).mockReset().mockResolvedValue([GONE, MEETING]);
  vi.mocked(publicResources).mockReset().mockResolvedValue([LESSON, LETTER]);
});
afterEach(() => {
  vi.useRealTimers();
});

async function draw(
  options: { query?: string; locale?: Locale; season?: PublicSeason | null } = {},
): Promise<{ status: number; markup: string }> {
  const { query = '', locale = 'en', season = SEASON } = options;
  const container = await AstroContainer.create();
  const settings = testSettings({ WEB_ROBOTS: 'index', APP_ORIGIN: 'https://app.example.org' });
  const response = await container.renderToResponse(ReadyPage, {
    locals: {
      ...testLocals(locale, { path: '/rules', settings }),
      featured: Promise.resolve(season),
    },
    request: new Request(`https://www.example.org/rules${query}`),
  });
  return { status: response.status, markup: await response.text() };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const read = (text: string): string =>
  text.replace(/&(#39|\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole);
const textOf = (markup: string): string =>
  read(markup.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
/** What the page itself draws: the frame has links and names of its own. */
const mainOf = (markup: string): string => /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
/** The section of the page at the anchor `id`, or an empty text where it is not drawn. */
const partOf = (markup: string, id: string): string =>
  new RegExp(`<section\\s+id="${id}"[\\s\\S]*?</section>`).exec(markup)?.[0] ?? '';
interface Link {
  href: string;
  text: string;
  tag: string;
}
const linksOf = (markup: string): Link[] =>
  [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((match) => ({
    href: read(/\bhref="([^"]*)"/.exec(match[1] ?? '')?.[1] ?? ''),
    text: textOf(match[2] ?? ''),
    tag: match[1] ?? '',
  }));
const hrefs = (markup: string): string[] => linksOf(markup).map((link) => link.href);
const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// The page and its parts
// ---------------------------------------------------------------------------------------------------------

describe('the parts of the page', () => {
  test.each(LOCALES)('stand under one name, each linked at the top, in %s', async (locale) => {
    const say = translator(locale);
    const { status, markup } = await draw({ locale });
    expect(status).toBe(200);
    expect(
      [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((h1) => textOf(h1[1] ?? '')),
    ).toEqual([say('ready.title')]);
    const names = [
      ['dates', say('ready.dates')],
      ['bring', say('getInvolved.packing')],
      ['rules', say('ready.rules')],
      ['letter', say('getInvolved.letter.title')],
      ['materials', say('ready.materials')],
    ];
    expect(
      linksOf(mainOf(markup))
        .filter((link) => names.some(([id]) => link.href === `#${id ?? ''}`))
        .map((link) => [link.href.slice(1), link.text]),
    ).toEqual(names);
    for (const [id, name] of names) {
      expect(textOf(/<h2\b[\s\S]*?<\/h2>/.exec(partOf(markup, id ?? ''))?.[0] ?? '')).toBe(name);
    }
    expect(markup).toContain(`<title>${say('ready.title')}`);
    expect(markup).toMatch(/<meta name="description" content="[^"]+/);
    expect(markup).toContain('<link rel="canonical" href="https://www.example.org/');
  });

  test('a part with nothing in it is not drawn, and its link neither', async () => {
    vi.mocked(pageContent).mockResolvedValue(null);
    vi.mocked(publicResources).mockResolvedValue([LESSON]);
    const { markup } = await draw();
    for (const id of ['bring', 'rules', 'letter']) {
      expect(partOf(markup, id)).toBe('');
      expect(hrefs(mainOf(markup))).not.toContain(`#${id}`);
    }
    expect(partOf(markup, 'dates')).not.toBe('');
    expect(partOf(markup, 'materials')).not.toBe('');
  });

  test('with nothing to show at all it is a page being written, which asks not to be indexed', async () => {
    vi.mocked(pageContent).mockResolvedValue(null);
    vi.mocked(publicSeasons).mockResolvedValue([]);
    vi.mocked(publicEvents).mockResolvedValue([]);
    vi.mocked(publicResources).mockResolvedValue([]);
    const { status, markup } = await draw({ season: null });
    expect(status).toBe(200);
    expect(textOf(markup)).toContain(t('pages.empty.text'));
    expect(markup).toContain('content="noindex, nofollow"');
  });

  test('the page’s own text failing is the error page, and a part failing is a part that says so', async () => {
    vi.mocked(pageContent).mockImplementation((key) =>
      key === 'rules'
        ? Promise.reject(new ContentReadError('rules', 'ECONNREFUSED'))
        : Promise.resolve(null),
    );
    const failed = await draw();
    expect(failed.status).toBe(500);
    expect(textOf(failed.markup)).toContain(t('error.server.title'));

    vi.mocked(pageContent).mockResolvedValue(RULES);
    vi.mocked(publicEvents).mockRejectedValue(new EventReadError('ECONNREFUSED'));
    vi.mocked(publicResources).mockRejectedValue(new ResourceReadError('ECONNREFUSED'));
    const { status, markup } = await draw({ query: '?kind=song&view=month' });
    expect(status).toBe(200);
    for (const id of ['dates', 'materials']) {
      const part = partOf(markup, id);
      expect(textOf(part)).toContain(t('ready.failed'));
      // The same question again, at the part.
      expect(hrefs(part)).toContain(`/rules?view=month&kind=song#${id}`);
    }
    // The season's line has a reading of its own, and the rest of the page stands.
    expect(textOf(partOf(markup, 'dates'))).toContain(t('mission.date.trainingDay'));
    expect(textOf(partOf(markup, 'rules'))).toContain('Arrive on time.');
  });

  test('the dates failing are a part even where the season has no line to draw', async () => {
    vi.mocked(publicEvents).mockRejectedValue(new EventReadError('ECONNREFUSED'));
    const { status, markup } = await draw({ season: null });
    expect(status).toBe(200);
    expect(textOf(partOf(markup, 'dates'))).toContain(t('ready.failed'));
  });

  // `/calendar` and `/resources` lead here without an anchor, since the one of a visitor's link is the browser's to
  // keep (src/moved.ts), so the question says which part was meant.
  test.each([
    ['', undefined],
    ['?lang=ro', undefined],
    ['?view=list', 'dates'],
    ['?month=2027-08', 'dates'],
    ['?kind=all', 'materials'],
    ['?q=lantern', 'materials'],
    ['?month=2027-08&season=all', 'materials'],
  ])('asked for "%s" it opens at the part that was meant: %s', async (query, part) => {
    const { markup } = await draw({ query });
    const opened = [...mainOf(markup).matchAll(/<h2\b[^>]*\sautofocus[^>]*>/g)].map(([tag]) => tag);
    expect(opened).toHaveLength(part === undefined ? 0 : 1);
    if (part === undefined) return;
    expect(opened[0]).toContain(`id="${part}-name"`);
    // A name takes the focus from the page alone, and is no stop of the keyboard.
    expect(opened[0]).toContain('tabindex="-1"');
  });

  test('carries no style attribute, which the policy of the site refuses', async () => {
    const { markup } = await draw({ query: '?view=month' });
    expect(markup).not.toMatch(/\sstyle\s*=/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// How it goes
// ---------------------------------------------------------------------------------------------------------

describe('how it goes', () => {
  const rows = (markup: string): string[] =>
    [...markup.matchAll(/<details id="([^"]+)"/g)].map((match) => match[1] ?? '');

  test('the season’s days are its line, with one file for all that are to come', async () => {
    const part = partOf((await draw()).markup, 'dates');
    const text = textOf(part);
    const said = [
      t('shell.apply'),
      t('mission.date.trainingDay'),
      'Example Hall , 1 Example Street',
      t('portal.trip.mission'),
      t('ready.lookingBack'),
      t('ready.other'),
    ];
    const places = said.map((words) => text.indexOf(words));
    expect(places).not.toContain(-1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(text).toContain(t('line.today'));
    expect(hrefs(part)).toContain('/calendar/season-larkspur-2027.ics');
  });

  test('offers no file once every day has passed', async () => {
    vi.setSystemTime(new Date('2027-09-20T09:00:00Z'));
    const { markup } = await draw({ season: { ...SEASON, state: 'thanks' } });
    expect(textOf(partOf(markup, 'dates'))).toContain(t('ready.lookingBack'));
    expect(markup).not.toContain('/calendar/season-');
  });

  test('the other dates are rows, another season’s with its name, and no day of the line twice', async () => {
    const part = partOf((await draw()).markup, 'dates');
    expect(rows(part)).toEqual([
      `event-${MEETING.id}`,
      'date-willow-2027-start',
      'date-willow-2027-end',
      `event-${GONE.id}`,
    ]);
    expect(textOf(part)).toContain('Willow Season');
    // What has gone by is folded after what is to come.
    expect(part.indexOf(t('ready.past'))).toBeGreaterThan(part.indexOf('date-willow-2027-end'));
    expect(part.indexOf(t('ready.past'))).toBeLessThan(part.indexOf(`event-${GONE.id}`));
  });

  test('a row opens on what it is, the way to a map and its own file; a past one has no file', async () => {
    const part = partOf((await draw()).markup, 'dates');
    const row = (id: string): string =>
      new RegExp(`<details id="${id}"[\\s\\S]*?</details>`).exec(part)?.[0] ?? '';
    const meeting = row(`event-${MEETING.id}`);
    expect(textOf(meeting)).toContain('Saturday 10 April , 18:00 – 20:00 , Example Hall');
    expect(textOf(meeting)).toContain('Bring a friend.');
    expect(linksOf(meeting).map((link) => link.text)).toEqual([
      t('events.map'),
      t('events.feed.open'),
    ]);
    expect(hrefs(meeting)).toContain(`/calendar/event-${MEETING.id}.ics`);
    expect(row(`event-${GONE.id}`)).not.toContain('.ics');
  });

  test('a link of a row, which has the words of every other row, is described by the row’s name', async () => {
    const part = partOf((await draw()).markup, 'dates');
    const row =
      new RegExp(`<details id="event-${MEETING.id}"[\\s\\S]*?</details>`).exec(part)?.[0] ?? '';
    const described = linksOf(row).map(
      ({ tag }) => /\baria-describedby="([^"]+)"/.exec(tag)?.[1] ?? 'none',
    );
    expect(described).toHaveLength(2);
    for (const id of described) {
      expect(new RegExp(`<h4\\s+id="${id}"[^>]*>\\s*Example meeting\\s*</h4>`).test(row)).toBe(
        true,
      );
    }
  });

  test('of a long calendar the soonest six stand open, and the later ones fold before the past ones', async () => {
    const meetings = (count: number): PublicEvent[] =>
      Array.from({ length: count }, (_, index) => ({
        ...MEETING,
        id: `5eed0007-0000-4000-8000-0000000001${String(index).padStart(2, '0')}`,
        startsAt: new Date(Date.UTC(2027, 3, 1 + index, 15)),
        endsAt: new Date(Date.UTC(2027, 3, 1 + index, 17)),
      }));
    vi.mocked(publicSeasons).mockResolvedValue([SEASON]);
    vi.mocked(publicEvents).mockResolvedValue([GONE, ...meetings(9)]);
    const part = partOf((await draw()).markup, 'dates');
    const [open = '', later = '', past = ''] = part.split(
      new RegExp(`<summary[^>]*>\\s*(?:${t('ready.later')}|${t('ready.past')})`),
    );
    expect(rows(open)).toHaveLength(6);
    expect(rows(later)).toHaveLength(3);
    expect(rows(past)).toEqual([`event-${GONE.id}`]);

    vi.mocked(publicEvents).mockResolvedValue(meetings(8));
    const short = partOf((await draw()).markup, 'dates');
    expect(rows(short)).toHaveLength(8);
    expect(short).not.toContain(t('ready.later'));
  });

  test('an event that was called off stays in its place and says so', async () => {
    vi.mocked(publicEvents).mockResolvedValue([{ ...MEETING, cancelled: true }]);
    const part = partOf((await draw()).markup, 'dates');
    expect(textOf(part)).toContain(`Example meeting ${t('events.cancelled')}`);
    expect(part).toContain('line-through');
  });

  test('a row’s name is one heading under the one it stands under, with a line, without one and in a month', async () => {
    const levels = (part: string): string[] =>
      [...part.matchAll(/<summary\b[\s\S]*?<\/summary>/g)].flatMap(
        (row) => /<h(\d)\b/.exec(row[0])?.[1] ?? [],
      );
    const of = async (options: Parameters<typeof draw>[0]): Promise<Set<string>> =>
      new Set(levels(partOf((await draw(options)).markup, 'dates')));
    // Under "Other dates", itself under the part's name; right under the part's name; under the month's.
    expect(await of({})).toEqual(new Set(['4']));
    expect(await of({ season: null })).toEqual(new Set(['3']));
    expect(await of({ query: '?month=2027-08' })).toEqual(new Set(['4']));
    // Nothing else is to come: the name "Other dates" would stand over the fold of the past ones alone.
    vi.mocked(publicSeasons).mockResolvedValue([SEASON]);
    vi.mocked(publicEvents).mockResolvedValue([GONE]);
    expect(await of({})).toEqual(new Set(['3']));
    const part = textOf(partOf((await draw()).markup, 'dates'));
    expect(part).not.toContain(t('ready.other'));
    expect(part).toContain(t('ready.past'));
  });

  test('a step of the editor’s that nobody translated is English to a screen reader too', async () => {
    vi.mocked(pageContent).mockImplementation((key) =>
      Promise.resolve(
        key === 'mission'
          ? ({
              ...RULES,
              key,
              blocks: [
                {
                  key: 'bsteps000001',
                  type: 'steps',
                  items: [{ label: { en: 'Meet your team' }, date: { en: '19 June 2027' } }],
                },
              ],
            } as never)
          : RULES,
      ),
    );
    const step = '<span lang="en">Meet your team</span>';
    expect(partOf((await draw({ locale: 'ro' })).markup, 'dates')).toContain(step);
    expect(partOf((await draw()).markup, 'dates')).not.toContain(step);
  });

  test('without a featured season there is no line, and the dates are all rows', async () => {
    const { markup } = await draw({ season: null });
    const part = partOf(markup, 'dates');
    expect(part).not.toContain('mp-line');
    expect(textOf(part)).not.toContain(t('ready.other'));
    expect(rows(part)).toContain('date-larkspur-2027-trainingDay');
  });

  test('the month has its own address at the same part, and shows the season’s days too', async () => {
    const list = partOf((await draw()).markup, 'dates');
    expect(linksOf(list).find((link) => link.text === t('ready.byMonth'))?.href).toBe(
      '/rules?view=month#month',
    );
    const month = partOf((await draw({ query: '?month=2027-08' })).markup, 'dates');
    expect(month).toContain('<table');
    expect(rows(month)).toEqual([
      'date-larkspur-2027-start',
      'date-larkspur-2027-end',
      'date-larkspur-2027-evaluationDay',
    ]);
    expect(linksOf(month).find((link) => link.text === t('ready.byList'))?.href).toBe(
      '/rules#dates',
    );
    expect(hrefs(month)).toContain('/rules?month=2027-09#month');
    // One month at a time: the rows of the list are not under it.
    expect(rows(month)).not.toContain(`event-${MEETING.id}`);
  });

  test('a month with nothing in it leads to the next date, at its row', async () => {
    const part = partOf((await draw({ query: '?month=2027-03' })).markup, 'dates');
    expect(textOf(part)).toContain(t('events.month.none'));
    expect(hrefs(part)).toContain(`/rules?month=2027-04#event-${MEETING.id}`);
  });

  test('the address of the subscription is the feed’s, in the page’s language, while a date is to come', async () => {
    const offered = partOf((await draw({ locale: 'ro' })).markup, 'dates');
    expect(hrefs(offered)).toContain('webcal://app.example.org/events.ics?lang=ro');
    expect(hrefs(offered)).toContain('https://app.example.org/events.ics?lang=ro');
    // The file holds the days of the seasons too: with no event to come it is still worth keeping.
    vi.mocked(publicEvents).mockResolvedValue([GONE]);
    expect((await draw()).markup).toContain('/events.ics');
    vi.mocked(publicSeasons).mockResolvedValue([]);
    expect((await draw()).markup).not.toContain('/events.ics');
  });
});

// ---------------------------------------------------------------------------------------------------------
// What to bring, the rules and the letter
// ---------------------------------------------------------------------------------------------------------

describe('what to bring and the rules', () => {
  test('hold every list of the page, the name of the part said once, and each at its old address', async () => {
    const { markup } = await draw();
    const bring = partOf(markup, 'bring');
    expect(textOf(bring)).toBe('What to bring A <b>towel</b> Dress A warm layer.');
    expect(bring).toContain('id="rule-iruleba0001"');
    expect(bring).not.toContain('<b>towel</b>');
    const rules = partOf(markup, 'rules');
    expect(textOf(rules)).toBe(
      'The rules We do Arrive on time. We do not Leave alone. ' +
        'Before you come The training day is on 10 July 2027.',
    );
    expect(rules).toContain('id="bcards000001"');
    expect(rules).toContain('id="rule-iruledo0001"');
    expect(rules).toMatch(/<h3[^>]*>\s*Before you come/);
  });

  test('a text takes the width of its part and breaks a word that is longer, so the page keeps its own', async () => {
    const text = /<div id="bwords000001"[^>]*>/.exec((await draw()).markup)?.[0] ?? '';
    expect(text).toMatch(/\bw-full\b/);
    expect(text).toMatch(/\bwrap-break-word\b/);
  });

  test('ask nothing of a person: no box to tick and no form', async () => {
    const { markup } = await draw();
    expect(partOf(markup, 'bring') + partOf(markup, 'rules')).not.toMatch(
      /<(?:input|form|button)\b/,
    );
  });

  test('a text in English on a page in another language says so', async () => {
    const { markup } = await draw({ locale: 'ro' });
    expect(partOf(markup, 'bring')).toMatch(/<li lang="en"/);
    expect(partOf(markup, 'rules')).toMatch(/<h3 lang="en"[^>]*>\s*We do\s*</);
    // The English name of a part, which nobody translated, is not said under the part's own.
    expect(textOf(partOf(markup, 'rules'))).not.toContain('The rules');
  });
});

describe('the letter for supporters', () => {
  test('is one link for each language it has, a file under its title, and no material below', async () => {
    const { markup } = await draw();
    const links = linksOf(partOf(markup, 'letter'));
    expect(links.map((link) => link.href)).toEqual([
      '/files/letter-en.pdf',
      'https://example.org/scrisoare',
    ]);
    expect(links[0]?.tag).toContain('download="Invented letter (EN).pdf"');
    expect(links[0]?.text).toContain(t('resources.public.language.en'));
    expect(partOf(markup, 'materials')).not.toContain('/files/letter-en.pdf');
    // The address that is no link of the site is on the page nowhere.
    expect(markup).not.toContain('javascript:');
  });

  test('is the visitor’s language first, and not there once the season gives thanks', async () => {
    const romanian = await draw({ locale: 'ro' });
    expect(hrefs(partOf(romanian.markup, 'letter'))[0]).toBe('https://example.org/scrisoare');
    const thanks = await draw({ season: { ...SEASON, state: 'thanks' } });
    expect(partOf(thanks.markup, 'letter')).toBe('');
    // It is a material like any other then, and still to be had.
    expect(partOf(thanks.markup, 'materials')).toContain('/files/letter-en.pdf');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The materials, and what travels in the address
// ---------------------------------------------------------------------------------------------------------

describe('the materials', () => {
  const shown = (part: string): number =>
    [...part.matchAll(/<li([^>]*)data-search-key/g)].filter(
      (row) => !/\shidden(?=[\s=>])/.test((row[1] ?? '').replace(/class="[^"]*"/, '')),
    ).length;

  test('say under their name which season they are from, with the way to the others', async () => {
    const old = { ...TAG, slug: 'aster-2025', name: { en: 'Aster Season' }, archived: true };
    vi.mocked(publicResources).mockResolvedValue([
      LESSON,
      { ...material('game', 'game'), seasons: [{ ...old, startsOn: '2025-08-01' }] },
    ]);
    const part = partOf((await draw()).markup, 'materials');
    // The column of the name, which ends where the one of the list begins (PagePart.astro).
    const side = part.slice(0, part.indexOf('<div class="flex min-w-0 flex-col items-start'));
    expect(textOf(side)).toMatch(/^Materials From Larkspur Season \. Earlier seasons /);
    expect(hrefs(side)).toContain('/rules?season=aster-2025&kind=all#materials');
    const past = partOf((await draw({ query: '?season=aster-2025' })).markup, 'materials');
    expect(textOf(past)).toMatch(/^Materials From Aster Season \. Other seasons /);
    expect(shown(past)).toBe(1);
  });

  test('show the first few with one link to them all, which lists every one', async () => {
    vi.mocked(publicResources).mockResolvedValue([LESSON, ...songs(9)]);
    const first = partOf((await draw()).markup, 'materials');
    expect(shown(first)).toBe(4);
    const all = linksOf(first).find((link) => link.text.includes('10'));
    expect(all?.href).toBe('/rules?season=larkspur-2027&kind=all#materials');
    const every = partOf(
      (await draw({ query: '?season=larkspur-2027&kind=all' })).markup,
      'materials',
    );
    expect(shown(every)).toBe(10);
  });

  test('a chip keeps the season and the words, stays at its part, and the search keeps the kind', async () => {
    vi.mocked(publicResources).mockResolvedValue([LESSON, ...songs(13)]);
    const query = '?season=larkspur-2027&kind=song&q=song';
    const part = partOf((await draw({ query })).markup, 'materials');
    expect(hrefs(part)).toContain('/rules?season=larkspur-2027&kind=lesson&q=song#materials');
    const form = /<form\b[\s\S]*?<\/form>/.exec(part)?.[0] ?? '';
    expect(form).toContain('action="/rules#materials"');
    expect(form).toMatch(/type="hidden"[^>]*name="kind"[^>]*value="song"/);
    expect(form).toMatch(/type="hidden"[^>]*name="season"[^>]*value="larkspur-2027"/);
    expect(form).toMatch(/type="search"[^>]*value="song"/);
  });

  test('the field finds the rows that are not shown yet: they are in the page, hidden', async () => {
    vi.mocked(publicResources).mockResolvedValue([LESSON, ...songs(13)]);
    const part = partOf((await draw()).markup, 'materials');
    expect(part.match(/data-search-key/g)).toHaveLength(14);
    expect(shown(part)).toBe(4);
  });

  test('a month asked for stays while the materials are filtered, and the other way round', async () => {
    vi.mocked(publicResources).mockResolvedValue([LESSON, ...songs(3)]);
    const { markup } = await draw({ query: '?month=2027-08&season=larkspur-2027&kind=song' });
    expect(hrefs(partOf(markup, 'materials'))).toContain(
      '/rules?month=2027-08&season=larkspur-2027&kind=lesson#materials',
    );
    const dates = hrefs(partOf(markup, 'dates'));
    expect(dates).toContain('/rules?month=2027-09&season=larkspur-2027&kind=song#month');
    expect(dates).toContain('/rules?season=larkspur-2027&kind=song#dates');
  });
});
