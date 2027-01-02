/**
 * Donate (docs/slices/P1-22.md, 3.14), drawn through Astro's container API: one button in ink, the parts of the page
 * and the links to them, the addresses older links hold, and the three ways to help without money. The readers are
 * replaced and every text is invented. What the parts are made of is giving.test.ts; the letter is
 * support-letter.render.test.ts.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block } from '@platform/content/blocks';
import type { PublicImage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';
import type { PublicSeason } from '@platform/season/public';

import type * as ContentModule from '../src/content.ts';
import { pageContent } from '../src/content.ts';
import type * as HomeModule from '../src/home.ts';
import { HomeReadError, seasonImages } from '../src/home.ts';
import { titleSize } from '@platform/home/pages/parts.ts';
import GetInvolvedPage from '../src/pages/get-involved.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type * as ResourcesModule from '../src/resources.ts';
import type { WebSettings } from '../src/settings.ts';
import { testLocals, testSettings } from './support/locals.ts';
import { pictured } from './support/pictures.ts';

vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});
vi.mock('../src/resources.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ResourcesModule>();
  return { ...original, publicResources: vi.fn(() => Promise.resolve([])) };
});
vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn() };
});
vi.mock('../src/home.ts', async (importOriginal) => {
  const original = await importOriginal<typeof HomeModule>();
  return { ...original, seasonImages: vi.fn() };
});

const photograph = (letter: string): PublicImage => ({
  id: `00000000-0000-4000-8000-00000000${letter}001`,
  width: 1200,
  height: 800,
  variants: [
    { format: 'webp', width: 1200, height: 800, name: `${letter.repeat(32)}.webp`, bytes: 9000 },
  ],
});
/** The photograph of the season, and one an editor put on the page. */
const IMAGE = photograph('b');
const PHOTO = IMAGE.id;
const OWN = photograph('c');
const SEASON: PublicSeason = pictured({
  registrationClosesOn: '2031-04-30',
  statedAge: 16,
  hero: { asset: PHOTO, alt: { en: 'An invented photograph' } },
});

const DONATE: Block = {
  key: 'bdonate0001',
  type: 'donate',
  sentence: { en: 'An invented sentence about giving.', ro: 'O propoziție inventată.' },
  link: { label: { en: 'Other ways to give' }, href: '/get-involved#bother00001' },
};
const DOES: Block = {
  key: 'bdoes000001',
  type: 'rich_text',
  body: { en: 'It pays for an invented bus.' },
};
const OTHER: Block = {
  key: 'bother00001',
  type: 'rich_text',
  body: { en: '## Other ways to give\n\nAn invented account.' },
};

const BUTTON = 'EXAMPLE0BUTTON';
/** The settings of a site with a donate button and a newsletter, or without either. */
function settings(options: { donate?: boolean; forms?: boolean } = {}): WebSettings {
  const { donate = true, forms = true } = options;
  return {
    ...testSettings({ WEB_ROBOTS: 'index' }),
    donate: donate ? { paypalButtonId: BUTTON } : undefined,
    forms: forms ? ({} as WebSettings['forms']) : undefined,
  };
}

interface Options {
  locale?: Locale;
  blocks?: Block[] | null;
  season?: PublicSeason | null;
  settings?: WebSettings;
}

async function draw(options: Options = {}): Promise<{ status: number; markup: string }> {
  const { locale = 'en', blocks = [DONATE, DOES, OTHER], season = SEASON } = options;
  vi.mocked(pageContent).mockImplementation((key) =>
    Promise.resolve(
      key === 'get-involved' && blocks !== null
        ? {
            key,
            publishedAt: new Date('2030-11-30T10:00:00Z'),
            blocks,
            skipped: [],
            images: new Map([[OWN.id, OWN]]),
          }
        : null,
    ),
  );
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(GetInvolvedPage, {
    locals: {
      ...testLocals(locale, {
        path: '/get-involved',
        settings: options.settings ?? settings(),
      }),
      featured: Promise.resolve(season),
    },
    request: new Request('https://www.example.org/get-involved'),
  });
  return { status: response.status, markup: await response.text() };
}

