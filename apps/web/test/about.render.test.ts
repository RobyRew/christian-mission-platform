/**
 * The page `/about` and the answers of the two addresses its forms post to (docs/slices/P1-22.md, 3.14 and section
 * 4), drawn through Astro's container API with their readers replaced: the parts and the links to them, the two
 * forms and the subject they open with, the people who can be written to, what the page is without anything
 * published, and the answers. Words are read from `@platform/i18n` by key, never copied here.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { Block } from '@platform/content/blocks';
import type { PublishedPage } from '@platform/content/public';
import { type Locale, LOCALES, translator } from '@platform/i18n';

import WritePage from '../src/components/contact/WritePage.astro';
import type * as ContentModule from '../src/content.ts';
import { ContentReadError, pageContent } from '../src/content.ts';
import { freshState } from '../src/forms/post.ts';
import type * as WriteModule from '../src/forms/write.ts';
import { listedRoutes, nearCountries } from '../src/forms/write.ts';
import type * as HomeModule from '../src/home.ts';
import { HomeReadError, seasonImages } from '../src/home.ts';
import AboutPage from '../src/pages/about.astro';
import ContactPage from '../src/pages/contact/index.astro';
import LocationPage from '../src/pages/contact/location.astro';
import type * as PicturesModule from '../src/pictures.ts';
import { testLocals, testSettings } from './support/locals.ts';
import { pictured } from './support/pictures.ts';

vi.mock('../src/pictures.ts', async (importOriginal) => {
  const original = await importOriginal<typeof PicturesModule>();
  return { ...original, picturesFor: () => Promise.resolve([]) };
});
vi.mock('../src/content.ts', async (importOriginal) => {
  const original = await importOriginal<typeof ContentModule>();
  return { ...original, pageContent: vi.fn(() => Promise.resolve(null)) };
});
vi.mock('../src/home.ts', async (importOriginal) => {
  const original = await importOriginal<typeof HomeModule>();
  return { ...original, seasonImages: vi.fn(() => Promise.resolve(new Map())) };
});
vi.mock('../src/forms/write.ts', async (importOriginal) => {
  const original = await importOriginal<typeof WriteModule>();
  return {
    ...original,
    listedRoutes: vi.fn(() => Promise.resolve([])),
    nearCountries: vi.fn(() => Promise.resolve([])),
  };
});

// ---------------------------------------------------------------------------------------------------------
// Invented content
// ---------------------------------------------------------------------------------------------------------

const ROUTES = [
  { key: 'general', label: null },
  { key: 'director', label: { en: 'For the director', ro: 'Pentru director' } },
];

const ABOUT: Block[] = [
  {
    key: 'btext000001',
    type: 'rich_text',
    body: { en: 'We come back every summer.', ro: 'Ne întoarcem în fiecare vară.' },
  },
  {
    key: 'bteam000001',
    type: 'people',
    people: [
      { name: 'Dan Example', role: { en: 'Director', ro: 'Director' }, contact: 'director' },
      { name: 'Mara Example', role: { en: 'Programme', ro: 'Program' }, contact: 'unlisted' },
    ],
  },
];

const PICTURE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const IMAGE = {
  asset: PICTURE,
  width: 1600,
  height: 900,
  variants: [
    { name: 'larkspur-hero.webp', format: 'webp', width: 1600, height: 900, bytes: 90_000 },
  ],
};

const page = (blocks: Block[]): PublishedPage =>
  ({ blocks, images: new Map(), skipped: [] }) as unknown as PublishedPage;

/** A site that may be indexed, without the forms. */
const WITHOUT_FORMS = testSettings({ WEB_ROBOTS: 'index' });

/** The settings of the two forms. The address is an invented one: what would read it is replaced above. */
const WITH_FORMS = testSettings({
  WEB_ROBOTS: 'index',
  DATABASE_WEB_URL: 'postgres://web_ro@127.0.0.1:1/none',
  TURNSTILE_SITE_KEY: '1x00000000000000000000AA',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  WEB_FORM_SECRET: Buffer.alloc(32, 7).toString('base64'),
});

/** What the site has published, by page. */
function publish(pages: Readonly<Record<string, Block[]>>): void {
  vi.mocked(pageContent).mockImplementation((key) => {
    const blocks = pages[key];
    return Promise.resolve(blocks === undefined ? null : page(blocks));
  });
}

