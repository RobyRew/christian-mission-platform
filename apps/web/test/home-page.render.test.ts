// Home as a visitor gets it (docs/slices/P1-22.md, 3.14; docs/slices/P1-23.md, sections 2 and 10), drawn whole with the
// container API from an invented season: the order of its parts, what is not drawn while nobody has written it, and the
// season's button at its start and at its end, which the bar's own button steps aside for.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block, RuleCardsBlock } from '@platform/content/blocks';
import { LOCALES, type Locale, translator } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import type * as Content from '../src/content.ts';
import type * as Home from '../src/home.ts';
import Page from '../src/pages/index.astro';
import type * as Pictures from '../src/pictures.ts';
import type * as Season from '../src/season.ts';
import type * as Shown from '../src/shown-pages.ts';
import { testLocals, testSettings } from './support/locals.ts';
import { pictured } from './support/pictures.ts';

const site = vi.hoisted((): { blocks: unknown[]; season: unknown } => ({
  blocks: [],
  season: null,
}));
vi.mock('../src/content.ts', async (original) => ({
  ...(await original<typeof Content>()),
  pageContent: () => Promise.resolve({ blocks: site.blocks, images: new Map() }),
}));
vi.mock('../src/season.ts', async (original) => ({
  ...(await original<typeof Season>()),
  featuredSeason: () => Promise.resolve(site.season),
  regions: () => Promise.resolve([]),
}));
vi.mock('../src/home.ts', async (original) => ({
  ...(await original<typeof Home>()),
  seasonImages: () => Promise.resolve(new Map()),
}));
vi.mock('../src/pictures.ts', async (original) => ({
  ...(await original<typeof Pictures>()),
  picturesFor: () => Promise.resolve([]),
}));
vi.mock('../src/shown-pages.ts', async (original) => ({
  ...(await original<typeof Shown>()),
  shownPages: () => Promise.resolve(new Set(['/', '/rules', '/about', '/gallery'])),
}));

const APP = 'https://app.example.org';
/** A deployment with the newsletter and a donate button; `bare` has neither. */
const full = testSettings({
  DATABASE_WEB_URL: 'postgresql://web_ro:secret@db.example.org:5432/platform',
  TURNSTILE_SITE_KEY: '1x00000000000000000000BB',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  WEB_FORM_SECRET: Buffer.alloc(32, 0x5a).toString('base64'),
  DONATE_PAYPAL_BUTTON_ID: 'EXAMPLEBUTTON1',
});
const bare = testSettings();

const SEASON: PublicSeason = {
  ...pictured(),
  state: 'registration_open',
  registrationOpensOn: '2027-03-01',
  registrationClosesOn: '2027-05-31',
  trainingDay: '2027-07-10',
  startsOn: '2027-08-02',
  endsOn: '2027-08-13',
  evaluationDay: '2027-08-28',
  startsAt: new Date('2027-08-02T07:00:00Z'),
  statedAge: 16,
  hero: null,
};
const PROMISES: RuleCardsBlock = {
  key: 'bcare000001',
  type: 'rule_cards',
  cards: [{ tone: 'do', title: { en: 'Nobody goes alone' }, items: [] }],
};
/** Written in an order that is not the page's. */
const BLOCKS: Block[] = [
  {
    key: 'bquestion01',
    type: 'questions',
    items: [{ question: { en: 'Where do we sleep?' }, answer: { en: 'With families.' } }],
  },
  { key: 'bstory00001', type: 'story', scenes: [{ words: { en: '10:00 Games in the yard' } }] },
  PROMISES,
  {
    key: 'bfacts00001',
    type: 'facts',
    items: [{ label: { en: 'Teams' }, value: { en: 'Eight to twelve' } }],
  },
];

interface Given {
  season?: Partial<PublicSeason> | null;
  blocks?: readonly Block[];
  locale?: Locale;
  settings?: App.Locals['settings'];
  today?: string;
}

