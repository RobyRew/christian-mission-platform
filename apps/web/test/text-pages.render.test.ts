/**
 * The pages read for what they say, the newsletter and the end of the home page (docs/slices/P1-22.md, 3.14), drawn
 * through Astro's container API: the title beside the words, since when they are in force, and a link to each part;
 * the one field; and the season's action once more, on the home page alone. The readers are replaced and every text
 * is invented.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block } from '@platform/content/blocks';
import { type Locale, LOCALES, translator } from '@platform/i18n';

import ClosingAction from '../src/components/ClosingAction.astro';
import type * as ContentModule from '../src/content.ts';
import { pageContent } from '../src/content.ts';
import { titleSize } from '@platform/home/pages/parts.ts';
import NewsletterPage from '../src/pages/newsletter.astro';
import PrivacyPage from '../src/pages/privacy.astro';
import TermsPage from '../src/pages/terms.astro';
import type * as PicturesModule from '../src/pictures.ts';
import type { WebSettings } from '../src/settings.ts';
import type * as ShownModule from '../src/shown-pages.ts';
import { shownPages } from '../src/shown-pages.ts';
import { testLocals, testSettings } from './support/locals.ts';
import { pictured } from './support/pictures.ts';

vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});
vi.mock('../src/shown-pages.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ShownModule>();
  return { ...original, shownPages: vi.fn(original.shownPages) };
});
vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn() };
});

/** `count` invented sections, one block each. */
const sections = (count: number): Block[] =>
  Array.from({ length: count }, (_, index) => ({
    key: `bpart${String(index + 1).padStart(6, '0')}`,
    type: 'rich_text',
    body: {
      en: `## Invented part ${String(index + 1)}\n\nIts words.`,
      ro: `## Partea inventată ${String(index + 1)}\n\nCuvintele ei.`,
    },
  }));

const FORMS = {
  formSecret: new Uint8Array(32),
  siteKey: 'invented-key',
  botCheckOrigin: 'https://bot.example.org',
} as unknown as WebSettings['forms'];

type Page = Parameters<AstroContainer['renderToResponse']>[0];

async function draw(
  page: Page,
  path: string,
  options: { locale?: Locale; blocks?: Block[] | null; forms?: boolean } = {},
): Promise<{ status: number; markup: string }> {
  const { locale = 'en', blocks = sections(4), forms = true } = options;
  vi.mocked(pageContent).mockImplementation((key) =>
    Promise.resolve(
      blocks === null
        ? null
        : {
            key,
            // Half past one in the morning of 1 December where the organisation is.
            publishedAt: new Date('2030-11-30T23:30:00Z'),
            blocks,
            skipped: [],
            images: new Map(),
          },
    ),
  );
  const settings = { ...testSettings(), forms: forms ? FORMS : undefined };
  const container = await AstroContainer.create();
  const response = await container.renderToResponse(page, {
    locals: { ...testLocals(locale, { path, settings }), featured: Promise.resolve(pictured()) },
    request: new Request(`https://www.example.org${path}`),
  });
  return { status: response.status, markup: await response.text() };
}

const mainOf = (markup: string): string => /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
const textOf = (markup: string): string =>
  markup
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const headOf = (markup: string): string =>
  /<header\b[^>]*data-page-header[\s\S]*?<\/header>/.exec(markup)?.[0] ?? '';

beforeEach(() => {
  vi.mocked(pageContent).mockReset();
});