beforeEach(() => {
  publish({ about: ABOUT });
  vi.mocked(listedRoutes).mockResolvedValue(ROUTES);
  vi.mocked(nearCountries).mockResolvedValue(['RO', 'MD']);
  vi.mocked(seasonImages).mockResolvedValue(new Map());
});

const FILES = {
  '/about': AboutPage,
  '/contact': ContactPage,
  '/contact/location': LocationPage,
} as const;

interface Asked {
  locale?: Locale;
  query?: string;
  forms?: boolean;
  hero?: boolean;
  /** The body of a post; a read without it. */
  body?: string;
}

async function ask(
  path: keyof typeof FILES,
  { locale = 'en', query = '', forms = true, hero = false, body }: Asked = {},
): Promise<{ status: number; headers: Headers; html: string }> {
  const container = await AstroContainer.create();
  const settings = forms ? WITH_FORMS : WITHOUT_FORMS;
  const season = pictured(hero ? { hero: { asset: PICTURE, alt: null } } : {});
  const answer = await container.renderToResponse(FILES[path], {
    request: new Request(
      `https://www.example.org${path}${query}`,
      body === undefined
        ? {}
        : {
            method: 'POST',
            body,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          },
    ),
    locals: { ...testLocals(locale, { path, settings }), featured: Promise.resolve(season) },
    partial: false,
  });
  return { status: answer.status, headers: answer.headers, html: await answer.text() };
}

// ---------------------------------------------------------------------------------------------------------
// A small reader of the markup
// ---------------------------------------------------------------------------------------------------------

const main = (html: string): string => /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? '';

/** The markup of the form that posts to `action`. */
function formTo(html: string, action: string): string {
  const found = [...html.matchAll(/<form\b([^>]*)>[\s\S]*?<\/form>/g)].find((match) =>
    (match[1] ?? '').includes(`action="${action}"`),
  );
  if (found === undefined) throw new Error(`no form posts to ${action}`);
  return found[0];
}

/** The value of the radio button or the option chosen in the group `name`. */
function chosen(html: string, name: string): string | undefined {
  const radio = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)]
    .map((match) => match[0])
    .find((tag) => tag.includes(`name="${name}"`) && /\schecked(?=[\s>=])/.test(tag));
  return radio === undefined ? undefined : /value="([^"]*)"/.exec(radio)?.[1];
}

/** The links at the top of the page, as the address and the words of each. */
function partsOf(html: string): (string | undefined)[][] {
  const nav = /<nav\b[^>]*data-page-parts[\s\S]*?<\/nav>/.exec(html)?.[0] ?? '';
  return [...nav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>\s*([^<]*?)\s*<\/a>/g)].map((match) => [
    match[1],
    match[2],
  ]);
}

const heading = (html: string): string | undefined =>
  /<h1\b[^>]*>\s*([\s\S]*?)\s*<\/h1>/.exec(html)?.[1]?.replace(/<[^>]*>/g, '');

// ---------------------------------------------------------------------------------------------------------

