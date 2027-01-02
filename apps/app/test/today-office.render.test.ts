// Today of the office as it is drawn (src/components/today/Office.astro; docs/slices/P1-22.md, 3.3): what waits by name,
// three of a kind and then all of them, in the order of the document, each row with its one button; a kind that could
// not be read; nothing to do; the season's line with today on it; how many are coming, the money and the dates that
// follow; a mission day; a season in the past; and the season of the frame in every link. What is read, for whom and
// under which permission is tested in queue.test.ts and queue.integration.test.ts; here it is given. Every name is
// invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { PLACES } from '@platform/core/access/harness';
import { type Locale, LOCALES, translator } from '@platform/i18n';

import TodayPage from '../src/pages/admin/index.astro';
import type * as TodayOf from '../src/panel/queue/today.ts';
import type * as PersonOf from '../src/portal/person.ts';
import { misnamed } from './support/names.ts';
import {
  APPLICATIONS,
  COURSE,
  elementOf,
  linksOf,
  QUEUE,
  TEAMS,
  todayOf,
  wordsOf,
} from './support/queue-world.ts';
import {
  DIRECTOR,
  LAST_YEAR,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
} from './support/shell-world.ts';

const world = vi.hoisted((): { who: unknown; today: unknown } => ({
  who: undefined,
  today: undefined,
}));

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('../src/panel/queue/today.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof TodayOf>();
  return { ...actual, readToday: () => Promise.resolve(world.today) };
});

const t = translator('en');
const SEASON = PLACES.seasonA;

interface Ask {
  who?: Someone;
  path?: string;
  locale?: Locale;
  seasons?: readonly object[];
  today?: ReturnType<typeof todayOf> | undefined;
}

async function draw(ask: Ask = {}): Promise<string> {
  const { who = DIRECTOR, path = '/', locale = 'en', seasons } = ask;
  world.who = who;
  world.today = 'today' in ask ? ask.today : todayOf();
  const url = new URL(path, 'https://app.example.org');
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const container = await AstroContainer.create();
  return container.renderToString(
    TodayPage as never,
    {
      request: new Request(url),
      routePattern: '/admin',
      locals: shellLocals(who, seasons === undefined ? {} : { seasons }),
      partial: false,
    } as never,
  );
}

const waiting = (body: string): string =>
  elementOf(body, 'section', 'aria-labelledby="today-waiting"');
/** The rows of what waits, each in its words, and the ways to all of a kind among them. */
const rowsOf = (body: string): string[] =>
  [...waiting(body).matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((row) => wordsOf(row[1] ?? ''));

beforeEach(() => {
  world.who = undefined;
  world.today = undefined;
});

describe('what waits', () => {
  test('stands by name in the order of the document, three of a kind and then all of them', async () => {
    const rows = rowsOf(await draw());
    expect(rows.map((row) => row.replace(/ By \d+ \w+/, ' By a day'))).toEqual([
      'ME Mihai Exemplu Asked for a copy of their data By a day Answer',
      'DE Daria Exemplu Applied, 19, first time 9 days Open',
      'PE Pavel Exemplu Applied, 20, came before 8 days Open',
      'RE Rut Exemplu Applied, 21, first time 7 days Open',
      'All 7 : Applications to answer',
      '5 people have not said how they arrive Carmen, Ilinca, Iris and 2 more Remind',
      'Mission A page with a draft Open',
    ]);
  });

  test('has no way to all of a kind when all of it stands there', async () => {
    const queue = { applications: { count: 3, part: APPLICATIONS } };
    expect(rowsOf(await draw({ today: todayOf({ queue }) })).join(' ')).not.toContain('All ');
  });

  test('opens an application beside the list, in the order it stands there', async () => {
    const body = waiting(await draw());
    const links = linksOf(body).map((href) => new URL(href, 'https://app.example.org'));
    const open = links.filter(({ pathname }) => /^\/people\/[0-9a-f-]{36}$/.test(pathname));
    expect(open.map(({ pathname }) => pathname)).toEqual(
      APPLICATIONS.map(({ id }) => `/people/${id}`),
    );
    for (const { searchParams } of open) {
      expect(searchParams.get('from')).toBe('today');
      expect(searchParams.getAll('status')).toEqual(['submitted', 'in_review']);
      expect(searchParams.get('season')).toBe(SEASON);
      expect(searchParams.get('sort')).toBe('submitted');
      // No private part of a record is opened by the way to it.
      expect(searchParams.has('open')).toBe(false);
    }
    // All of them are the same list, without the record.
    const all = links.find(({ pathname }) => pathname === '/people');
    expect(all?.searchParams.getAll('status')).toEqual(['submitted', 'in_review']);
    expect(all?.searchParams.has('from')).toBe(false);
  });

  test('has one button a row, which says whose it is', async () => {
    const body = waiting(await draw());
    for (const [row] of body.matchAll(/<li class="pk-person[^>]*>[\s\S]*?<\/li>/g)) {
      const action = elementOf(row, 'div', 'class="pk-person-action"');
      expect(linksOf(action)).toHaveLength(1);
      const by = /aria-describedby="([^"]+)"/.exec(action)?.[1];
      expect(row).toContain(`id="${by ?? 'nothing'}"`);
    }
  });

  test('a kind that could not be read says so in its place, beside the others', async () => {
    const body = await draw({ today: todayOf({ queue: { ...QUEUE, applications: 'failed' } }) });
    const rows = rowsOf(body);
    expect(rows[1]).toBe('Applications to answer This could not be read just now. Try again');
    expect(rows).toHaveLength(4);
  });

  test('names nobody when the reading could not be recorded, and offers to try again', async () => {
    const body = await draw({ today: undefined });
    expect(wordsOf(waiting(body))).toBe(
      'Waiting for you What waits could not be read just now. Try again',
    );
    expect(body).not.toContain('Exemplu Applied');
  });

  test('nothing: the page says so, with the date that follows', async () => {
    const body = await draw({ today: todayOf({ queue: {} }) });
    expect(wordsOf(waiting(body))).toBe('Nothing waits for you. Registration closes on 15 May.');
    // The control: with something to do the sun is not drawn.
    expect(waiting(body)).toContain('class="of-sun"');
    expect(waiting(await draw())).not.toContain('class="of-sun"');
  });

  test('is said in the reader’s language', async () => {
    const rows = rowsOf(await draw({ locale: 'ro' }));
    expect(rows).toContain('DE Daria Exemplu S-a înscris, 19 ani, prima dată 9 zile Deschide');
    expect(rows).toContain('Toate cele 7 : Înscrieri fără răspuns');
  });
});

