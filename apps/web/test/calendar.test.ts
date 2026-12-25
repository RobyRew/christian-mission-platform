/**
 * The key dates of the seasons (docs/slices/P1-S2.md, acceptance tests 2 to 7 and 9; `SEASON_DAYS` and
 * `ownContent` of "The pieces"): `keyDates`, `calendarSeasons` and `loadCalendarPage` with a clock and
 * readers the test gives, the entry of the page in the routes, the navigation and the page keys, and its
 * words. No database: calendar.integration.test.ts reads one.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import { type Block, PAGE_KEYS, type PageKey } from '@platform/content/blocks';
import { siteDateLocale } from '@platform/content/dates';
import type { PublishedPage } from '@platform/content/public';
import { seasonValues } from '@platform/core/season/variables';
import { startLine } from '@platform/home/countdown';
import {
  holesOf,
  type Locale,
  LOCALES,
  type MessageKey,
  MESSAGES,
  translate,
} from '@platform/i18n';
import { factsOf, type PublicSeason } from '@platform/season/public';

import {
  calendarReadersFor,
  calendarSeasons,
  keyDates,
  loadCalendarPage,
} from '../src/calendar.ts';
import { ContentReadError } from '../src/content.ts';
import { loadContentPage } from '../src/content-page.ts';
import { SEASON_DAYS } from '../src/mission.ts';
import { navigation } from '../src/navigation.ts';
import { methodsFor, PAGE_PATHS, ROUTE_FILES, ROUTES } from '../src/routes.ts';
import { SeasonReadError } from '../src/season.ts';

const ORGANISATION = 'Example Mission';

/** A moment before every day of the seasons below. */
const BEFORE = new Date('2026-12-01T12:00:00Z');

/** An invented season in Bucharest whose days are all given, each on a day of its own. */
function season(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'larkspur-summer-2027',
    name: {
      en: 'Larkspur Summer Season',
      ro: 'Sezonul de vară Larkspur',
      es: 'Temporada de verano Larkspur',
    },
    place: null,
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-15',
    endsOn: '2027-07-25',
    evaluationDay: '2027-09-05',
    answersOn: '2027-06-10',
    contributionDueOn: '2027-06-30',
    travelDueOn: '2027-07-05',
    statedAge: null,
    startHour: '09:30',
    startsAt: new Date('2027-07-15T06:30:00Z'),
    trainingVenue: 'Hall of the Example Church',
    trainingAddress: '12 Meadow Lane, Exampletown',
    trainingHour: '11:00',
    hero: null,
    words: null,
    costs: [],
    ...overrides,
  };
}

/** A second public season, not featured, with a Romanian name missing. */
function autumn(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return season({
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    slug: 'willow-autumn-2027',
    name: { en: 'Willow Autumn Season', es: 'Temporada de otoño Willow' },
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
    startHour: null,
    startsAt: new Date('2027-10-10T07:00:00Z'),
    ...overrides,
  });
}

type Dates = ReturnType<typeof keyDates>['dates'];

/** Each date as its day and its label, so that an order is compared in one look. */
function lines(dates: Dates): [string, MessageKey][] {
  return dates.map(({ day, label }) => [day, label]);
}

/** The entry of the day labelled `label`; the test fails without one. */
function entry(dates: Dates, label: MessageKey): Dates[number] {
  const found = dates.find((date) => date.label === label);
  if (found === undefined) throw new Error(`no entry ${label}`);
  return found;
}

/** The labels of the days already gone for `given` at `now`. */
function pastLabels(given: PublicSeason, now: string): MessageKey[] {
  return keyDates(given, 'en', new Date(now))
    .dates.filter((date) => date.past)
    .map((date) => date.label);
}

const ZONE = process.env['TZ'];
afterEach(() => {
  if (ZONE === undefined) delete process.env['TZ'];
  else process.env['TZ'] = ZONE;
});

// ---------------------------------------------------------------------------------------------------------
// The list of the days
// ---------------------------------------------------------------------------------------------------------