async function draw(given: Given = {}): Promise<string> {
  const { season = {}, blocks = BLOCKS, locale = 'en', settings = full } = given;
  vi.setSystemTime(new Date(`${given.today ?? '2027-05-10'}T09:00:00Z`));
  site.blocks = [...blocks];
  site.season = season === null ? null : { ...SEASON, ...season };
  const container = await AstroContainer.create();
  return container.renderToString(Page, {
    locals: testLocals(locale, { path: '/', settings }),
    request: new Request('https://www.example.org/'),
    partial: false,
  });
}

/** The address and the words of the links marked `mark`. */
const marked = (markup: string, mark: string): { href: string; words: string }[] =>
  [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    .filter(([, attributes = '']) => new RegExp(`\\s${mark}(?=[\\s>=]|$)`).test(attributes))
    .map(([, attributes = '', inner = '']) => ({
      href: /\shref="([^"]*)"/.exec(attributes)?.[1] ?? '',
      words: inner
        .replace(/<[^>]*>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    }));

beforeAll(() => {
  const settings = {
    WEB_ORIGIN: 'https://www.example.org',
    APP_ORIGIN: APP,
    ORG_NAME: 'Lantern Hollow Fellowship',
    DATABASE_WEB_URL: '',
  };
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value);
});
afterAll(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the parts of Home', () => {
  test('stand in the order of the page, whatever order they were written in', async () => {
    const markup = await draw();
    const parts = [
      'data-home-hero',
      'id="mission"',
      'id="bcare000001"',
      'id="bstory00001"',
      'id="season"',
      'id="bquestion01"',
      'data-closing-action',
      '<footer',
    ];
    const places = parts.map((part) => markup.indexOf(part));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((one, other) => one - other));
    const last = markup.slice(places.at(-2), places.at(-1));
    expect(last).toContain('data-share');
    expect(markup.split('data-closing-action')).toHaveLength(2);
  });

  test('are not there while nobody has written them, and say nothing in their place', async () => {
    const markup = await draw({ blocks: [] });
    const t = translator('en');
    for (const words of ['home.care.heading', 'home.day.heading'] as const) {
      expect(markup).not.toContain(t(words));
    }
    expect(markup).toContain('data-closing-action');
  });

  test('say one age, the one the season states', async () => {
    const markup = await draw();
    expect([...markup.matchAll(/(\d+) years/g)].map(([, age]) => age)).toEqual(['16']);
  });
});

describe('the season’s button on Home', () => {
  test.each([
    ['while applications are taken', {}, '2027-05-10', `${APP}/apply/`],
    ['before the first day', { state: 'announced' }, '2027-02-01', '/newsletter'],
    ['after the last day', {}, '2027-06-10', '/newsletter'],
    ['during the mission', { state: 'in_mission' }, '2027-08-05', '/get-involved'],
    ['once it is over', { state: 'thanks' }, '2027-08-20', '/gallery'],
  ] as const)('%s opens the page and ends it', async (_when, season, today, address) => {
    const markup = await draw({ season, today });
    const opening = marked(markup, 'data-apply-anchor');
    const end = marked(markup, 'data-apply-end');
    expect(opening).toHaveLength(1);
    expect(end).toHaveLength(1);
    expect(opening[0]?.href.startsWith(address), opening[0]?.href).toBe(true);
    expect(end[0]?.href).toBe(opening[0]?.href);
  });

  test.each(LOCALES)(
    'leads to the one door of the app where nobody can be notified, in %s',
    async (locale) => {
      const markup = await draw({ locale, settings: bare, today: '2027-06-10' });
      const words = translator(locale)('shell.signIn');
      const [end] = marked(markup, 'data-apply-end');
      expect(end?.href).toBe(`${APP}/`);
      expect(marked(markup, 'data-apply-anchor')[0]?.href).toBe(`${APP}/`);
      expect(marked(markup, 'data-sign-in')).toContainEqual({ href: `${APP}/`, words });
    },
  );
});