describe('the season', () => {
  test('is a line of five steps with today on the one it is at', async () => {
    const line = elementOf(await draw(), 'div', 'class="of-line"');
    expect(wordsOf(line)).toMatch(
      /Announced.* 20 January.* Registration.* Until 15 May.* 8 days left.* Preparation.* Mission.* Thanks/,
    );
    expect(line.match(/aria-current="step"/g)).toHaveLength(1);
    // Most days nobody is needed for it.
    expect(line).not.toContain('<form');
  });

  test('of the past is a line without today, asks for nothing of its own and has nothing ahead', async () => {
    const body = await draw({ path: `/?season=${LAST_YEAR.id}` });
    expect(wordsOf(elementOf(body, 'section', 'aria-labelledby="today-coming"'))).toMatch(
      /^9 came/,
    );
    expect(body).not.toContain('aria-labelledby="today-next"');
    expect(body).not.toContain(t('panel.today.noLeader'));
    const nobody = { ...COURSE, coming: { coming: 0, placed: 0, teams: [], leaderless: 0 } };
    const empty = await draw({
      path: `/?season=${LAST_YEAR.id}`,
      today: todayOf({ course: nobody }),
    });
    expect(empty).not.toContain('today-coming');
  });

  test('archived before its days came is said to have nothing that follows', async () => {
    const early = { ...THIS_YEAR, state: 'archived', featured: false };
    const nothing = { path: `/?season=${SEASON}`, today: todayOf({ queue: {} }) };
    const body = await draw({ ...nothing, seasons: [early] });
    expect(wordsOf(waiting(body))).toBe('Nothing waits for you.');
    expect(body).not.toContain('aria-labelledby="today-next"');
    // The control: the same days, of a season that is open.
    expect(wordsOf(waiting(await draw(nothing)))).toMatch(/Registration closes on 15 May\.$/);
  });

  test('chosen in the frame stays in every link of the page to another of the office', async () => {
    const main = elementOf(await draw({ path: `/?season=${SEASON}` }), 'div', 'class="of"');
    const links = linksOf(main);
    expect(links.length).toBeGreaterThan(8);
    for (const href of links) expect(href, href).toContain(SEASON);
    // Unasked the season that stands anyway is not written into the pages of the organisation.
    const plain = linksOf(elementOf(await draw(), 'div', 'class="of"'));
    expect(plain.filter((href) => href.startsWith('/settings/data'))).toEqual([
      '/settings/data?request=5eed0118-0000-4000-8000-0000000000b1#request-5eed0118-0000-4000-8000-0000000000b1',
    ]);
  });
});