/** The page between its bar and its footer. */
const mainOf = (markup: string): string => /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
const textOf = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
const idsOf = (markup: string): string[] =>
  [...markup.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1] ?? '');
/** The links to the parts, by their address on the page. */
const jumpsOf = (markup: string): string[] => {
  const nav = /<nav\b[^>]*data-page-parts[\s\S]*?<\/nav>/.exec(markup)?.[0] ?? '';
  return [...nav.matchAll(/href="#([^"]+)"/g)].map((match) => match[1] ?? '');
};
/** The names of the parts, in their order. */
const partsOf = (markup: string): string[] =>
  [...markup.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/g)].map((match) => textOf(match[1] ?? ''));
/** The words of the element that `id` names, to its end tag. */
function lineOf(markup: string, id: string): { href: string | undefined; text: string } {
  const line = new RegExp(`<li id="${id}"[\\s\\S]*?</li>`).exec(markup)?.[0] ?? '';
  return { href: /href="([^"]+)"/.exec(line)?.[1], text: textOf(line) };
}

beforeEach(() => {
  vi.mocked(seasonImages)
    .mockReset()
    .mockResolvedValue(new Map([[PHOTO, IMAGE]]));
});

describe('the head of Donate', () => {
  test.each(LOCALES)('holds the one button in %s, in ink, with where it leads', async (locale) => {
    const t = translator(locale);
    const { status, markup } = await draw({ locale });
    expect(status).toBe(200);
    const main = mainOf(markup);
    expect(textOf(/<h1\b[\s\S]*?<\/h1>/.exec(main)?.[0] ?? '')).toBe(t('shell.donate'));
    expect(main.match(/<form\b/g)).toHaveLength(1);
    expect(main).toMatch(/<form\b[^>]*method="post"/);
    expect(main).toContain('bg-ink!');
    // One orange thing at a time: this page has none of its own, and the bar's steps aside for the button.
    expect(main).not.toContain('rw-btn--primary');
    expect(main).toMatch(/data-apply-anchor[^>]*>(?:\s*<div\b[^>]*>)?\s*<form\b/);
    expect(textOf(main)).toContain(t('give.opens'));
  });

  test('has neither the button nor its note without a donate button, and leaves the bar its Apply', async () => {
    const { markup } = await draw({ settings: settings({ donate: false }) });
    const main = mainOf(markup);
    expect(main).not.toContain('<form');
    expect(main).not.toContain('data-apply-anchor');
    expect(textOf(main)).not.toContain(translator('en')('give.opens'));
    expect(partsOf(main)).toEqual(['Other ways to give', 'What a gift does', 'Help without money']);
  });

  test('draws the hero an editor put first: its headline, its sentence and its quiet link', async () => {
    const hero: Block = {
      key: 'bhero000001',
      type: 'hero',
      headline: { en: 'An invented headline' },
      sentence: { en: 'An invented sentence of the hero.' },
      link: { label: { en: 'How we spend it' }, href: '/about' },
    };
    const main = mainOf((await draw({ blocks: [hero, DOES] })).markup);
    expect(textOf(/<h1\b[\s\S]*?<\/h1>/.exec(main)?.[0] ?? '')).toBe('An invented headline');
    expect(main.match(/<h1\b/g)).toHaveLength(1);
    expect(textOf(main)).toContain('An invented sentence of the hero.');
    expect(main).toMatch(/<a href="\/about"[^>]*>\s*How we spend it/);
  });

  test('is said in the language it is written in, at a size its longest word fits', async () => {
    const hero: Block = {
      key: 'bhero000001',
      type: 'hero',
      headline: { en: 'An invented headline' },
      sentence: { en: 'An invented sentence of the hero.' },
    };
    const english = mainOf((await draw({ blocks: [hero, DOES], locale: 'ro' })).markup);
    expect(english).toMatch(/<h1\b[^>]*lang="en"/);
    expect(english).toMatch(/<p\b[^>]*lang="en"[^>]*>\s*An invented sentence of the hero\./);
    const own = mainOf((await draw({ locale: 'ro' })).markup);
    const [title] = /<h1\b[^>]*>/.exec(own) ?? [''];
    expect(title).not.toContain('lang=');
    expect(title).toContain(titleSize(translator('ro')('shell.donate')));
    expect(own).toMatch(/<p\b(?![^>]*lang=)[^>]*>\s*O propoziție inventată\./);
  });

  test('opens with the photograph of its block before the season’s, the one picture fetched at once', async () => {
    const pictures: Block[] = [
      {
        ...DONATE,
        picture: { asset: OWN.id, alt: { en: 'A photograph of the page' } },
      },
      {
        key: 'bstory00001',
        type: 'story',
        scenes: [
          {
            words: { en: 'An invented scene' },
            picture: { asset: OWN.id, alt: { en: 'A scene' } },
          },
        ],
      },
    ];
    const main = mainOf((await draw({ blocks: pictures })).markup);
    expect(main).toContain('alt="A photograph of the page"');
    expect(main).not.toContain('alt="An invented photograph"');
    expect(main).toContain('alt="A scene"');
    expect(main.match(/loading="eager"/g)).toHaveLength(1);
  });

  test('opens with the season’s photograph, and keeps its words when that cannot be read', async () => {
    const drawn = mainOf((await draw()).markup);
    expect(drawn).toContain('alt="An invented photograph"');
    expect(drawn).toContain('loading="eager"');
    vi.mocked(seasonImages).mockRejectedValue(new HomeReadError('season_images', 'ECONNREFUSED'));
    const { status, markup } = await draw();
    expect(status).toBe(200);
    expect(mainOf(markup)).not.toContain('<img');
    expect(textOf(mainOf(markup))).toContain('An invented sentence about giving.');
  });
});

