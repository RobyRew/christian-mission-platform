// Figures as it is drawn (src/components/reports/Figures.astro; docs/slices/P1-22.md, 3.4; docs/slices/P1-23.md, section
// 4): the headline and the weeks with last season as a quiet line, the numbers as a table, one list of bars, and what
// "More figures" holds; a part that cannot be read; and the old addresses, one of which takes the choice of the weekly
// email. What a reader is given is counted by the database and tested in packages/db; here it is given.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { ReportError } from '@platform/db/reports/errors';
import type * as PrefsOf from '@platform/db/reports/prefs';
import type * as StatisticsOf from '@platform/db/reports/statistics';
import type { Locale } from '@platform/i18n';

import type * as LoadOf from '../src/components/reports/load.ts';
import OldPage from '../src/pages/admin/statistics/index.astro';
import OldSeasonsPage from '../src/pages/admin/statistics/seasons.astro';
import FiguresPage from '../src/pages/people/figures.astro';
import type * as PersonOf from '../src/portal/person.ts';
import { FIGURES, LAST, NAMES, PACE, SEASONS, THIS } from './support/figures-world.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import { DIRECTOR, personOf, shellLocals, type Someone } from './support/shell-world.ts';

const world = vi.hoisted(
  (): {
    who: unknown;
    figures: unknown;
    pace: unknown;
    returning: unknown;
    seasons: unknown;
    asked: unknown[];
    set: unknown[];
    refuse: Error | undefined;
  } => ({
    who: undefined,
    figures: undefined,
    pace: undefined,
    returning: undefined,
    seasons: undefined,
    asked: [],
    set: [],
    refuse: undefined,
  }),
);
const given = (value: unknown): Promise<never> =>
  value instanceof Error ? Promise.reject(value) : Promise.resolve(value as never);

vi.mock('../src/portal/person.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof PersonOf>()),
  portalPerson: () => Promise.resolve(personOf(world.who as Someone)),
}));
vi.mock('../src/components/reports/load.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof LoadOf>()),
  regionNames: () => Promise.resolve(NAMES),
}));
vi.mock('@platform/db/reports/statistics', async (importOriginal) => ({
  ...(await importOriginal<typeof StatisticsOf>()),
  readApplicationFigures: (_: unknown, season: unknown) => {
    world.asked.push(season);
    return given(world.figures);
  },
  readSeasonPace: () => given(world.pace),
  readReturning: () => given(world.returning),
  readSeasonComparison: () => given(world.seasons),
}));
vi.mock('@platform/db/reports/prefs', async (importOriginal) => ({
  ...(await importOriginal<typeof PrefsOf>()),
  readReportPrefs: () => Promise.resolve({ statistics: 'weekly', health: 'off' }),
  setReportPref: (_: unknown, __: unknown, pref: unknown) => {
    if (world.refuse !== undefined) return Promise.reject(world.refuse);
    world.set.push(pref);
    return Promise.resolve();
  },
}));

interface Ask {
  who?: Someone;
  path?: string;
  locale?: Locale;
  page?: unknown;
  form?: Record<string, string>;
}

async function draw(ask: Ask = {}): Promise<{ body: string; status: number; led?: string }> {
  const { who = DIRECTOR, path = '/people/figures', locale = 'en', form } = ask;
  world.who = who;
  const url = new URL(path, 'https://app.example.org');
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = shellLocals(who, {});
  const posted = form === undefined ? undefined : new URLSearchParams(form).toString();
  const headers = {
    'content-type': 'application/x-www-form-urlencoded',
    'content-length': String(Buffer.byteLength(posted ?? '')),
    origin: 'https://app.example.org',
  };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    (ask.page ?? FiguresPage) as never,
    {
      request: new Request(
        url,
        posted === undefined ? {} : { method: 'POST', body: posted, headers },
      ),
      routePattern: url.pathname,
      locals,
      partial: false,
    } as never,
  );
  const led = locals.seeOther;
  return {
    body: await response.text(),
    status: response.status,
    ...(led === undefined ? {} : { led }),
  };
}

const groupOf = (body: string, id: string): string =>
  elementOf(body, 'section', `aria-labelledby="${id}"`);
const moreOf = (body: string): string => body.slice(body.indexOf('<details class="fg-more"'));

beforeEach(() => {
  world.figures = FIGURES;
  world.pace = PACE;
  world.returning = { first: 37, before: 23 };
  world.seasons = SEASONS;
  world.asked = [];
  world.set = [];
  world.refuse = undefined;
});

