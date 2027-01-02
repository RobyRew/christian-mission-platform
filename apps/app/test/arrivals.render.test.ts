// Arrivals as it is drawn (src/pages/people/arrivals.astro; docs/slices/P1-22.md, 3.4 and section 6, item 4): first
// whoever has not said how they travel, with the reminder that asks before it goes; then a part a day, by the hour, with
// the place, the way, who fetches them and their telephone; the sheet of who fetches; and who leaves. What the database
// lets whom read and set is tested in packages/db and packages/apply; here it is given. Every name is invented.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { TripError } from '@platform/apply/trip/errors';
import type * as FetchOf from '@platform/apply/trip/fetch';
import type { SeasonTravel } from '@platform/apply/trip/travel';
import { PLACES } from '@platform/core/access/harness';
import type { Locale } from '@platform/i18n';

import type * as RemindOf from '../src/components/applications/remind.ts';
import OldTravelPage from '../src/pages/admin/travel.astro';
import ArrivalsPage from '../src/pages/people/arrivals.astro';
import type * as PersonOf from '../src/portal/person.ts';
import {
  ADA,
  CANDIDATES,
  DIEGO,
  FETCHES,
  idOf,
  NOEMI,
  PAVEL,
  RUTH,
  SARA,
  SILENT,
  SOFIA,
  TRAVEL,
  travelOf,
} from './support/arrivals-world.ts';
import { elementOf, linksOf, wordsOf } from './support/queue-world.ts';
import {
  DIRECTOR,
  LAST_YEAR,
  personOf,
  shellLocals,
  type Someone,
  THIS_YEAR,
} from './support/shell-world.ts';

interface Choice {
  application: string;
  version: number;
  fetcher: FetchOf.Fetcher | null;
}

const world = vi.hoisted(
  (): {
    who: unknown;
    travel: unknown;
    listed: number;
    set: unknown[];
    refuse: Error | undefined;
    left: Set<string>;
    unseen: Set<string>;
    asked: string[][];
  } => ({
    who: undefined,
    travel: undefined,
    listed: 0,
    set: [],
    refuse: undefined,
    left: new Set(),
    unseen: new Set(),
    asked: [],
  }),
);

vi.mock('../src/portal/person.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PersonOf>();
  return { ...actual, portalPerson: () => Promise.resolve(personOf(world.who as Someone)) };
});
vi.mock('@platform/apply/trip/fetch', async (importOriginal) => {
  const actual = await importOriginal<typeof FetchOf>();
  return {
    ...actual,
    readSeasonArrivals: () => Promise.resolve({ travel: world.travel, fetches: FETCHES }),
    listFetchCandidates: () => {
      world.listed += 1;
      return Promise.resolve([...CANDIDATES]);
    },
    setFetcher: (_: unknown, input: Choice) => {
      if (world.refuse !== undefined) return Promise.reject(world.refuse);
      world.set.push(input);
      return Promise.resolve();
    },
  };
});
vi.mock('../src/components/applications/remind.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof RemindOf>();
  return {
    ...actual,
    askRemind: (_: unknown, __: unknown, ___: unknown, ids: readonly string[]) => {
      world.asked.push([...ids]);
      const people = ids.map((id) => ({
        id,
        givenName: 'Carmen',
        familyName: 'Harrow',
        recipient: 'person' as const,
        things: ['travel' as const],
        left: world.unseen.has(id)
          ? ('not_found' as const)
          : world.left.has(id)
            ? ('today' as const)
            : null,
        remindedAt: null,
      }));
      return Promise.resolve({ people, preview: null });
    },
  };
});

interface Ask {
  who?: Someone;
  path?: string;
  locale?: Locale;
  seasons?: readonly object[];
  form?: Record<string, string>;
  travel?: SeasonTravel;
  page?: unknown;
}

interface Drawn {
  body: string;
  status: number;
  led: string | undefined;
}