describe('the page', () => {
  test.each([...LOCALES])(
    'in %s its parts are linked at the top, each to a part it draws',
    async (locale) => {
      const t = translator(locale);
      const { html, status } = await ask('/about', { locale });
      expect(status).toBe(200);
      expect(heading(html)).toBe(t('pages.about.title'));
      expect(partsOf(html)).toEqual([
        ['#who', t('pages.about.who')],
        ['#people', t('pages.about.people')],
        ['#write', t('contact.form.heading')],
      ]);
      for (const id of ['who', 'people', 'write']) {
        expect(html).toMatch(new RegExp(`<section[^>]*\\bid="${id}"`));
      }
    },
  );

  test('in Spanish the page and its first part have two names', () => {
    const t = translator('es');
    expect([t('pages.about.title'), t('pages.about.who')]).toEqual([
      'Sobre nosotros',
      'Quiénes somos',
    ]);
  });

  test('a hero of the Editor names the page, says its sentence and describes it to a search engine', async () => {
    publish({
      about: [
        {
          key: 'bhero000001',
          type: 'hero',
          headline: { en: 'The people of Lantern Hollow' },
          sentence: { en: 'A few churches and one village.' },
        },
        ...ABOUT,
      ],
    });
    const { html } = await ask('/about');
    expect(heading(html)).toBe('The people of Lantern Hollow');
    expect(main(html)).toContain('A few churches and one village.');
    expect(html).toContain('content="A few churches and one village."');
  });

  test('it opens with the picture of the season, and without one when it cannot be read', async () => {
    vi.mocked(seasonImages).mockResolvedValue(new Map([[PICTURE, IMAGE]]) as never);
    expect((await ask('/about', { hero: true })).html).toContain('/files/larkspur-hero.webp');
    vi.mocked(seasonImages).mockRejectedValue(new HomeReadError('season_images', 'ECONNREFUSED'));
    const without = await ask('/about', { hero: true });
    expect(without.status).toBe(200);
    expect(main(without.html)).not.toContain('/files/');
  });

  test('a person has a link to write only for a subject the form offers', async () => {
    const { html } = await ask('/about');
    expect([...html.matchAll(/data-write-to="([^"]*)"/g)].map((match) => match[1])).toEqual([
      'director',
    ]);
    expect(html).toContain('href="/about?to=director#write"');
    expect(html).toContain(translator('en')('contact.person.write', { name: 'Dan' }));
  });

  test('the season’s button is not repeated at its end', async () => {
    expect(main((await ask('/about')).html)).not.toContain('/apply');
  });

  test('without anything published it is its name and the form; without the form too, it asks not to be indexed', async () => {
    publish({});
    const written = await ask('/about');
    expect(written.html).not.toContain('noindex');
    expect(partsOf(written.html)).toEqual([]);
    expect(formTo(written.html, '/contact')).not.toBe('');
    const empty = await ask('/about', { forms: false });
    expect(empty.html).toContain('noindex');
    expect(empty.html).toContain(translator('en')('pages.empty.text'));
  });

  test('a page that cannot be read is the error page; the people of the contact page only stay away', async () => {
    vi.mocked(pageContent).mockImplementation((key) =>
      key === 'about'
        ? Promise.reject(new ContentReadError('about', 'ECONNREFUSED'))
        : Promise.resolve(null),
    );
    expect((await ask('/about')).status).toBe(500);
    vi.mocked(pageContent).mockImplementation((key) =>
      key === 'about'
        ? Promise.resolve(page(ABOUT))
        : Promise.reject(new ContentReadError('contact', 'ECONNREFUSED')),
    );
    const { html, status } = await ask('/about');
    expect(status).toBe(200);
    expect(html).toContain('Mara Example');
  });
});

describe('the two forms', () => {
  test('stand on the page, each with its address, its token, its honeypot and its bot check', async () => {
    const { html, headers } = await ask('/about');
    expect(headers.get('cache-control')).toBe('no-store');
    const forms = ['/contact', '/contact/location'].map((action) => formTo(html, action));
    const tokens = forms.map((form) => /name="form_token" value="([^"]+)"/.exec(form)?.[1]);
    expect(new Set(tokens).size).toBe(2);
    expect(tokens).not.toContain(undefined);
    for (const form of forms) {
      expect(form).toMatch(/name="website"[^>]*tabindex="-1"/);
      expect(form).toMatch(/data-bot-check/);
    }
    expect(forms.map((form) => /data-action="([^"]*)"/.exec(form)?.[1])).toEqual([
      'contact',
      'location',
    ]);
  });

  test('the bot check is not asked for with the page: its script has an address and no element', async () => {
    const { html } = await ask('/about');
    expect(html).toMatch(/data-script="https:\/\/[^"]+\/turnstile\/v0\/api\.js"/);
    expect(html).not.toMatch(/<script[^>]*src="https:/);
    expect(html).not.toContain('cf-turnstile"');
  });

  test.each([
    ['', 'general'],
    ['?to=director', 'director'],
    ['?to=unlisted', 'general'],
    ['?subject=place', 'location'],
  ])('/about%s opens with the subject %s', async (query, subject) => {
    expect(chosen((await ask('/about', { query })).html, 'route')).toBe(subject);
  });

  test('more than five subjects are a list', async () => {
    vi.mocked(listedRoutes).mockResolvedValue(
      Array.from({ length: 5 }, (_, index) => ({
        key: `subject-${String(index)}`,
        label: { en: `Subject ${String(index)}` },
      })),
    );
    const form = formTo((await ask('/about', { query: '?subject=place' })).html, '/contact');
    expect(form).toMatch(/<select[^>]*name="route"/);
    expect(form).toMatch(/<option value="location" selected/);
    expect(form).not.toContain('type="radio"');
  });

  test('the countries of the regions stand first in the list, and none is chosen', async () => {
    const form = formTo((await ask('/about')).html, '/contact/location');
    const list = /<select[^>]*name="country"[\s\S]*?<\/select>/.exec(form)?.[0] ?? '';
    const values = [...list.matchAll(/<option value="([^"]*)"/g)].map((match) => match[1]);
    expect(values.slice(0, 3)).toEqual(['', 'RO', 'MD']);
    expect(values.filter((value) => value === 'RO')).toHaveLength(1);
    expect(list).toMatch(/<option value="" selected/);
    expect(chosen(form, 'site')).toBeUndefined();
  });

  test('without the form settings one sentence stands in their place', async () => {
    const { html, headers } = await ask('/about', { forms: false });
    expect(main(html)).toContain(translator('en')('contact.unavailable'));
    expect(main(html)).not.toContain(translator('en')('contact.form.answer'));
    expect(main(html)).not.toContain('<form');
    expect(headers.get('cache-control')).not.toBe('no-store');
  });
});