describe('a page of text', () => {
  test.each([
    ['Privacy', PrivacyPage, '/privacy'],
    ['Terms', TermsPage, '/terms'],
  ])('%s has its name, since when, and a link to each part', async (name, page, path) => {
    const { status, markup } = await draw(page, path);
    expect(status).toBe(200);
    const main = mainOf(markup);
    const head = headOf(main);
    expect(textOf(/<h1\b[\s\S]*?<\/h1>/.exec(head)?.[0] ?? '')).toBe(name);
    expect(textOf(head)).toContain('Since 1 December 2030');
    const nav = /<nav\b[^>]*data-page-parts[\s\S]*?<\/nav>/.exec(head)?.[0] ?? '';
    expect(nav).toContain('aria-label="On this page"');
    const links = [...nav.matchAll(/href="#([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(links).toEqual(sections(4).map(({ key }) => key));
    for (const id of links) expect(main.split(` id="${id}"`), id).toHaveLength(2);
    // The words take the width of a line that is read, whatever the width of the page.
    expect(main).toContain('max-w-measure');
    expect(markup).not.toContain('data-closing-action');
  });

  test('says the day in the language of the page', async () => {
    const { markup } = await draw(PrivacyPage, '/privacy', { locale: 'ro' });
    expect(textOf(headOf(markup))).toContain('Din 1 decembrie 2030');
    expect(textOf(headOf(markup))).toContain('Partea inventată 2');
  });

  test('folds the links of a long notice on a phone, and lists them at a desk', async () => {
    const long = headOf((await draw(PrivacyPage, '/privacy', { blocks: sections(17) })).markup);
    expect(long).toContain('<details');
    const links = long.match(/<a\b[^>]*href="#bpart000017"[^>]*>/g) ?? [];
    expect(links).toHaveLength(2);
    // Each a finger high at a desk too (3.15), however many there are; and a long word of a name breaks.
    for (const link of links) {
      expect(link).toContain('min-h-target');
      expect(link).not.toMatch(/:min-h-/);
      expect(link).toContain('wrap-anywhere');
    }
    const short = headOf((await draw(PrivacyPage, '/privacy', { blocks: sections(5) })).markup);
    expect(short).not.toContain('<details');
  });

  test('sets its name at a size the longest word of it fits, beside the words and above them', async () => {
    const { markup } = await draw(PrivacyPage, '/privacy', { locale: 'ro' });
    const [title] = /<h1\b[^>]*>/.exec(mainOf(markup)) ?? [''];
    expect(title).toContain(titleSize(translator('ro')('nav.privacy')));
  });

  test('marks a part written in English alone, in the words and in the link to it', async () => {
    const english: Block = {
      key: 'bpart000002',
      type: 'rich_text',
      body: { en: '## An English part\n\nEnglish words.' },
    };
    const { markup } = await draw(PrivacyPage, '/privacy', {
      locale: 'ro',
      blocks: [...sections(1), english],
    });
    const main = mainOf(markup);
    expect(main).toMatch(/<section\b[^>]*id="bpart000002"[^>]*lang="en"/);
    expect(main).toMatch(/<a\b[^>]*href="#bpart000002"[^>]*lang="en"/);
    expect(main).not.toMatch(/<section\b[^>]*id="bpart000001"[^>]*lang=/);
  });

  test('draws a block of another type under its words, and a hero of the editor’s as it is', async () => {
    const questions: Block = {
      key: 'bquest00001',
      type: 'questions',
      items: [{ question: { en: 'An invented question?' }, answer: { en: 'An answer.' } }],
    };
    const below = mainOf(
      (await draw(PrivacyPage, '/privacy', { blocks: [questions, ...sections(2)] })).markup,
    );
    expect(below.indexOf('An invented question?')).toBeGreaterThan(below.indexOf('Its words.'));

    const hero: Block = {
      key: 'bhero000001',
      type: 'hero',
      headline: { en: 'An invented headline' },
    };
    const opened = mainOf(
      (await draw(PrivacyPage, '/privacy', { blocks: [hero, ...sections(2)] })).markup,
    );
    expect(opened.match(/<h1\b/g)).toHaveLength(1);
    expect(textOf(/<h1\b[\s\S]*?<\/h1>/.exec(opened)?.[0] ?? '')).toBe('An invented headline');
    expect(textOf(opened)).toContain('Its words.');
  });

  test('has no list of links for one part, which stands right under the title', async () => {
    const { markup } = await draw(TermsPage, '/terms', { blocks: sections(1) });
    expect(markup).not.toContain('data-page-parts');
  });

  test('without a revision says so, and claims no day', async () => {
    const { status, markup } = await draw(TermsPage, '/terms', { blocks: null });
    expect(status).toBe(200);
    expect(textOf(mainOf(markup))).toContain(translator('en')('pages.empty.text'));
    expect(textOf(mainOf(markup))).not.toContain('Since');
  });

  test('without a revision leads home by a link beside its buttons, and by a button alone', async () => {
    const wayHome = (markup: string): string =>
      /<a\b[^>]*href="\/"[^>]*>/.exec(mainOf(markup))?.[0] ?? '';
    const beside = (await draw(TermsPage, '/terms', { blocks: null })).markup;
    expect(mainOf(beside)).toContain('href="/newsletter"');
    expect(wayHome(beside)).not.toBe('');
    expect(wayHome(beside)).not.toContain('rw-btn');
    // With no other page to show and none of the forms, home is the one thing to offer.
    vi.mocked(shownPages).mockResolvedValue(new Set<string>());
    const alone = (await draw(TermsPage, '/terms', { blocks: null, forms: false })).markup;
    expect(wayHome(alone)).toContain('rw-btn');
  });
});

describe('the newsletter', () => {
  test.each(LOCALES)('has its name and what is sent beside one field in %s', async (locale) => {
    const t = translator(locale);
    const { status, markup } = await draw(NewsletterPage, '/newsletter', { locale });
    expect(status).toBe(200);
    const main = mainOf(markup);
    expect(textOf(headOf(main))).toBe(
      `${t('newsletter.box.heading')} ${t('newsletter.box.intro')}`,
    );
    expect(main.match(/type="email"/g)).toHaveLength(1);
    expect(textOf(main)).toContain(t('newsletter.box.subscribe'));
    expect(textOf(main)).toContain(t('newsletter.consent'));
  });

  test('says that the form is not available where the site has no settings for it', async () => {
    const { status, markup } = await draw(NewsletterPage, '/newsletter', { forms: false });
    expect(status).toBe(200);
    expect(mainOf(markup)).not.toContain('<form');
    expect(textOf(mainOf(markup))).toContain(translator('en')('contact.unavailable'));
  });
});

describe('the end of the home page', () => {
  test.each(LOCALES)('says "Come with us" and Apply in %s', async (locale) => {
    const t = translator(locale);
    const container = await AstroContainer.create();
    const markup = await container.renderToString(ClosingAction, {
      props: { locale, season: pictured() },
      locals: testLocals(locale),
      request: new Request('https://www.example.org/'),
      partial: true,
    });
    expect(textOf(/<h2\b[\s\S]*?<\/h2>/.exec(markup)?.[0] ?? '')).toBe(t('closing.apply'));
    expect(markup).toContain('href="https://app.example.org');
  });
});