async function draw(ask: Ask = {}): Promise<Drawn> {
  const { who = DIRECTOR, path = '/people/arrivals', locale = 'en', seasons, form } = ask;
  world.who = who;
  world.travel = ask.travel ?? TRAVEL;
  const url = new URL(path, 'https://app.example.org');
  if (locale !== 'en') url.searchParams.set('lang', locale);
  const locals = shellLocals(who, seasons === undefined ? {} : { seasons });
  const posted = form === undefined ? undefined : new URLSearchParams(form).toString();
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(
    (ask.page ?? ArrivalsPage) as never,
    {
      request: new Request(
        url,
        posted === undefined
          ? undefined
          : {
              method: 'POST',
              body: posted,
              headers: {
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': String(Buffer.byteLength(posted)),
                origin: 'https://app.example.org',
              },
            },
      ),
      routePattern: '/people/arrivals',
      locals,
      partial: false,
    } as never,
  );
  return { body: await response.text(), status: response.status, led: locals.seeOther };
}

const partsOf = (body: string): string[] =>
  [...body.matchAll(/<details class="ar-day"[^>]*>[\s\S]*?<\/details>/g)].map(([part]) => part);
const rowOf = (body: string, { application }: { application: string }): string =>
  elementOf(body, 'tr', `id="ar-${application}"`);
const sheetOf = (body: string): string => elementOf(body, 'dialog', 'class="pk-question"');
const addressesOf = (markup: string): URL[] =>
  linksOf(markup).map((href) => new URL(href.replaceAll('&amp;', '&'), 'https://app.example.org'));

beforeEach(() => {
  world.listed = 0;
  world.set = [];
  world.refuse = undefined;
  world.left = new Set();
  world.unseen = new Set();
  world.asked = [];
});

describe('whoever has not said how they travel', () => {
  test('stands before the days with their number, and every one of them opens and is called', async () => {
    const { body } = await draw();
    const [first = '', second = ''] = partsOf(body);
    expect(wordsOf(first)).toMatch(/^No details yet 6 /);
    for (const person of SILENT) {
      expect(first).toContain(`/people/${person.application}`);
      expect(first).toContain(`tel:${person.phone ?? ''}`);
    }
    expect(first).not.toMatch(/^<details class="ar-day" open/);
    expect(wordsOf(second)).toMatch(/^Friday 30 July 3 /);
  });

  test('are reminded by one press that asks first, and the post leads back here', async () => {
    const link = elementOf((await draw()).body, 'div', 'class="ar-remind"');
    expect(wordsOf(link)).toBe('Remind 6');
    expect(addressesOf(link)[0]?.search).toBe('?remind=travel');
    expect(world.asked).toEqual([]);

    const { body } = await draw({ path: '/people/arrivals?remind=travel' });
    expect(world.asked).toEqual([SILENT.map(({ application }) => application)]);
    const sheet = sheetOf(body);
    expect(sheet).toContain('action="/admin/applications/remind"');
    for (const { application } of SILENT) expect(sheet).toContain(`value="${application}"`);
    expect(sheet).toContain('name="from" value="/people/arrivals"');
  });

  test('are asked 50 at a time, and whoever was reminded today makes no room for the next', async () => {
    const many = Array.from({ length: 70 }, (_, index) => ({
      ...(SILENT[0] ?? SARA),
      application: idOf(300 + index),
    }));
    world.left = new Set([idOf(300), idOf(301)]);
    const drawn = await draw({ path: '/people/arrivals?remind=travel', travel: travelOf(many) });
    const sheet = sheetOf(drawn.body);
    const items = [...sheet.matchAll(/name="item" value="([^"]+)"/g)].map(([, id]) => id);
    expect(items).toHaveLength(50);
    expect(items[0]).toBe(idOf(302));
    expect(wordsOf(elementOf(drawn.body, 'div', 'class="ar-remind"'))).toBe('Remind 50');
  });

  test('are said and not asked about when nobody of them can be reminded', async () => {
    world.left = new Set(SILENT.map(({ application }) => application));
    const { body } = await draw({ path: '/people/arrivals?remind=travel' });
    expect(body).toContain('Nobody here can be reminded now.');
    expect(body).not.toContain('class="pk-question"');
  });

  test('have no reminder once the mission has begun', async () => {
    const seasons = [{ ...THIS_YEAR, state: 'in_mission' }];
    const { body } = await draw({ seasons, path: '/people/arrivals?remind=travel' });
    expect(wordsOf(partsOf(body)[0] ?? '')).toContain('No details yet');
    expect(body).not.toContain('ar-remind');
    expect(world.asked).toEqual([]);
  });

  test('are reminded by whoever sends messages in the season or to a region, and by nobody else', async () => {
    const as = (persona: Someone['persona'], path = '/people/arrivals') =>
      draw({ who: { persona, given: 'Marta', family: 'Exemplu' }, path });
    // A Regional Coordinator sends to the people of their region: the ones they see here.
    for (const persona of [
      'regional coordinator of region A',
      'coordinator of season A',
    ] as const) {
      expect((await as(persona)).body).toContain('ar-remind');
    }
    // A Coordinator of another season sends nothing in this one.
    const { body } = await as('coordinator of season B', '/people/arrivals?remind=travel');
    expect(body).not.toContain('ar-remind');
    expect(world.asked).toEqual([]);
  });

  test('leave out whoever the sender does not reach, without a word of them', async () => {
    const [first, ...others] = SILENT.map(({ application }) => application);
    world.unseen = new Set([first ?? '']);
    const { body } = await draw({ path: '/people/arrivals?remind=travel' });
    const sheet = sheetOf(body);
    expect(sheet).not.toContain(first);
    for (const id of others) expect(sheet).toContain(`value="${id}"`);
    expect(sheet).not.toContain('within your reach');
  });
});

