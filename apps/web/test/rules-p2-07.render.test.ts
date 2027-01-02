/**
 * Rules of P2-07 that live in the public site (docs/hardening.md, "P2-07 — events, calendar views, feeds"):
 * the view an address asks of the dates (`calendarViewOf`), the public events counting as the page's content,
 * and the Subscribe and Download links, on Get ready now, appearing only with a public event. Events and seasons are given to
 * the page by replacing its readers; names are invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { PublishedPage } from '@platform/content/public';
import { translator } from '@platform/i18n';
import type { PublicEvent } from '@platform/season/events/public';

import { calendarViewOf, loadCalendarPage } from '../src/calendar.ts';
import type * as ContentModule from '../src/content.ts';
import { pageContent } from '../src/content.ts';
import type * as EventsModule from '../src/events.ts';
import { publicEvents } from '../src/events.ts';
import ReadyPage from '../src/pages/rules.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ResourcesModule from '../src/resources.ts';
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
  return { ...original, publicSeasons: vi.fn(() => Promise.resolve([])) };
});

vi.mock('../src/events.ts', async (importOriginal) => {
  const original = await importOriginal<typeof EventsModule>();
  return { ...original, publicEvents: vi.fn(() => Promise.resolve([])) };
});

// Get ready reads the materials too; these tests draw it without any.
vi.mock('../src/resources.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ResourcesModule>();
  return { ...original, publicResources: () => Promise.resolve([]) };
});

vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn(() => Promise.resolve(null)) };
});

const NOW = new Date('2027-06-15T09:00:00Z');

const EVENT: PublicEvent = {
  id: '5eed0007-0000-4000-8000-000000000001',
  kind: 'meeting',
  title: { en: 'Example open meeting' },
  description: null,
  place: null,
  startsAt: new Date('2099-07-10T15:00:00Z'),
  endsAt: new Date('2099-07-10T17:00:00Z'),
  allDay: false,
  timeZone: 'Europe/Bucharest',
  cancelled: false,
  seasonName: null,
  regionName: null,
  version: 1,
  updatedAt: new Date('2027-01-01T00:00:00Z'),
};

/** A published revision of the page, so that the page is drawn whether or not it lists an event. */
const WORDS: PublishedPage = {
  key: 'rules',
  publishedAt: new Date('2026-11-30T10:00:00Z'),
  blocks: [
    { key: 'brich000001', type: 'rich_text', body: { en: 'An invented word on the year.' } },
  ],
  skipped: [],
  images: new Map(),
};

beforeEach(() => {
  vi.mocked(publicSeasons).mockReset().mockResolvedValue([]);
  vi.mocked(publicEvents).mockReset().mockResolvedValue([]);
  vi.mocked(pageContent).mockReset().mockResolvedValue(null);
});

describe('calendarViewOf', () => {
  const view = (query: string, now = NOW) =>
    calendarViewOf(new URL(`https://www.example.org/calendar${query}`), now);

  test('?month=YYYY-MM and ?view=month give the month view; anything else gives the list', () => {
    expect(view('?month=2027-07')).toEqual({ view: 'month', month: { year: 2027, month: 7 } });
    // The month of `now` where the organisation is when only the view is named.
    expect(view('?view=month')).toEqual({ view: 'month', month: { year: 2027, month: 6 } });
    expect(view('?view=month', new Date('2027-06-30T21:30:00Z'))).toEqual({
      view: 'month',
      month: { year: 2027, month: 7 },
    });
    // A named month wins over the view's name.
    expect(view('?view=month&month=2028-02')).toEqual({
      view: 'month',
      month: { year: 2028, month: 2 },
    });
    expect(view('')).toEqual({ view: 'list' });
    expect(view('?view=list')).toEqual({ view: 'list' });
    expect(view('?view=week')).toEqual({ view: 'list' });
    expect(view('?month=2027-13')).toEqual({ view: 'list' });
    expect(view('?month=2027-7')).toEqual({ view: 'list' });
    expect(view('?month=July')).toEqual({ view: 'list' });
    expect(view('?month=')).toEqual({ view: 'list' });
  });
});

describe('the public events count as the content of /calendar', () => {
  const load = (events: PublicEvent[]) =>
    loadCalendarPage({
      locale: 'en',
      organisation: 'Lantern Hollow Fellowship',
      now: NOW,
      readers: {
        publicSeasons: () => Promise.resolve([]),
        publicEvents: () => Promise.resolve(events),
        pageContent: () => Promise.resolve(null),
        featuredSeason: () => Promise.resolve(null),
      },
    });

  test('a public event with no season and no revision gives a published page, none gives an empty one', async () => {
    expect((await load([])).state).toBe('empty');
    const page = await load([EVENT]);
    expect(page.state).toBe('published');
    if (page.state === 'published')
      expect(page.events.map((event) => event.id)).toEqual([EVENT.id]);
  });
});

describe('Subscribe and Download beside the dates of Get ready', () => {
  const t = translator('en');

  async function render(): Promise<string> {
    const container = await AstroContainer.create();
    const response = await container.renderToResponse(ReadyPage, {
      locals: {
        ...testLocals('en', { path: '/rules', settings: testSettings({ WEB_ROBOTS: 'index' }) }),
        featured: Promise.resolve(null),
      },
      request: new Request('https://www.example.org/rules'),
    });
    return response.text();
  }

  test('are offered with a public event and not without one', async () => {
    vi.mocked(pageContent).mockResolvedValue(WORDS);
    const without = await render();
    // The control: the page is drawn with its own words, and offers nothing without an event.
    expect(without).toContain('An invented word on the year.');
    expect(without).not.toContain(t('events.public.download'));
    expect(without).not.toContain('/events.ics');

    vi.mocked(publicEvents).mockResolvedValue([EVENT]);
    const withEvent = await render();
    expect(withEvent).toContain(t('events.public.download'));
    expect(withEvent).toContain(t('events.public.subscribe'));
    expect(withEvent).toContain('/events.ics');
    expect(withEvent).toContain('webcal:');
  });
});