describe('SEASON_DAYS', () => {
  test('holds the six days of SEA-01, then the three a season promises, each with its field and label', () => {
    expect(SEASON_DAYS.map(({ variable, label, field }) => [variable, label, field])).toEqual([
      ['season.registration_opens', 'mission.date.registrationOpens', 'registrationOpensOn'],
      ['season.registration_closes', 'mission.date.registrationCloses', 'registrationClosesOn'],
      ['season.training_day', 'mission.date.trainingDay', 'trainingDay'],
      ['season.start', 'mission.date.start', 'startsOn'],
      ['season.end', 'mission.date.end', 'endsOn'],
      ['season.evaluation_day', 'mission.date.evaluationDay', 'evaluationDay'],
      // docs/slices/P1-22.md, P-297.
      ['season.answers_by', 'mission.date.answersBy', 'answersOn'],
      ['season.contribution_due', 'mission.date.contributionDue', 'contributionDueOn'],
      ['season.travel_due', 'mission.date.travelDue', 'travelDueOn'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 2
// ---------------------------------------------------------------------------------------------------------

describe('test 2: the order of the days', () => {
  test('every day of the season, by day, each under its own label', () => {
    expect(lines(keyDates(season(), 'en', BEFORE).dates)).toEqual([
      ['2027-01-15', 'mission.date.registrationOpens'],
      ['2027-05-31', 'mission.date.registrationCloses'],
      ['2027-06-10', 'mission.date.answersBy'],
      ['2027-06-20', 'mission.date.trainingDay'],
      ['2027-06-30', 'mission.date.contributionDue'],
      ['2027-07-05', 'mission.date.travelDue'],
      ['2027-07-15', 'mission.date.start'],
      ['2027-07-25', 'mission.date.end'],
      ['2027-09-05', 'mission.date.evaluationDay'],
    ]);
  });

  test('a training day and a start on one date keep the training first', () => {
    const { dates } = keyDates(season({ trainingDay: '2027-07-15' }), 'en', BEFORE);
    expect(lines(dates).slice(5, 7)).toEqual([
      ['2027-07-15', 'mission.date.trainingDay'],
      ['2027-07-15', 'mission.date.start'],
    ]);
  });

  test('every day on one date keeps the whole fixed order', () => {
    const day = '2027-07-15';
    const { dates } = keyDates(
      season({
        registrationOpensOn: day,
        registrationClosesOn: day,
        trainingDay: day,
        endsOn: day,
        evaluationDay: day,
        answersOn: day,
        contributionDueOn: day,
        travelDueOn: day,
      }),
      'en',
      BEFORE,
    );
    expect(lines(dates)).toEqual(SEASON_DAYS.map(({ label }) => [day, label]));
  });

  test('a day typed earlier than one before it in the fixed order moves before it', () => {
    const { dates } = keyDates(
      season({ trainingDay: '2027-08-01', evaluationDay: '2027-03-02' }),
      'en',
      BEFORE,
    );
    expect(lines(dates)).toEqual([
      ['2027-01-15', 'mission.date.registrationOpens'],
      ['2027-03-02', 'mission.date.evaluationDay'],
      ['2027-05-31', 'mission.date.registrationCloses'],
      ['2027-06-10', 'mission.date.answersBy'],
      ['2027-06-30', 'mission.date.contributionDue'],
      ['2027-07-05', 'mission.date.travelDue'],
      ['2027-07-15', 'mission.date.start'],
      ['2027-07-25', 'mission.date.end'],
      ['2027-08-01', 'mission.date.trainingDay'],
    ]);
  });

  test('a missing day is omitted, and a season with none has an empty list', () => {
    expect(lines(keyDates(autumn(), 'en', BEFORE).dates)).toEqual([
      ['2027-08-01', 'mission.date.registrationOpens'],
      ['2027-10-10', 'mission.date.start'],
      ['2027-10-17', 'mission.date.end'],
    ]);
    const none = autumn({
      registrationOpensOn: null,
      startsOn: null,
      endsOn: null,
      startsAt: null,
    });
    expect(keyDates(none, 'en', BEFORE).dates).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 3
// ---------------------------------------------------------------------------------------------------------

describe('test 3: a day as it is written', () => {
  test.each(LOCALES)('is the date and the weekday of seasonValues in %s', (locale) => {
    const given = season();
    // The public site writes its days in its own date locale (English day-month, P-284).
    const values = seasonValues(factsOf(given), locale);
    const { dates } = keyDates(given, locale, BEFORE);
    expect(dates).toHaveLength(SEASON_DAYS.length);
    for (const { variable, label, field } of SEASON_DAYS) {
      const written = values.get(variable);
      const weekday = values.get(`${variable}.weekday`);
      expect([label, written === undefined, weekday === undefined]).toEqual([label, false, false]);
      expect(entry(dates, label)).toMatchObject({ day: given[field], date: written, weekday });
    }
  });

  test('is the calendar day in words: 15 July 2027, a Thursday, in each language', () => {
    const start = (locale: Locale): Dates[number] =>
      entry(keyDates(season(), locale, BEFORE).dates, 'mission.date.start');
    expect(start('en')).toMatchObject({ date: '15 July 2027', weekday: 'Thursday' });
    expect(start('ro')).toMatchObject({ date: '15 iulie 2027', weekday: 'joi' });
    expect(start('es')).toMatchObject({ date: '15 de julio de 2027', weekday: 'jueves' });
  });

  test('is the same day with the process west of the season', () => {
    const before = keyDates(season(), 'en', BEFORE).dates;
    process.env['TZ'] = 'America/Los_Angeles';
    // The process reads the midnight of a day in UTC as the day before: the change of zone took.
    expect(new Date('2027-07-15T00:00:00Z').getDate()).toBe(14);
    expect(keyDates(season(), 'en', BEFORE).dates).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 4
// ---------------------------------------------------------------------------------------------------------

describe('test 4: a day already gone', () => {
  const UNTIL_TRAINING: MessageKey[] = [
    'mission.date.registrationOpens',
    'mission.date.registrationCloses',
    'mission.date.answersBy',
    'mission.date.trainingDay',
    'mission.date.contributionDue',
    'mission.date.travelDue',
  ];
  const WITH_START: MessageKey[] = [...UNTIL_TRAINING, 'mission.date.start'];

  test.each([
    ['the zone of the run', undefined],
    ['west of UTC', 'America/Los_Angeles'],
    ['east of the season', 'Pacific/Kiritimati'],
  ])('ends with the day in the season’s zone, with the process in %s', (_name, zone) => {
    if (zone !== undefined) process.env['TZ'] = zone;
    // 23:59:59 on 15 July in Bucharest: the start day is today, which is not past.
    expect(pastLabels(season(), '2027-07-15T20:59:59Z')).toEqual(UNTIL_TRAINING);
    // Midnight there: it is.
    expect(pastLabels(season(), '2027-07-15T21:00:00Z')).toEqual(WITH_START);
  });

  test('follows the zone of the season, not one zone for all', () => {
    // 21:00 UTC on 15 July is still 15 July in Los Angeles.
    const west = season({ timeZone: 'America/Los_Angeles' });
    expect(pastLabels(west, '2027-07-15T21:00:00Z')).toEqual(UNTIL_TRAINING);
    expect(pastLabels(west, '2027-07-16T06:59:59Z')).toEqual(UNTIL_TRAINING);
    expect(pastLabels(west, '2027-07-16T07:00:00Z')).toEqual(WITH_START);
  });

  test('a day after today is not past, and with every day gone each one is', () => {
    expect(pastLabels(season(), '2027-01-14T12:00:00Z')).toEqual([]);
    expect(pastLabels(season(), '2028-01-01T12:00:00Z').sort()).toEqual(
      SEASON_DAYS.map(({ label }) => label).sort(),
    );
  });

  test('a year that begins is later than every day of the year before', () => {
    const turn = season({ evaluationDay: '2027-12-31' });
    expect(pastLabels(turn, '2027-12-31T21:59:59Z')).not.toContain('mission.date.evaluationDay');
    expect(pastLabels(turn, '2027-12-31T22:00:00Z')).toContain('mission.date.evaluationDay');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 5
// ---------------------------------------------------------------------------------------------------------

describe('test 5: the start hour', () => {
  test.each(LOCALES)(
    'is on the start entry alone, as the start line writes it, in %s',
    (locale) => {
      for (const given of [season(), autumn(), season({ timeZone: 'America/Mexico_City' })]) {
        const { dates } = keyDates(given, locale, BEFORE);
        expect(dates.filter((date) => date.start !== undefined).map((date) => date.label)).toEqual([
          'mission.date.start',
        ]);
        const { start } = entry(dates, 'mission.date.start');
        if (start === undefined || given.startsAt === null) throw new Error('no start instant');
        expect(start.instant).toBe(given.startsAt.toISOString());
        const { timeZone } = given;
        expect(startLine(given.startsAt, timeZone, locale)).toBe(
          translate(locale, 'home.countdown.startsZone', {
            date: new Intl.DateTimeFormat(siteDateLocale(locale), {
              dateStyle: 'long',
              timeZone,
            }).format(given.startsAt),
            time: start.time,
            zone: start.zone,
          }),
        );
      }
    },
  );

  test('is the season’s hour in its zone, with the zone named', () => {
    const start = entry(keyDates(season(), 'ro', BEFORE).dates, 'mission.date.start').start;
    expect(start).toMatchObject({ instant: '2027-07-15T06:30:00.000Z', zone: 'GMT+3' });
    expect(start?.time).toMatch(/^0?9:30$/);
  });

  test('is 10:00 for a season without a start hour, whose instant the view gives', () => {
    const start = entry(keyDates(autumn(), 'ro', BEFORE).dates, 'mission.date.start').start;
    expect(start).toEqual({
      instant: '2027-10-10T07:00:00.000Z',
      time: '10:00',
      zone: 'GMT+3',
    });
  });

  test('is absent for a season without a start instant', () => {
    const { dates } = keyDates(season({ startsAt: null }), 'en', BEFORE);
    expect(entry(dates, 'mission.date.start').day).toBe('2027-07-15');
    expect(dates.some((date) => date.start !== undefined)).toBe(false);
  });

  test('is absent with the start day: no other entry takes it', () => {
    const { dates } = keyDates(season({ startsOn: null }), 'en', BEFORE);
    expect(dates.map((date) => date.label)).not.toContain('mission.date.start');
    expect(dates.some((date) => date.start !== undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 6
// ---------------------------------------------------------------------------------------------------------

describe('test 6: calendarSeasons', () => {
  const past = autumn({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', slug: 'amber-spring-2026' });

  test('keeps the order given, whatever the days, the names or the ids say', () => {
    const slugs = (given: PublicSeason[]): string[] =>
      calendarSeasons(given, 'en', BEFORE).map(({ slug }) => slug);
    expect(slugs([season(), autumn(), past])).toEqual([
      'larkspur-summer-2027',
      'willow-autumn-2027',
      'amber-spring-2026',
    ]);
    expect(slugs([past, autumn(), season()])).toEqual([
      'amber-spring-2026',
      'willow-autumn-2027',
      'larkspur-summer-2027',
    ]);
    expect(slugs([])).toEqual([]);
  });

  test('gives each season its id, its name and its own days', () => {
    const [first, second] = calendarSeasons([season(), autumn()], 'en', BEFORE);
    expect(first).toMatchObject({
      id: season().id,
      name: 'Larkspur Summer Season',
      featured: true,
    });
    expect(second).toMatchObject({
      id: autumn().id,
      name: 'Willow Autumn Season',
      featured: false,
    });
    expect(first?.dates).toEqual(keyDates(season(), 'en', BEFORE).dates);
    expect(second?.dates).toEqual(keyDates(autumn(), 'en', BEFORE).dates);
  });

  test('writes a name in the locale, and the English one where the locale lacks it', () => {
    const names = (locale: Locale): string[] =>
      calendarSeasons([season(), autumn()], locale, BEFORE).map(({ name }) => name);
    expect(names('es')).toEqual(['Temporada de verano Larkspur', 'Temporada de otoño Willow']);
    expect(names('ro')).toEqual(['Sezonul de vară Larkspur', 'Willow Autumn Season']);
  });

  test('marks the days of each season by its own zone', () => {
    const at = new Date('2027-07-15T21:00:00Z');
    const seasons = calendarSeasons([season(), season({ timeZone: 'UTC' })], 'en', at);
    expect(seasons.map(({ dates }) => entry(dates, 'mission.date.start').past)).toEqual([
      true,
      false,
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 7
// ---------------------------------------------------------------------------------------------------------

const RICH_TEXT: Block = {
  key: 'brich000001',
  type: 'rich_text',
  body: { en: 'The mission begins on {season.start}.' },
};

function page(blocks: Block[]): PublishedPage {
  return {
    key: 'calendar',
    publishedAt: new Date('2026-11-30T10:00:00Z'),
    blocks,
    skipped: [],
    images: new Map(),
  };
}

/** Readers that answer with `content`, `seasons` and the featured one among them. */
function readers(content: PublishedPage | null, seasons: PublicSeason[]) {
  return {
    pageContent: vi.fn<(key: PageKey) => Promise<PublishedPage | null>>(() =>
      Promise.resolve(content),
    ),
    featuredSeason: vi.fn<() => Promise<PublicSeason | null>>(() =>
      Promise.resolve(seasons.find(({ featured }) => featured) ?? null),
    ),
    publicSeasons: vi.fn<() => Promise<PublicSeason[]>>(() => Promise.resolve(seasons)),
  };
}

/** A reading that fails with `error`. */
function refused(error: Error): Promise<never> {
  return Promise.reject(error);
}

function load(
  given: ReturnType<typeof readers>,
  locale: Locale = 'en',
): ReturnType<typeof loadCalendarPage> {
  return loadCalendarPage({
    locale,
    organisation: ORGANISATION,
    now: BEFORE,
    readers: given,
  });
}

describe('test 7: loadCalendarPage', () => {
  test('seasons and no revision: published with no blocks and the seasons', async () => {
    const result = await load(readers(null, [season(), autumn()]));
    expect(result.state).toBe('published');
    if (result.state !== 'published' || result.result.state !== 'published') {
      throw new Error('the page is not published');
    }
    expect(result.seasons).toEqual(calendarSeasons([season(), autumn()], 'en', BEFORE));
    const { view } = result.result;
    expect(view.key).toBe('calendar');
    expect(view.blocks).toEqual([]);
    expect(view.heading).toBe('Calendar');
    expect(view.title).toBe('Calendar · Example Mission');
    expect(view.description).toBe(translate('en', 'pages.calendar.description'));
  });

  test('a public season that is not featured is content too', async () => {
    const result = await load(readers(null, [autumn()]));
    expect(result.state).toBe('published');
    if (result.state !== 'published' || result.result.state !== 'published') {
      throw new Error('the page is not published');
    }
    expect(result.seasons.map(({ slug }) => slug)).toEqual(['willow-autumn-2027']);
    expect(result.result.view.season).toBeNull();
    expect(result.result.view.values.size).toBe(0);
  });

  test('a revision and no season: published with the blocks and no season', async () => {
    const result = await load(readers(page([RICH_TEXT]), []));
    expect(result.state).toBe('published');
    if (result.state !== 'published' || result.result.state !== 'published') {
      throw new Error('the page is not published');
    }
    expect(result.seasons).toEqual([]);
    expect(result.result.view.blocks).toEqual([RICH_TEXT]);
  });

  test.each(LOCALES)('neither: empty, under the page’s name in %s', async (locale) => {
    const name = translate(locale, 'nav.calendar');
    expect(await load(readers(null, []), locale)).toEqual({
      state: 'empty',
      result: {
        state: 'empty',
        title: `${name} · Example Mission`,
        heading: name,
        description: translate(locale, 'pages.calendar.description'),
      },
    });
  });

  test('the values of the blocks are the featured season’s, wherever it stands', async () => {
    const result = await load(readers(page([RICH_TEXT]), [autumn(), season()]), 'ro');
    if (result.state !== 'published' || result.result.state !== 'published') {
      throw new Error('the page is not published');
    }
    expect(result.result.view.season).toEqual(season());
    expect(Object.fromEntries(result.result.view.values)).toEqual(
      Object.fromEntries(seasonValues(factsOf(season()), 'ro')),
    );
  });

  test('reads the page `calendar`, the seasons and the featured one once each', async () => {
    const given = readers(page([RICH_TEXT]), [season()]);
    await load(given);
    expect(given.pageContent.mock.calls).toEqual([['calendar']]);
    expect(given.publicSeasons).toHaveBeenCalledTimes(1);
    expect(given.featuredSeason).toHaveBeenCalledTimes(1);
  });

  test('marks the past by the clock it is given, and by the process’s without one', async () => {
    const gone = season({ registrationOpensOn: '2001-02-03', evaluationDay: '2999-01-01' });
    const options = { locale: 'en', organisation: ORGANISATION } as const;
    const past = async (now?: Date): Promise<MessageKey[]> => {
      const result = await loadCalendarPage({
        ...options,
        ...(now === undefined ? {} : { now }),
        readers: readers(null, [gone]),
      });
      if (result.state !== 'published') throw new Error('the page is not published');
      return (result.seasons[0]?.dates ?? []).filter((date) => date.past).map(({ label }) => label);
    };
    expect(await past(new Date('2001-01-01T12:00:00Z'))).toEqual([]);
    const now = await past();
    expect(now).toContain('mission.date.registrationOpens');
    expect(now).not.toContain('mission.date.evaluationDay');
  });

  test.each([
    ['publicSeasons', new SeasonReadError('public_seasons', 'ECONNREFUSED')],
    ['featuredSeason', new SeasonReadError('featured_season', '57P01')],
    ['pageContent', new ContentReadError('calendar', null)],
  ] as const)('a failed reading of %s gives `failed`', async (name, failure) => {
    const given = readers(page([RICH_TEXT]), [season()]);
    given[name].mockImplementation(() => refused(failure));
    expect(await load(given)).toEqual({ state: 'failed' });
  });

  test.each(['publicSeasons', 'featuredSeason', 'pageContent'] as const)(
    'an error of %s that is no failed reading is not hidden as one',
    async (name) => {
      const given = readers(page([RICH_TEXT]), [season()]);
      given[name].mockImplementation(() => refused(new TypeError('an invented fault')));
      await expect(load(given)).rejects.toThrow('an invented fault');
    },
  );

  test('calendarReadersFor takes the featured season of the request', async () => {
    const given = season();
    const found = await calendarReadersFor({
      featured: Promise.resolve(given),
    }).featuredSeason();
    expect(found).toBe(given);
  });
});

describe('decision 11: the content of a page’s own', () => {
  const options = {
    key: 'calendar',
    name: 'nav.calendar',
    locale: 'en',
    organisation: ORGANISATION,
  } as const;

  test('counts as content when the page says so, and not otherwise', async () => {
    const given = readers(null, []);
    const state = async (own: { ownContent?: boolean }): Promise<string> =>
      (await loadContentPage({ ...options, ...own, readers: given })).state;
    expect(await state({ ownContent: true })).toBe('published');
    expect(await state({ ownContent: false })).toBe('empty');
    expect(await state({})).toBe('empty');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 9
// ---------------------------------------------------------------------------------------------------------

describe('test 9: the page in the routes, the navigation and the page keys', () => {
  test('/calendar is listed with GET alone and answered by its page file', () => {
    expect(ROUTES['/calendar']).toEqual(['GET']);
    expect(methodsFor(ROUTES, '/calendar')).toEqual(['GET', 'HEAD']);
    expect(ROUTES['/calendar/[date].ics']).toEqual(['GET']);
    expect(ROUTE_FILES).toContain('./pages/calendar.astro');
    expect(ROUTE_FILES).toContain('./pages/calendar/[date].ics.ts');
    expect(PAGE_PATHS).toContain('/calendar');
  });

  test('joins the site group after Rules & preparation and leaves the bar as it was', () => {
    const names = (pages: readonly { name: string }[]): string[] => pages.map(({ name }) => name);
    const pages = ['/about', '/get-involved', '/mission', '/privacy', '/rules', '/terms'];
    for (const beside of [pages, [...pages, '/resources', '/contact']]) {
      const without = navigation(new Set(beside));
      const found = navigation(new Set([...beside, '/calendar']));
      expect(names(found.bar)).toEqual(names(without.bar));
      expect(names(found.bar)).not.toContain('nav.calendar');
      expect(names(found.legal)).toEqual(names(without.legal));
      const site = names(without.site);
      site.splice(site.indexOf('nav.rules') + 1, 0, 'nav.calendar');
      expect(names(found.site)).toEqual(site);
    }
  });

  test('`calendar` is a page key, after `rules`', () => {
    expect(PAGE_KEYS).toContain('calendar');
    expect(PAGE_KEYS.indexOf('calendar')).toBe(PAGE_KEYS.indexOf('rules') + 1);
  });
});

describe('test 9: the words of the page', () => {
  const WORDS: Partial<Record<MessageKey, string>> = {
    'pages.calendar.description':
      'The key dates of each season, from registration to the evaluation day.',
    'calendar.none': 'There are no dates to show yet.',
    'calendar.past': 'Past',
    'home.prepare.calendar': 'Every key date of the season, from registration to the mission.',
  };
  const KEYS = Object.keys(WORDS) as MessageKey[];

  test('are the English of the slice', () => {
    expect(Object.fromEntries(KEYS.map((key) => [key, MESSAGES.en[key]]))).toEqual(WORDS);
  });

  test.each(['ro', 'es'] as const)('are held in %s with the same holes', (locale) => {
    for (const key of KEYS) {
      const text = MESSAGES[locale][key];
      expect([key, typeof text, text === MESSAGES.en[key]]).toEqual([key, 'string', false]);
      expect([key, [...holesOf(text ?? '')].sort()]).toEqual([
        key,
        [...holesOf(MESSAGES.en[key] ?? '')].sort(),
      ]);
    }
  });

  test('name nothing of the full calendar: no event, feed, download or month', () => {
    const keys = (Object.keys(MESSAGES.en) as MessageKey[]).filter(
      (key) => key.startsWith('calendar.') || key === 'home.prepare.calendar',
    );
    expect(keys.length).toBeGreaterThanOrEqual(3);
    for (const key of keys) {
      expect(MESSAGES.en[key], key).not.toMatch(/event|subscri|feed|download|\.ics|month/i);
    }
  });
});