describe('the weeks', () => {
  test('of the season in the frame, under how many there are against last season', async () => {
    const { body, status } = await draw();
    expect(status).toBe(200);
    expect(world.asked).toEqual([THIS]);
    const weeks = groupOf(body, 'fg-weeks');
    expect(wordsOf(weeks)).toMatch(
      /^60 applications, 11 more than last season at this point Sent each week since registration opened This season Last season /,
    );
    expect(weeks.match(/class="fg-week"/g)).toHaveLength(14);
    expect(weeks).toContain('<title>Week from 1 February: 9. Last season: 5</title>');
    // Weeks of last season with the same number are one line, and nothing is drawn past this week.
    expect(weeks.match(/<line class="fg-before"/g)).toHaveLength(19);
    expect([...weeks.matchAll(/class="fg-top"[^>]*>\s*(\d+)/g)].map(([, top]) => top)).toEqual([
      '9',
      '9',
    ]);
  });

  test('another season of the address is the one that is counted, and every way on keeps it', async () => {
    const { body } = await draw({ path: `/people/figures?season=${LAST}` });
    expect(world.asked).toEqual([LAST]);
    expect(moreOf(body)).toContain(`action="/admin/statistics?season=${LAST}"`);
  });

  test('are a table as well, in words a screen reader reads', async () => {
    const { body } = await draw();
    const numbers = elementOf(body, 'details', 'class="fg-numbers"');
    expect(numbers).not.toMatch(/^<details[^>]* open/);
    expect(wordsOf(numbers)).toMatch(
      /^See the numbers Sent each week since registration opened Week from This season Last season 1 February 9 5 8 February 6 4 /,
    );
    expect(numbers.match(/<tr/g)).toHaveLength(15);
  });

  test('without a season before stand alone: no line, no legend, no comparison', async () => {
    world.pace = { ...PACE, before: null };
    const weeks = groupOf((await draw()).body, 'fg-weeks');
    expect(wordsOf(weeks)).toMatch(
      /^60 applications Sent each week since registration opened (?!This season)/,
    );
    expect(weeks).not.toContain('fg-before');
    expect(weeks).not.toContain('fg-legend');
    expect(weeks).not.toContain('Last season');
  });

  test('carry no style of their own and no script', async () => {
    const { body } = await draw({ path: '/people/figures?with=last' });
    const main = body.slice(body.indexOf('class="fg"'));
    expect(main).not.toMatch(/ style="/);
    expect(main).not.toMatch(/<script(?![^>]*type="module")/);
  });
});

describe('one list of bars', () => {
  test('where from, how old and who came before, on one scale', async () => {
    const { body } = await draw();
    expect(wordsOf(groupOf(body, 'fg-where'))).toBe(
      'Where from Moldova 22 Spain 14 America 9 Italy 8 No region 4 Regions with fewer than 3 3 Germany 2 Portugal 1',
    );
    expect(wordsOf(groupOf(body, 'fg-age'))).toBe(
      'Age on the first day 16 and 17 6 18 to 24 21 25 to 34 15 35 to 49 11 50 and over 7',
    );
    expect(wordsOf(groupOf(body, 'fg-came'))).toBe(
      'Been with us before First time 37 Came before 23',
    );
    // 37 is the largest of the three, so its bar is the whole width and 22 is 59.5 % of it.
    expect(groupOf(body, 'fg-came')).toContain('width="100%"');
    expect(groupOf(body, 'fg-where')).toContain('width="59.5%"');
  });

  test('one beside thousands has a bar, and nobody has none', async () => {
    world.figures = {
      ...FIGURES,
      regions: [
        { key: 'moldova', count: 5000 },
        { key: 'spain', count: 1 },
      ],
      ages: { ...FIGURES.ages, '16_17': 0 },
    };
    const { body } = await draw();
    const rowOf = (group: string, name: string): string =>
      groupOf(body, group)
        .split('<li')
        .find((row) => wordsOf(`<li${row}`).startsWith(name)) ?? '';
    expect(rowOf('fg-where', 'Spain')).toContain('width="1.5%"');
    expect(rowOf('fg-age', '16 and 17')).toContain('width="0%"');
  });

  test('the band under the usual ages is drawn when somebody is in it', async () => {
    world.figures = { ...FIGURES, ages: { ...FIGURES.ages, under_16: 1 } };
    expect(wordsOf(groupOf((await draw()).body, 'fg-age'))).toMatch(
      /^Age on the first day Under 16 1 16 and 17 6 /,
    );
  });

  test('regions with fewer than three are in the row that opens', async () => {
    const row = elementOf((await draw()).body, 'details', 'class="fg-few"');
    expect(row).not.toMatch(/^<details[^>]* open/);
    expect(wordsOf(row)).toBe('Regions with fewer than 3 3 Germany 2 Portugal 1');
  });
});

describe('More figures', () => {
  test('is one closed row with the countries, the statuses and the seasons beside each other', async () => {
    const more = moreOf((await draw()).body);
    expect(more).toMatch(/^<details class="fg-more" id="more">/);
    expect(wordsOf(groupOf(more, 'fg-countries'))).toBe(
      'By country Romania 21 Spain 14 United States 9 Italy 8 Country not known 5 Germany 2 Portugal 1',
    );
    expect(wordsOf(groupOf(more, 'fg-statuses'))).toMatch(/^By status .* 9 .* 14 Accepted 31 /);
    const seasons = groupOf(more, 'fg-seasons');
    expect(seasons).toContain('rp-line--own');
    expect(wordsOf(seasons)).toContain('Example Camps 2026 3 Aug 2026 61 0 0 52 2 3 4');
    expect(linksOf(seasons)).toContain(`/people/figures?season=${LAST}`);
  });

  test('stands open when the address asks for the seasons', async () => {
    expect(moreOf((await draw({ path: '/people/figures?with=last' })).body)).toMatch(
      /^<details class="fg-more" id="more" open/,
    );
  });

  test('holds the choice of the weekly email for whoever may take it', async () => {
    const cadence = elementOf(moreOf((await draw()).body), 'form', 'action="/admin/statistics"');
    expect(cadence).toContain('name="cadence"');
    expect(cadence).toMatch(/<option value="weekly" selected/);
  });
});

describe('what is not there', () => {
  test('no application yet: one line says so, with the day registration opened or opens', async () => {
    world.figures = { ...FIGURES, total: 0, regions: [], countries: [], weeks: [] };
    world.pace = { opens: '2027-02-01', weeks: [], before: null };
    const { body } = await draw();
    expect(wordsOf(elementOf(body, 'div', 'class="pk-empty"'))).toBe(
      'Nobody has applied yet Registration opened on 1 February.',
    );
    expect(body).not.toContain('fg-weeks');
    expect(body).not.toContain('fg-groups"');
    world.pace = { opens: '2027-06-01', weeks: [], before: null };
    expect((await draw()).body).toContain('Registration opens on 1 June.');
  });

  test('a part that cannot be read says so with the way to try again, and the rest stands', async () => {
    const gone = new Error('connection lost');
    world.returning = gone;
    const one = (await draw()).body;
    expect(one).toContain('These figures could not be read. The rest is right.');
    expect(linksOf(elementOf(one, 'p', 'class="fg-unread"'))).toEqual(['/people/figures']);
    expect(one).not.toContain('fg-came');
    expect(groupOf(one, 'fg-where')).toContain('Moldova');

    world.returning = { first: 1, before: 0 };
    world.pace = gone;
    const plain = (await draw()).body;
    expect(wordsOf(groupOf(plain, 'fg-weeks'))).toMatch(
      /^60 applications Sent each week 25 January /,
    );

    world.figures = gone;
    world.seasons = gone;
    const none = await draw();
    expect(none.status).toBe(200);
    expect(none.body).toContain('These figures could not be read.');
    expect(none.body).not.toContain('Nobody has applied yet');
  });
});

describe('the old addresses', () => {
  const OLD = '/admin/statistics';

  test('lead on in one step, with the season and the language', async () => {
    expect((await draw({ page: OldPage, path: OLD })).led).toBe('/people/figures');
    expect((await draw({ page: OldPage, path: `${OLD}?season=${LAST}`, locale: 'ro' })).led).toBe(
      `/people/figures?season=${LAST}&lang=ro`,
    );
    expect((await draw({ page: OldSeasonsPage, path: `${OLD}/seasons` })).led).toBe(
      '/people/figures?with=last#more',
    );
  });

  test('the choice of the weekly email is posted to the old one and said on the page', async () => {
    const form = { action: 'cadence', cadence: 'off' };
    const { led } = await draw({ page: OldPage, path: OLD, form });
    expect(led).toBe('/people/figures?done=cadence');
    expect(world.set).toEqual([{ report: 'statistics', cadence: 'off' }]);
    expect(wordsOf((await draw({ path: led ?? '' })).body)).toContain('Your choice was saved.');
  });

  test('one that is refused is said over the figures with its status, and nothing is set', async () => {
    world.refuse = new ReportError('invalid', ['cadence']);
    const { body, status, led } = await draw({
      page: OldPage,
      path: OLD,
      form: { action: 'cadence', cadence: 'hourly' },
    });
    expect({ status, led }).toEqual({ status: 422, led: undefined });
    expect(body).toMatch(/role="alert"/);
    expect(moreOf(body)).toMatch(/^<details class="fg-more" id="more" open/);
    expect(world.set).toEqual([]);
  });
});
