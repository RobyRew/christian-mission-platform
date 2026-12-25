/**
 * The bar, the menu of a phone and the footer as every page has them (docs/slices/P1-22.md, section 2, "The site", and
 * 3.14; docs/slices/P1-23.md, pictures 40 and 43), drawn through Astro's container API by the frame itself: the three
 * pages and what is said of them, the season in the menu with its button, what that button is in every state of the
 * season, and what the footer holds. The season, the names and the addresses are invented; words are read from
 * `@platform/i18n` by key.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import ErrorMessage from '../src/components/ErrorMessage.astro';
import { menuSeasonWords } from '../src/components/menu-season.ts';
import Site from '../src/layouts/Site.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ShownModule from '../src/shown-pages.ts';
import { shownPages } from '../src/shown-pages.ts';
import { testLocals, testSettings } from './support/locals.ts';

vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});
vi.mock('../src/shown-pages.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ShownModule>();
  return { ...original, shownPages: vi.fn() };
});

const SEASON: PublicSeason = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  slug: 'larkspur-2027',
  name: { en: 'Larkspur Season', ro: 'Sezonul Larkspur' },
  place: { en: 'Villages of the Larkspur Hills' },
  kind: 'mission',
  state: 'registration_open',
  featured: true,
  timeZone: 'Europe/Bucharest',
  registrationOpensOn: '2027-01-15',
  registrationClosesOn: '2027-05-31',
  trainingDay: null,
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: null,
  answersOn: null,
  contributionDueOn: null,
  travelDueOn: null,
  statedAge: null,
  startHour: null,
  startsAt: new Date('2027-08-02T06:00:00Z'),
  trainingVenue: null,
  trainingAddress: null,
  trainingHour: null,
  hero: null,
  words: null,
  costs: [],
};
const SETTINGS = testSettings({
  DATABASE_WEB_URL: 'postgresql://web_ro:secret@db.example.org:5432/platform',
  TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  WEB_FORM_SECRET: Buffer.alloc(32, 0x5a).toString('base64'),
  DONATE_PAYPAL_BUTTON_ID: 'EXAMPLEBUTTON1',
  SOCIAL_INSTAGRAM_URL: 'https://www.instagram.com/example.fellowship',
  SOCIAL_FACEBOOK_URL: 'https://www.facebook.com/example.fellowship',
});
const EVERY = [
  '/',
  '/rules',
  '/about',
  '/get-involved',
  '/gallery',
  '/newsletter',
  '/privacy',
  '/terms',
];
const OPEN = new Date('2027-03-01T09:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: OPEN });
  vi.mocked(shownPages).mockReset().mockResolvedValue(new Set(EVERY));
});
afterEach(() => {
  vi.useRealTimers();
});

interface Drawn {
  bar: string;
  menu: string;
  footer: string;
}

async function frame(
  options: {
    path?: string;
    locale?: Locale;
    season?: Partial<PublicSeason> | null;
    settings?: typeof SETTINGS;
    signedIn?: 'yes' | 'edit';
    look?: string;
    referer?: string;
  } = {},
): Promise<Drawn> {
  const { path = '/privacy', locale = 'en', season = {}, settings = SETTINGS } = options;
  const container = await AstroContainer.create();
  const markup = await container.renderToString(Site, {
    props: { title: 'Page', ...(options.look === undefined ? {} : { look: options.look }) },
    locals: {
      ...testLocals(locale, { path, settings }),
      featured: Promise.resolve(season === null ? null : { ...SEASON, ...season }),
      signedIn: options.signedIn,
    },
    request: new Request(`https://www.example.org${path}`, {
      headers: options.referer === undefined ? {} : { referer: options.referer },
    }),
    slots: { default: '<p>The page.</p>' },
  });
  const menu = /<dialog\b[\s\S]*?<\/dialog>/.exec(markup)?.[0] ?? '';
  return {
    bar: /<header\b[\s\S]*?<\/header>/.exec(markup.replace(menu, ''))?.[0] ?? '',
    menu,
    footer: /<footer\b[\s\S]*?<\/footer>/.exec(markup)?.[0] ?? '',
  };
}

const wordsOf = (markup: string): string =>
  markup
    .replace(/<(svg|style|script)\b[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** The links of `markup`: the address, the words and the opening tag of each. */
const linksOf = (markup: string): { href: string; words: string; tag: string }[] =>
  [...markup.matchAll(/(<a\b[^>]*>)([\s\S]*?)<\/a>/g)].map(([, tag = '', inside = '']) => ({
    href: /\shref="([^"]*)"/.exec(tag)?.[1] ?? '',
    words: wordsOf(inside),
    tag,
  }));