describe('the answers', () => {
  test('a post without a token is answered with both forms, what was typed in its own', async () => {
    const { html, status } = await ask('/contact', {
      body: 'name=Ada+Example&email=ada%40example.org&route=director&body=Good+morning+to+all',
    });
    expect(status).toBe(400);
    const form = formTo(html, '/contact');
    expect(form).toContain('value="Ada Example"');
    expect(form).toContain('Good morning to all');
    expect(chosen(form, 'route')).toBe('director');
    expect(formTo(html, '/contact/location')).not.toContain('Ada Example');
  });

  test('an offer is answered with "A place for a mission" chosen', async () => {
    const { html, status } = await ask('/contact/location', {
      body: 'site=church&country=MD&place=Example+Village&name=Ada+Example',
    });
    expect(status).toBe(400);
    expect(chosen(html, 'route')).toBe('location');
    const form = formTo(html, '/contact/location');
    expect(chosen(form, 'site')).toBe('church');
    expect(form).toMatch(/<option value="MD" selected/);
  });

  // Below "Write to us" a heading is one level under it: a part of About us, the heading of the two addresses, which
  // draw the answer of a post alone (src/moved.ts).
  test.each([
    ['/about', 'h3', {}],
    ['/contact', 'h2', { body: 'route=director' }],
    ['/contact/location', 'h2', { body: 'site=church' }],
  ] as const)('a heading in the forms of %s is an %s', async (path, level, asked) => {
    const { html } = await ask(path, asked);
    const forms = ['/contact', '/contact/location'].map((action) => formTo(html, action)).join('');
    expect([...forms.matchAll(/<(h[1-6])\b/g)].map((match) => match[1])).toEqual([level]);
  });

  test('the summary of an offer at fault stands one level under the heading of the page', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(WritePage, {
      props: {
        title: 'Example',
        description: 'Example',
        message: freshState('message', WITH_FORMS),
        place: {
          ...freshState('location', WITH_FORMS),
          status: 422,
          notice: 'fields',
          errors: [{ field: 'place', code: 'blank' }],
        },
        listed: ROUTES,
        near: [],
        asked: 'location',
      },
      locals: {
        ...testLocals('en', { path: '/contact/location', settings: WITH_FORMS }),
        featured: Promise.resolve(pictured({})),
      },
      partial: false,
    });
    expect(html).toMatch(/<h2[^>]*id="location-summary"/);
  });

  test('a message posted with the subject of a place is no refusal: the fields of the offer answer it', async () => {
    const { html, status } = await ask('/contact', {
      body: 'route=location&name=Ada+Example&email=&body=A+yard+by+the+river',
    });
    expect(status).toBe(200);
    expect(chosen(html, 'route')).toBe('location');
    // What was typed for the message stands in the fields of the offer that ask the same.
    const form = formTo(html, '/contact/location');
    expect(form).toContain('value="Ada Example"');
    expect(form).toContain('A yard by the river');
    expect(html).not.toContain('role="alert"');
  });

  test.each([
    ['/contact', 'contact.thanks.heading', '/about#write'],
    ['/contact/location', 'proposal.thanks.heading', '/about?subject=place#write'],
  ] as const)('the thanks of %s are the one thing on the page', async (path, words, again) => {
    // The honeypot is answered as a stored post is, and needs no database.
    const token = /name="form_token" value="([^"]+)"/.exec(
      formTo((await ask('/about')).html, path),
    )?.[1];
    const { html, status } = await ask(path, {
      body: `form_token=${encodeURIComponent(token ?? '')}&website=x`,
    });
    expect(status).toBe(200);
    expect(heading(html)).toBe(translator('en')(words));
    expect(main(html)).not.toContain('<form');
    expect(main(html)).toContain(`href="${again}"`);
  });
});