describe('a day', () => {
  test('holds everybody by the hour with the place, the way, who fetches them and their telephone', async () => {
    const { body } = await draw();
    const [, friday = ''] = partsOf(body);
    expect(friday.indexOf(ADA.application)).toBeLessThan(friday.indexOf(SARA.application));
    expect(wordsOf(rowOf(body, ADA))).toBe(
      '16:40 AW Ada Willowby Example Airport , Plane, EX 210 Pavel Corn drives , Ada Willowby Call Ada Willowby +12025550101',
    );
    expect(rowOf(body, ADA)).toContain(`href="/people/${ADA.application}"`);
    expect(rowOf(body, ADA)).toContain('href="tel:+12025550101"');
    // Nobody is named yet, and what staff should know stands with the journey.
    expect(wordsOf(rowOf(body, SARA))).toContain('No driver');
    expect(rowOf(body, SARA)).toContain('ar-driver--none');
    expect(wordsOf(rowOf(body, SARA))).toContain('Comes with a guitar and one large case.');
    // Without an hour, a place or a telephone each says so or is not there.
    expect(wordsOf(rowOf(body, NOEMI))).toContain('No hour');
    expect(wordsOf(rowOf(body, NOEMI))).toContain('Place not given');
    expect(wordsOf(rowOf(body, NOEMI))).toContain('Own way');
    expect(rowOf(body, NOEMI)).not.toContain('ar-driver');
    expect(rowOf(body, SOFIA)).not.toContain('tel:');
  });

  test('says who changed their travel after somebody was named for them', async () => {
    const { body } = await draw();
    expect(rowOf(body, RUTH)).toContain('Details changed since');
    expect(rowOf(body, ADA)).not.toContain('Details changed since');
  });

  test('says how many have nobody, and a long one that is not the next stands closed', async () => {
    const [, friday = '', saturday = '', sunday = ''] = partsOf((await draw()).body);
    expect(friday).toMatch(/^<details class="ar-day" open/);
    expect(saturday).toMatch(/^<details class="ar-day" open/);
    expect(sunday).not.toMatch(/^<details class="ar-day" open/);
    expect(wordsOf(sunday)).toMatch(/^Sunday 1 August 31 7 without a driver /);
    expect(wordsOf(friday)).toMatch(/^Friday 30 July 3 1 without a driver /);
  });

  test('opens when it is the next to come, however long, and closes once it is over', async () => {
    const seasons = [{ ...THIS_YEAR, today: '2027-08-01' }];
    const [, friday = '', , sunday = ''] = partsOf((await draw({ seasons })).body);
    expect(friday).not.toMatch(/^<details class="ar-day" open/);
    expect(sunday).toMatch(/^<details class="ar-day" open/);
  });
});