const navOf = (markup: string): string => /<nav\b[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? '';
/** The season's button in the bar, and the one of the menu. */
const actionOf = (markup: string, mark: 'data-bar-apply' | 'data-menu-action') =>
  linksOf(markup)
    .filter(({ tag }) => tag.includes(mark))
    .map(({ href, words }) => [words, href]);

describe('the pages of the site', () => {
  test.each(LOCALES)(
    'stand in the bar, the menu and the footer in one order, in %s',
    async (locale) => {
      const t = translator(locale);
      const names = [t('nav.rules'), t('pages.about.title'), t('shell.donate')];
      const lines = [t('nav.rules.line'), t('nav.about.line'), t('nav.donate.line')];
      const { bar, menu, footer } = await frame({ locale });
      const hrefs = ['/rules', '/about', '/get-involved#give'];
      const inBar = linksOf(navOf(bar));
      expect(inBar.map(({ words }) => words)).toEqual(names);
      expect(inBar.map(({ href }) => href)).toEqual(hrefs);
      const inMenu = linksOf(navOf(menu));
      expect(inMenu.map(({ words }) => words)).toEqual(
        names.map((name, index) => `${name} ${lines[index] ?? ''}`),
      );
      expect(inMenu.map(({ href }) => href)).toEqual(hrefs);
      const inFooter = linksOf(navOf(footer));
      expect(inFooter.map(({ words }) => words)).toEqual([...names, t('shell.signIn')]);
      expect(inFooter.slice(0, 3).map(({ href }) => href)).toEqual(hrefs);
    },
  );

  test.each([
    ['/rules', '/rules'],
    ['/about', '/about'],
    ['/get-involved', '/get-involved#give'],
  ])('say on %s that one is there, in the bar and in the menu', async (path, href) => {
    const { bar, menu } = await frame({ path });
    for (const markup of [bar, menu]) {
      const current = linksOf(navOf(markup)).filter(({ tag }) =>
        tag.includes('aria-current="page"'),
      );
      expect(current.map((link) => link.href)).toEqual([href]);
    }
  });

  // The pages vary on `Referer` only where a gift is counted (src/middleware.ts): anywhere else a cache would hand the
  // host in this link to the next visitor.
  test('carry the site a visitor came from to Donate only where a gift is counted', async () => {
    const referer = 'https://search.example/results';
    const counted = await frame({ referer });
    const without = { ...SETTINGS, donate: undefined };
    const uncounted = await frame({ referer, settings: without });
    for (const part of ['bar', 'menu', 'footer'] as const) {
      expect(counted[part]).toContain('href="/get-involved?from=search.example#give"');
      expect(uncounted[part]).toContain('href="/get-involved#give"');
      expect(uncounted[part]).not.toContain('search.example');
    }
    const container = await AstroContainer.create();
    const missing = (settings: typeof SETTINGS) =>
      container.renderToString(ErrorMessage, {
        props: { kind: 'notFound' },
        locals: { ...testLocals('en', { settings }), featured: Promise.resolve(null) },
        request: new Request('https://www.example.org/nowhere', { headers: { referer } }),
      });
    expect(await missing(SETTINGS)).toContain('href="/get-involved?from=search.example#give"');
    expect(await missing(without)).toContain('href="/get-involved#give"');
  });

  test('without content leave the frame, and no page of the old menu comes in', async () => {
    vi.mocked(shownPages).mockResolvedValue(new Set(['/', '/about', '/gallery', '/newsletter']));
    const { bar, menu, footer } = await frame();
    expect(linksOf(navOf(bar)).map(({ href }) => href)).toEqual(['/about']);
    expect(linksOf(navOf(menu)).map(({ href }) => href)).toEqual(['/about']);
    for (const markup of [bar, menu, footer]) expect(markup).not.toContain('href="/gallery"');
  });
});

describe('the season in the menu', () => {
  test('is a card with its name, its days and its place, and its button', async () => {
    const { menu } = await frame();
    const card = /<section\b[^>]*data-menu-season[\s\S]*?<\/section>/.exec(menu)?.[0] ?? '';
    expect(wordsOf(card)).toMatch(
      /^Larkspur Season 2\s?–\s?13 August , Villages of the Larkspur Hills Apply$/,
    );
    // The sea is a picture beside the words.
    expect(card).toMatch(/<svg\b[^>]*aria-hidden="true"/);
  });

  test('says which of its words stand in English on a page in another language', async () => {
    const words = menuSeasonWords(SEASON, 'ro', OPEN);
    expect(words.name).toEqual({ text: 'Sezonul Larkspur', lang: undefined });
    expect(words.facts[1]).toEqual({ text: 'Villages of the Larkspur Hills', lang: 'en' });
    const { menu } = await frame({ locale: 'ro' });
    expect(menu).toMatch(/<span lang="en">Villages of the Larkspur Hills<\/span>/);
  });

  test('leaves out the days or the place it does not have', () => {
    expect(menuSeasonWords({ ...SEASON, place: null }, 'en', OPEN).facts).toHaveLength(1);
    expect(menuSeasonWords({ ...SEASON, startsOn: null }, 'en', OPEN).facts).toHaveLength(1);
    const bare = { ...SEASON, startsOn: null, place: null };
    expect(menuSeasonWords(bare, 'en', OPEN).facts).toEqual([]);
  });

  test('without a season is no card: "Get notified" stands alone', async () => {
    const { menu } = await frame({ season: null });
    expect(menu).not.toContain('data-menu-season');
    expect(actionOf(menu, 'data-menu-action')).toEqual([['Get notified', '/newsletter']]);
  });
});

describe('the season’s button', () => {
  const APPLY = 'https://app.example.org/apply';
  test.each([
    ['before its first day', 'announced', '2027-01-02', ['Get notified', '/newsletter']],
    ['while registration is open', 'registration_open', '2027-03-01', ['Apply', APPLY]],
    ['after its last day', 'registration_open', '2027-06-01', ['Get notified', '/newsletter']],
    ['in preparation', 'preparation', '2027-07-01', ['Get notified', '/newsletter']],
    ['once it is over', 'thanks', '2027-08-20', ['See how it went', '/gallery']],
  ] as const)(
    '%s is the same in the bar and in the menu',
    async (_when, state, day, [words, href]) => {
      vi.setSystemTime(new Date(`${day}T09:00:00Z`));
      const { bar, menu } = await frame({ season: { state } });
      for (const [found] of [actionOf(bar, 'data-bar-apply'), actionOf(menu, 'data-menu-action')]) {
        expect(found?.[0]).toBe(words);
        expect(found?.[1]?.startsWith(href)).toBe(true);
      }
    },
  );

  test('during the mission is none, since Donate stands beside it: the menu keeps the card', async () => {
    vi.setSystemTime(new Date('2027-08-05T09:00:00Z'));
    const { bar, menu } = await frame({ season: { state: 'in_mission' } });
    expect(actionOf(bar, 'data-bar-apply')).toEqual([]);
    expect(actionOf(menu, 'data-menu-action')).toEqual([]);
    expect(menu).toContain('data-menu-season');
  });

  test('is none on the page it leads to, nor on a site that cannot take an address', async () => {
    const closed = { season: { state: 'announced' } } as const;
    const here = await frame({ ...closed, path: '/newsletter' });
    const none = await frame({ ...closed, settings: testSettings() });
    for (const { bar, menu } of [here, none]) {
      expect(actionOf(bar, 'data-bar-apply')).toEqual([]);
      expect(actionOf(menu, 'data-menu-action')).toEqual([]);
    }
  });

  test('once the season is over leads where the page says it is seen, and to no gallery that is empty', async () => {
    vi.setSystemTime(new Date('2027-08-20T09:00:00Z'));
    const over = { season: { state: 'thanks' } } as const;
    const { menu } = await frame({ ...over, path: '/', look: '#voices' });
    expect(actionOf(menu, 'data-menu-action')).toEqual([['See how it went', '#voices']]);
    vi.mocked(shownPages).mockResolvedValue(new Set(['/', '/rules']));
    const without = await frame(over);
    expect(actionOf(without.menu, 'data-menu-action')).toEqual([['Get notified', '/newsletter']]);
  });
});

describe('the foot', () => {
  test('of the menu holds Settings, and the page’s editor for whoever may edit', async () => {
    const plain = await frame({ path: '/about' });
    expect(plain.menu).not.toContain('data-edit-page');
    const { menu } = await frame({ path: '/about', signedIn: 'edit' });
    const foot = menu.slice(menu.indexOf('data-menu-foot'));
    expect(foot.indexOf('data-edit-page')).toBeGreaterThan(-1);
    expect(foot.indexOf('data-site-settings="menu"')).toBeGreaterThan(
      foot.indexOf('data-edit-page'),
    );
  });

  test('of a page holds the networks by their names, the legal pages, Settings and the year', async () => {
    const { footer } = await frame();
    const after = footer.slice(footer.indexOf('</nav>'));
    expect(
      linksOf(after)
        .slice(0, 4)
        .map(({ words, href }) => [words, href]),
    ).toEqual([
      ['Instagram', 'https://www.instagram.com/example.fellowship'],
      ['Facebook', 'https://www.facebook.com/example.fellowship'],
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
    ]);
    expect(after).toContain('data-site-settings="foot"');
    expect(wordsOf(after)).toContain('© 2027 Lantern Hollow Fellowship');
    // It repeats the menu and has no headings of its own; those left out here are of the sheet Settings opens.
    expect(footer.replace(/<section\b[\s\S]*?<\/section>/g, '')).not.toMatch(/<h[1-6]\b/);
  });

  test('of a page names its field: what it is for, and what is typed into it', async () => {
    const { footer } = await frame();
    const label = /<label for="footer-email"[\s\S]*?<\/label>/.exec(footer)?.[0] ?? '';
    expect(wordsOf(label)).toBe('Get notified Your email address');
    expect(label.replace(/<[^>]*>/g, '')).toBe('Get notified Your email address');
  });

  test('of a page leads whoever is signed in into the app', async () => {
    const { footer } = await frame({ signedIn: 'yes' });
    expect(linksOf(navOf(footer)).at(-1)?.words).toBe(translator('en')('shell.openApp'));
  });
});