describe('the parts of Donate', () => {
  test('are linked at the top in their order, each link to one element of the page', async () => {
    const main = mainOf((await draw()).markup);
    expect(jumpsOf(main)).toEqual(['does', 'other', 'help']);
    expect(partsOf(main)).toEqual(['What a gift does', 'Other ways to give', 'Help without money']);
    const ids = idsOf(main);
    for (const id of jumpsOf(main)) {
      expect(ids.filter((other) => other === id)).toHaveLength(1);
      // Its section has the name a reader hears on arriving there.
      expect(main).toMatch(new RegExp(`<section id="${id}"[^>]*aria-labelledby="${id}-name"`));
      expect(ids).toContain(`${id}-name`);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('answer at the addresses older links hold', async () => {
    const ids = idsOf(mainOf((await draw()).markup));
    for (const id of ['give', 'join', 'bdonate0001', 'bdoes000001', 'bother00001']) {
      expect(ids, id).toContain(id);
    }
  });

  test('leave out what a gift does until somebody writes it', async () => {
    const main = mainOf((await draw({ blocks: [DONATE, OTHER] })).markup);
    expect(textOf(main)).not.toContain(translator('en')('getInvolved.does'));
    expect(jumpsOf(main)).toEqual(['other', 'help']);
  });

  test('ask for a question about a gift under the other ways, by the form on About us', async () => {
    const main = mainOf((await draw()).markup);
    expect(textOf(main)).toContain('A question about a gift? Write to us .');
    expect(main).toContain('href="/about#write"');
    // The owner's words that lead to that form are not followed by a second link to it.
    const leads: Block = { ...OTHER, body: { en: 'Write [to us](/contact).' } };
    const once = mainOf((await draw({ blocks: [DONATE, leads] })).markup);
    expect(textOf(once)).not.toContain('A question about a gift?');
  });

  test('are called by the heading their text brings, in the part and in the link to it', async () => {
    const bank: Block = {
      ...OTHER,
      body: { en: '## By bank transfer\n\nAn invented account.' },
    };
    const main = mainOf((await draw({ blocks: [DONATE, bank], locale: 'ro' })).markup);
    expect(partsOf(main)[0]).toBe('By bank transfer');
    expect(main).toMatch(/<h2\b[^>]*lang="en"[^>]*>\s*By bank transfer/);
    expect(main).toMatch(/<a href="#other" lang="en"[^>]*>\s*By bank transfer/);
  });

  test('set the ways an editor names one level below the name of the part', async () => {
    const several: Block = {
      ...OTHER,
      body: { en: '## By bank transfer\n\nAn account.\n\n## With things\n\nPaint.' },
    };
    const main = mainOf((await draw({ blocks: [DONATE, several] })).markup);
    expect(partsOf(main)).toEqual(['Other ways to give', 'Help without money']);
    expect(
      [...main.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/g)].map((match) => textOf(match[1] ?? '')),
    ).toEqual(['By bank transfer', 'With things']);
  });

  test('fold their links on a phone once there are many, so that the first part stays near the top', async () => {
    const many = Array.from({ length: 7 }, (_, index): Block => ({
      key: `bmany00000${String(index)}`,
      type: 'rich_text',
      body: { en: `## Invented part ${String(index)}\n\nIts words.` },
    }));
    const main = mainOf((await draw({ blocks: [DONATE, ...many] })).markup);
    const fold = /<details\b[\s\S]*?<\/details>/.exec(main)?.[0] ?? '';
    expect(fold).toContain('md:hidden');
    expect([...fold.matchAll(/href="#([^"]+)"/g)].map((match) => match[1])).toEqual(jumpsOf(main));
    expect(mainOf((await draw()).markup)).not.toContain('<details');
  });

  test('break an account number written without spaces where the column ends', async () => {
    const other = await draw();
    expect(
      /<div[^>]*class="([^"]*)"[^>]*>\s*<p[^>]*>\s*An invented account\./.exec(
        mainOf(other.markup),
      )?.[1],
    ).toContain('wrap-break-word');
  });

  test('mark the English that stands in for the page’s language', async () => {
    const main = mainOf((await draw({ locale: 'ro' })).markup);
    expect(main).toMatch(/<div lang="en"[^>]*>\s*<p[^>]*>\s*An invented account\./);
    // The name of the part is the site's own, in the language of the page.
    expect(partsOf(main)).toContain('Alte moduri de a dona');
  });

  test('stand without a revision where the site has a donate button, and not at all without either', async () => {
    const own = await draw({ blocks: null });
    expect(own.status).toBe(200);
    expect(textOf(mainOf(own.markup))).toContain(translator('en')('give.sentence'));
    expect(partsOf(mainOf(own.markup))).toEqual(['Help without money']);
    expect(own.markup).not.toContain('noindex');
    const none = await draw({ blocks: null, settings: settings({ donate: false }) });
    expect(none.status).toBe(200);
    expect(textOf(mainOf(none.markup))).toContain(translator('en')('pages.empty.text'));
    expect(none.markup).toContain('noindex');
  });
});