describe('who fetches somebody', () => {
  const ask = `/people/arrivals?fetch=${SOFIA.application}`;

  test('is asked in a sheet over the page, and the list of who may be is read for it alone', async () => {
    await draw();
    expect(world.listed).toBe(0);
    const { body } = await draw({ path: ask });
    expect(world.listed).toBe(1);
    const sheet = sheetOf(body);
    expect(wordsOf(sheet)).toContain('Who fetches Sofía Riscal?');
    expect(wordsOf(sheet)).toContain('Saturday 31 July, 14:30, example airport');
    expect(sheet).toContain(`<option value="${PAVEL.id}"`);
    // Whether somebody is of the office or of a team, and of which team not.
    expect(sheet).toContain('data-detail="From a team"');
    expect(sheet).toContain('data-detail="From the office"');
    // Without a script a name is typed in a field of its own.
    expect(elementOf(sheet, 'noscript', '')).toContain('name="fetcher-name"');
    expect(sheet).toContain(`value="${SOFIA.application}.0"`);
  });

  test('offers whoever comes at the same hour to the same place and has nobody', async () => {
    const travel = travelOf([ADA, RUTH, SARA, DIEGO, SOFIA, { ...SOFIA, application: idOf(7) }]);
    const { body } = await draw({ path: ask, travel });
    // Diego comes with them and has a driver; the two others are alike in all but their case and spaces.
    expect(sheetOf(body)).toContain(`name="also" value="${idOf(7)}.0"`);
    expect(sheetOf(body)).not.toMatch(/name="also"[^>]* checked/);
    expect(sheetOf(body)).not.toContain(DIEGO.application);
  });

  test('keeps a name in words as a choice of the list', async () => {
    const { body } = await draw({ path: `/people/arrivals?fetch=${DIEGO.application}` });
    expect(sheetOf(body)).toMatch(/<option value="=A neighbour" selected[^>]*>\s*A neighbour/);
  });

  test('is posted for one and for all who come with them, and leads back to the row', async () => {
    const { led } = await draw({
      path: `/people/arrivals?season=${PLACES.seasonA}`,
      form: {
        action: 'fetch',
        application: `${SOFIA.application}.0`,
        fetcher: PAVEL.id,
        also: `${ADA.application}.1 ${SARA.application}.4`,
        confirm: 'yes',
      },
    });
    // In the order of their ids, so that two presses that name the same people wait for each other.
    expect(world.set).toEqual([
      { application: ADA.application, version: 1, fetcher: { person: PAVEL.id } },
      { application: SARA.application, version: 4, fetcher: { person: PAVEL.id } },
      { application: SOFIA.application, version: 0, fetcher: { person: PAVEL.id } },
    ]);
    expect(led).toBe(`/people/arrivals?set=${SOFIA.application}&count=3#ar-${SOFIA.application}`);
    const { body } = await draw({ path: `/people/arrivals?set=${ADA.application}&count=3` });
    expect(wordsOf(body)).toContain('Pavel Corn fetches Ada Willowby and 2 more.');
  });

  test('may be a name in words, typed or kept, or nobody', async () => {
    const press = (form: Record<string, string>) =>
      draw({ form: { action: 'fetch', application: `${DIEGO.application}.2`, ...form } });
    await press({ fetcher: '', 'fetcher-name': ' Aunt Vera ' });
    await press({ fetcher: '=A neighbour' });
    await press({ fetcher: '' });
    expect(world.set.map((each) => (each as Choice).fetcher)).toEqual([
      { words: 'Aunt Vera' },
      { words: 'A neighbour' },
      null,
    ]);
  });

  test('is asked again with the reason when it was changed meanwhile, with what was chosen', async () => {
    world.refuse = new TripError('stale');
    const { body, status, led } = await draw({
      form: { action: 'fetch', application: `${SARA.application}.3`, fetcher: PAVEL.id },
    });
    expect([status, led]).toEqual([409, undefined]);
    const sheet = sheetOf(body);
    expect(sheet).toContain('Someone changed this a moment ago. Look at it again.');
    expect(sheet).toMatch(new RegExp(`<option value="${PAVEL.id}" selected`));
    expect(sheet).toContain(`value="${SARA.application}.4"`);
  });

  test('is refused for an arrival that is none, and for a form that asks something else', async () => {
    const gone = await draw({ form: { action: 'fetch', application: 'nobody.1', fetcher: '' } });
    expect(gone.status).toBe(404);
    expect(gone.body).toContain('This is not here any more, or you have no access to it.');
    const other = await draw({ form: { action: 'erase', application: `${SARA.application}.4` } });
    expect(other.status).toBe(400);
    expect(world.set).toEqual([]);
  });

  test('is read and not changed in an archived season', async () => {
    const path = `/people/arrivals?season=${PLACES.seasonB}&fetch=${ADA.application}`;
    const { body } = await draw({ path, seasons: [THIS_YEAR, LAST_YEAR] });
    expect(body).not.toContain('class="pk-question"');
    expect(wordsOf(rowOf(body, ADA))).toContain('Pavel Corn drives');
    expect(elementOf(body, 'div', 'class="ar"')).not.toContain('fetch=');
  });
});