describe('beside what waits', () => {
  test('stand how many are coming, each team with its leader, the money left and two dates', async () => {
    const body = await draw();
    const teams = wordsOf(elementOf(body, 'section', 'aria-labelledby="today-coming"'));
    expect(teams).toBe(
      '9 are coming, 6 have a team Example Hill 4 people Nadia Exemplu Example Lake 2 people No leader yet',
    );
    expect(wordsOf(elementOf(body, 'a', 'class="of-part of-money"'))).toContain(
      'Money left $9,180.00 of $12,000.00',
    );
    expect(wordsOf(elementOf(body, 'section', 'aria-labelledby="today-next"'))).toBe(
      'Next 15 May Registration closes 10 July Training day 10:00, Example Hall',
    );
  });

  // The card of the money was named by its first words and its sum alone: the words between them stood on it and were not
  // in its name, which in Romanian and Spanish is another order of words.
  test.each(LOCALES)('is called by the words that stand on it, in %s', async (locale) => {
    const body = await draw({ locale });
    expect(misnamed(elementOf(body, 'div', 'class="of"'))).toEqual([]);
    expect(elementOf(body, 'a', 'class="of-part of-money"')).not.toMatch(/^<a[^>]*aria-label/);
  });

  // docs/slices/P1-22.md, 3.15: 44 points under a finger (`pk-reach`, src/layouts/panel.css).
  test('gives a finger the room of 44 points at each link that is not a whole row or card', async () => {
    const side = elementOf(await draw(), 'div', 'class="of-side"');
    const links = [...side.matchAll(/<a\b[^>]*>/g)].map(([tag]) => tag);
    expect(links.length).toBeGreaterThan(3);
    for (const tag of links) expect(tag).toMatch(/class="[^"]*\b(?:pk-reach|of-team|of-money)\b/);
  });

  // docs/slices/P1-24.md, 2.3, rule 5: a team beside its leader is a page of the teams, and Today is none.
  test('while the teams are a secret says how many have no leader, and names neither a team nor one of them', async () => {
    const coming = { coming: 9, placed: 6, teams: [], leaderless: 2 };
    const body = await draw({ today: todayOf({ course: { ...COURSE, coming } }) });
    const part = elementOf(body, 'section', 'aria-labelledby="today-coming"');
    expect(wordsOf(part)).toBe('9 are coming, 6 have a team 2 teams have no leader yet');
    expect(part).not.toContain('Example Hill');
    expect(part).not.toContain('Nadia');
    expect(part).not.toContain('pk-team');
    const one = await draw({
      today: todayOf({ course: { ...COURSE, coming: { ...coming, leaderless: 1 } } }),
    });
    expect(wordsOf(elementOf(one, 'section', 'aria-labelledby="today-coming"'))).toMatch(
      /One team has no leader yet$/,
    );
  });

  test('is only what the person may see, and what could not be read is said once', async () => {
    const body = await draw({
      today: todayOf({
        course: { ...COURSE, coming: undefined, money: 'failed', events: undefined },
      }),
    });
    expect(body).not.toContain('today-coming');
    expect(body).not.toContain('of-money');
    expect(
      wordsOf(elementOf(body, 'div', 'class="of-side"')).match(/could not be read/g),
    ).toHaveLength(1);
  });
});

describe('a mission day', () => {
  const NOW = {
    ...THIS_YEAR,
    state: 'in_mission',
    today: '2027-08-03',
  };
  const [hill, lake] = TEAMS;
  const day = {
    phones: new Map([[hill?.id ?? '', '+40 700 000 001']]),
    late: new Map([[hill?.id ?? '', { count: 2, days: 3 }]]),
    cash: new Map([[lake?.id ?? '', [{ amountMinor: 64_000, currency: 'MDL' as const }]]]),
    now: new Map([
      [
        lake?.id ?? '',
        {
          title: { en: 'Games in the yard' },
          until: new Date('2027-08-03T09:00:00Z'),
          timeZone: 'Europe/Bucharest',
        },
      ],
    ]),
  };

  test('has the date as its title, a row for each team, and writes to everyone', async () => {
    const body = await draw({
      seasons: [NOW],
      today: todayOf({ course: { ...COURSE, camp: day } }),
    });
    expect(wordsOf(elementOf(body, 'h1', 'class="pn-title'))).toBe('Tuesday 3 August');
    const teams = elementOf(body, 'section', 'aria-labelledby="today-teams"');
    expect(wordsOf(teams)).toBe(
      'The teams today Example Hill 2 late tasks, 3 days Nadia Exemplu ' +
        'Example Lake Games in the yard until 12:00 MDL 640.00 in cash No leader yet',
    );
    expect(teams).toContain('href="tel:+40700000001"');
    expect(teams.match(/href="tel:/g)).toHaveLength(1);
    expect(teams).toContain('aria-label="Call Nadia Exemplu"');
    // They come before what waits, for the keyboard and on a phone, and once.
    expect(body.indexOf('id="today-teams"')).toBeLessThan(body.indexOf('id="today-waiting"'));
    expect(body.match(/id="today-teams"/g)).toHaveLength(1);
    expect(body).not.toContain('id="today-coming"');
    const write = elementOf(body, 'span', 'class="of-write"');
    expect(wordsOf(write)).toBe(t('panel.today.write'));
    // The control: on any other day the title is the name of the place, and nobody is written to from it.
    const other = await draw();
    expect(wordsOf(elementOf(other, 'h1', 'class="pn-title'))).toBe('Today');
    expect(other).not.toContain('of-write');
    expect(other).not.toContain('id="today-teams"');
  });
});