describe('help without money', () => {
  test('leads to the application while it is open, with the season’s age and last day', async () => {
    const line = lineOf((await draw()).markup, 'join');
    expect(line.href).toContain('https://app.example.org');
    expect(line.text).toBe('Come with us From 16 years. Applications are open until 30 April.');
  });

  test('leads to the newsletter once applications are closed, and says so', async () => {
    const line = lineOf(
      (await draw({ season: { ...SEASON, state: 'preparation' } })).markup,
      'join',
    );
    expect(line.href).toBe('/newsletter');
    expect(line.text).toBe(`Come with us ${translator('en')('getInvolved.join.closed')}`);
  });

  test('promises no letter where the site sends none', async () => {
    const { markup } = await draw({ season: null, settings: settings({ forms: false }) });
    const main = mainOf(markup);
    expect(textOf(main)).not.toContain(translator('en')('getInvolved.join.closed'));
    expect(main).not.toContain('href="/newsletter"');
  });

  test('offers a place by the form that asks about one', async () => {
    expect(mainOf((await draw()).markup)).toContain('href="/about?subject=place#write"');
  });

  test('ends the page: the season’s action is not said once more', async () => {
    const { markup } = await draw();
    expect(markup).not.toContain('data-closing-action');
    expect(partsOf(mainOf(markup)).at(-1)).toBe('Help without money');
  });
});