describe('who leaves', () => {
  test('stands by the day and hour they leave, without who fetches them', async () => {
    const { body } = await draw({ path: '/people/arrivals?view=departures' });
    const parts = partsOf(body);
    expect(parts).toHaveLength(2);
    expect(wordsOf(parts[1] ?? '')).toMatch(/^Saturday 14 August 37 /);
    expect(wordsOf(rowOf(body, ADA))).toMatch(/^11:20 /);
    expect(body).not.toContain('ar-driver');
  });
});

describe('the addresses', () => {
  test('say the season only where it is not the one that stands', async () => {
    const here = addressesOf(elementOf((await draw()).body, 'div', 'class="ar"'));
    expect(here.every(({ searchParams }) => !searchParams.has('season'))).toBe(true);
    const seasons = [THIS_YEAR, { ...LAST_YEAR, state: 'thanks' }];
    const path = `/people/arrivals?season=${PLACES.seasonB}`;
    const other = addressesOf(
      elementOf((await draw({ path, seasons })).body, 'div', 'class="ar"'),
    ).filter(({ pathname, protocol }) => protocol === 'https:' && pathname === '/people/arrivals');
    expect(other.length).toBeGreaterThan(0);
    expect(other.every(({ searchParams }) => searchParams.get('season') === PLACES.seasonB)).toBe(
      true,
    );
  });

  test('the old one leads here in one step with its season, its view and its language', async () => {
    const { led } = await draw({
      page: OldTravelPage,
      path: `/admin/travel?season=${PLACES.seasonA}&view=departures&lang=ro&done=x`,
    });
    expect(led).toBe(`/people/arrivals?season=${PLACES.seasonA}&view=departures&lang=ro`);
  });
});

describe('an empty season', () => {
  test('says that nobody is accepted, or that there is no season', async () => {
    expect((await draw({ travel: travelOf([]) })).body).toContain(
      'Nobody is accepted for this season yet.',
    );
    expect((await draw({ seasons: [] })).body).toContain('No season has accepted people yet.');
  });

  test('has only whoever has said nothing while nobody has', async () => {
    const { body } = await draw({ travel: travelOf(SILENT) });
    expect(partsOf(body)).toHaveLength(1);
    expect(body).not.toContain('ar-ways');
  });
});
