// The Share popup's panel, the page `/share` and the head of every page (docs/slices/P1-21.md), drawn with the
// container API from invented pictures: what is offered while some pictures are missing, that nothing of the popup
// comes with the page around it, and what the head says with a season, without one and without a picture.
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { LOCALES, type Locale, translator } from '@platform/i18n';
import type { PublicPicture } from '@platform/season/pictures/public';
import type { PublicSeason } from '@platform/season/public';

import Head from '../src/components/Head.astro';
import ShareButton from '../src/components/ShareButton.astro';
import Site from '../src/layouts/Site.astro';
import { previewPicture } from '../src/link-preview.ts';
import SharePage from '../src/pages/share.astro';
import SharePanelPage from '../src/pages/share/panel.astro';
import { testLocals, testSettings } from './support/locals.ts';
import { CARD, drawnSet, pictured } from './support/pictures.ts';

const ORIGIN = 'https://www.example.org';
const ORGANISATION = 'Lantern Hollow Fellowship';
const SEASON = pictured();
const ALL = [...drawnSet(SEASON.id), CARD];

// What is read outside the request's own promises asks the settings of the process, which name no database here.
beforeAll(() => {
  const settings = {
    WEB_ORIGIN: ORIGIN,
    APP_ORIGIN: 'https://app.example.org',
    ORG_NAME: ORGANISATION,
  };
  for (const [name, value] of Object.entries({ ...settings, DATABASE_WEB_URL: '' })) {
    vi.stubEnv(name, value);
  }
});
afterAll(() => {
  vi.unstubAllEnvs();
});

interface Given {
  season?: PublicSeason | null;
  pictures?: readonly PublicPicture[];
  locale?: Locale;
}

/** The locals of a request to a deployment that may be indexed, so that a `noindex` is the page's own. */
function locals({ season = SEASON, pictures = ALL, locale = 'en' }: Given): App.Locals {
  return {
    ...testLocals(locale, { path: '/share', settings: testSettings({ WEB_ROBOTS: 'index' }) }),
    featured: Promise.resolve(season),
    pictures: Promise.resolve([...pictures]),
  };
}

const decoded = (text: string): string =>
  text
    .replaceAll('&quot;', '"')
    .replaceAll('&#34;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&#38;', '&')
    .replaceAll('&amp;', '&');

/** The button with its empty sheet, as a page draws it. */
async function button(given: Given = {}): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ShareButton, {
    props: { season: given.season ?? SEASON },
    locals: locals(given),
    partial: true,
  });
}

/** What `/share/panel` answers to a page in the language of `given`, which may not be the visitor's own. */
async function panel(given: Given = {}, query?: string): Promise<Response> {
  const container = await AstroContainer.create();
  return container.renderToResponse(SharePanelPage, {
    request: new Request(`${ORIGIN}/share/panel${query ?? `?in=${given.locale ?? 'en'}`}`),
    locals: locals({ ...given, locale: 'en' }),
  });
}
const popup = async (given: Given = {}): Promise<string> => (await panel(given)).text();

async function page(query = '', given: Given = {}): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(SharePage, {
    request: new Request(`${ORIGIN}/share${query}`),
    locals: locals(given),
  });
}

/** The start tags named `name` in `markup`, as text. */
const tags = (markup: string, name: string): string[] =>
  markup.match(new RegExp(`<${name}(?=[\\s>])[^>]*>`, 'g')) ?? [];
const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return found === undefined ? undefined : decoded(found);
};
/** The values of the radio buttons named `share-<name>`, the chosen one marked. */
const radios = (markup: string, name: string): string[] =>
  tags(markup, 'input')
    .filter((tag) => attribute(tag, 'name') === `share-${name}`)
    .map((tag) => `${attribute(tag, 'value') ?? ''}${/\schecked/.test(tag) ? '*' : ''}`);
/** The part of the page inside its main region. */
const main = (markup: string): string => /<main\b[\s\S]*<\/main>/.exec(markup)?.[0] ?? '';
/** The addresses a list of choices leads to, by the choice it names. */
const choices = (markup: string, parameter: string): string[] =>
  tags(main(markup), 'a')
    .map((tag) => attribute(tag, 'href') ?? '')
    .filter((href) => href.startsWith('/share?'))
    .map((href) => new URLSearchParams(href.slice(7)).get(parameter) ?? '');

describe('the popup', () => {
  test('is opened by a link to the page with the language of the page around it', async () => {
    const markup = await button({ locale: 'ro' });
    const opener = tags(markup, 'a').find((tag) => tag.includes('data-share-open')) ?? '';
    expect(attribute(opener, 'href')).toBe('/share?in=ro');
    expect(attribute(opener, 'data-share-open')).toBe('/share/panel?in=ro');
    expect(attribute(opener, 'aria-haspopup')).toBe('dialog');
  });

  test('adds a link and an empty sheet to its page, and nothing of the panel', async () => {
    const markup = await button();
    expect(tags(markup, 'dialog')).toHaveLength(1);
    for (const name of ['input', 'img', 'link', 'nav', 'fieldset']) {
      expect(tags(markup, name), name).toEqual([]);
    }
    // The whole panel was 24 KB, and stood in front of the home page's first picture.
    expect(markup.length).toBeLessThan(2_000);
  });

  test('has its words in the language of the page that asks, else in the visitor’s', async () => {
    const words = (locale: Locale): string => `${translator(locale)('share.fits.story')}</p>`;
    expect(await popup({ locale: 'ro' })).toContain(words('ro'));
    for (const query of ['', '?in=xx', '?in=ro&in=es']) {
      expect(await (await panel({}, query)).text(), query).toContain(words('en'));
    }
  });

  test('is one panel with its style sheet inside it, and is not to be indexed', async () => {
    const answer = await panel();
    expect(answer.status).toBe(200);
    expect(answer.headers.get('X-Robots-Tag')).toBe('noindex');
    const markup = (await answer.text()).trim();
    expect(markup).toMatch(
      /^<div class="share share--popup"[^>]*>\s*<link rel="stylesheet" href="[^"]*\/share\.css[^"]*"/,
    );
    expect(markup).not.toMatch(/<(?:html|head|body|title)\b/);
  });

  test('is not there without a season', async () => {
    const answer = await panel({ season: null });
    expect(answer.status).toBe(404);
    expect(await answer.text()).toBe('');
  });

  test('offers every choice, the link, the photograph and the language of the page first', async () => {
    const markup = await popup({ locale: 'es' });
    expect(radios(markup, 'format')).toEqual(['link*', 'story', 'post', 'square']);
    expect(radios(markup, 'style')).toEqual(['photo-1*', 'waves', 'plain', 'night']);
    expect(radios(markup, 'language')).toEqual(['en', 'ro', 'es*']);
  });

  test('loads no picture with the page: every one that has an address keeps it aside', async () => {
    const images = tags(await popup(), 'img');
    expect(images.length).toBeGreaterThanOrEqual(3);
    for (const image of images) expect(attribute(image, 'src')).toBeUndefined();
    expect(images.filter((image) => attribute(image, 'data-src') !== undefined)).toHaveLength(3);
  });

  test('offers the link alone before the first picture, with no row for a format or a style', async () => {
    const markup = await popup({ pictures: [CARD] });
    expect(radios(markup, 'format')).toEqual([]);
    expect(radios(markup, 'style')).toEqual([]);
    expect(radios(markup, 'language')).toEqual(['en*', 'ro', 'es']);
    expect(markup).not.toContain('data-share-file');
    expect(markup).not.toContain('data-share-main="download"');
  });

  test('leaves out what is not drawn yet', async () => {
    const some = ALL.filter(
      ({ format, style }) => format === 'link' || (format === 'story' && style !== 'night'),
    );
    const markup = await popup({ pictures: some });
    expect(radios(markup, 'format')).toEqual(['link*', 'story']);
    expect(radios(markup, 'style')).toEqual(['photo-1*', 'waves', 'plain']);
  });

  test('gives the script no name that is not of a drawn file', async () => {
    const written = /data-share="([^"]*)"/.exec(await popup())?.[1] ?? '';
    const data = JSON.parse(decoded(written)) as { files: Record<string, string> };
    const names = new Set(ALL.map(({ name }) => name));
    expect(Object.values(data.files)).toHaveLength(36);
    for (const name of Object.values(data.files)) expect(names).toContain(name);
  });

  test('names each photograph by its number when there are several, and the one alone “Photo”', async () => {
    const t = translator('en');
    const one = await popup();
    expect(one).toContain(`${t('share.style.photo')}</span>`);
    const two = await popup({
      pictures: [...drawnSet(SEASON.id, ['photo-1', 'photo-2', 'waves']), CARD],
    });
    for (const number of ['1', '2']) {
      expect(two).toContain(`${t('share.style.photoNumber', { number })}</span>`);
    }
  });

  test('writes no style into an attribute, which the policy of the pages refuses', async () => {
    expect(await popup()).not.toMatch(/\sstyle="/);
    expect(main(await page('?format=story'))).not.toMatch(/\sstyle="/);
  });
});

describe('/share', () => {
  test('is the link in the page’s language, with its address, its card and the networks', async () => {
    const markup = await page('', { locale: 'ro' });
    const body = main(markup);
    expect(tags(body, 'input').map((tag) => attribute(tag, 'value'))).toEqual([
      `${ORIGIN}/?lang=ro`,
    ]);
    const [card] = tags(body, 'img');
    const own = ALL.find(({ format, language }) => format === 'link' && language === 'ro');
    expect(attribute(card ?? '', 'src')).toBe(`/files/${own?.name ?? ''}`);
    expect(
      tags(body, 'a').filter((tag) => attribute(tag, 'rel') === 'noopener noreferrer'),
    ).toHaveLength(5);
    expect(choices(markup, 'format')).toEqual(
      expect.arrayContaining(['link', 'story', 'post', 'square']),
    );
  });

  test('shows the picture asked for inside a link to its file, and its download', async () => {
    const body = main(await page('?format=story&style=night&in=es'));
    const wanted = ALL.find(
      (one) => one.format === 'story' && one.style === 'night' && one.language === 'es',
    );
    const file = `/files/${wanted?.name ?? ''}`;
    const links = tags(body, 'a').filter((tag) => attribute(tag, 'href') === file);
    expect(links.some((tag) => tag.includes('data-share-file'))).toBe(true);
    expect(links.map((tag) => attribute(tag, 'download'))).toContain(
      'larkspur-summer-2031-story-es.jpg',
    );
    const image = tags(body, 'img').find((tag) => attribute(tag, 'src') === file) ?? '';
    expect(attribute(image, 'width')).toBe('1080');
    expect(attribute(image, 'height')).toBe('1920');
    expect(attribute(image, 'alt')).toContain('Verano Larkspur');
  });

  test.each(['?format=poster&style=gold&in=xx', '?format=story&format=post', '?in=ro&in=es'])(
    'is the default for %s',
    async (query) => {
      expect(main(await page(query))).toBe(main(await page()));
    },
  );

  test('writes nothing of its address into the page', async () => {
    const markup = await page('?format=%22%3E%3Cscript%3Ezz&style=zz-top&in=zz-top');
    expect(markup).not.toContain('zz');
  });

  test('keeps the other choices in each choice it leads to', async () => {
    const markup = await page('?format=post&style=plain&in=es');
    const hrefs = tags(main(markup), 'a').map((tag) => attribute(tag, 'href') ?? '');
    for (const href of [
      '/share?format=link&in=es',
      '/share?format=story&style=plain&in=es',
      '/share?format=post&style=plain&in=ro',
      '/share?format=post&style=night&in=es',
    ]) {
      expect(hrefs).toContain(href);
    }
  });

  test('is the organisation’s link without a season, and asks not to be indexed', async () => {
    const markup = await page('?format=story', { season: null });
    const body = main(markup);
    expect(body).toContain(`/files/${CARD.name}`);
    expect(body).toContain(ORGANISATION);
    expect(body).not.toContain('Larkspur');
    expect(choices(markup, 'format').every((format) => format === 'link')).toBe(true);
    expect(markup).toContain('<meta name="robots" content="noindex, nofollow"');
  });
});

describe('the head', () => {
  const meta = (markup: string, name: string): string[] =>
    tags(markup, 'meta')
      .filter((tag) => attribute(tag, 'property') === name || attribute(tag, 'name') === name)
      .map((tag) => attribute(tag, 'content') ?? '');

  async function site(
    props: Record<string, unknown>,
    given: Given = {},
    request: App.Locals = locals(given),
  ): Promise<string> {
    const container = await AstroContainer.create();
    return container.renderToString(Site, {
      props: { title: 'About', description: 'A sentence.', ...props },
      locals: request,
      slots: { default: '<p>The page.</p>' },
    });
  }

  test.each(LOCALES)(
    'has the season’s picture in %s, with its size and its words',
    async (locale) => {
      const markup = await site({}, { locale });
      const own = ALL.find(({ format, language }) => format === 'link' && language === locale);
      expect(meta(markup, 'og:image')).toEqual([`${ORIGIN}/files/${own?.name ?? ''}`]);
      expect(meta(markup, 'og:image:width')).toEqual(['1200']);
      expect(meta(markup, 'og:image:height')).toEqual(['630']);
      expect(meta(markup, 'og:image:type')).toEqual(['image/jpeg']);
      const alt = `${ORGANISATION}, ${SEASON.name[locale] ?? ''}`;
      expect(meta(markup, 'og:image:alt')).toEqual([alt]);
      expect(meta(markup, 'twitter:image:alt')).toEqual([alt]);
      expect(meta(markup, 'twitter:card')).toEqual(['summary_large_image']);
      expect(meta(markup, 'og:locale:alternate')).toHaveLength(2);
      expect(meta(markup, 'og:locale:alternate')).not.toContain(meta(markup, 'og:locale')[0]);
    },
  );

  test('has the organisation’s card without a season, and none before it is drawn', async () => {
    const card = await site({}, { season: null });
    expect(meta(card, 'og:image')).toEqual([`${ORIGIN}/files/${CARD.name}`]);
    expect(meta(card, 'og:image:alt')).toEqual([ORGANISATION]);

    const none = await site({}, { pictures: [] });
    expect(none).not.toContain('og:image');
    expect(meta(none, 'twitter:card')).toEqual(['summary']);
    expect(meta(none, 'og:description')).toEqual(['A sentence.']);
  });

  test('has the icons and the colour of the ground in light and in dark, on an error page too', async () => {
    for (const markup of [await site({}), await site({ error: true })]) {
      const links = tags(markup, 'link').map((tag) => attribute(tag, 'href'));
      expect(links).toContain('/icons/icon-192.png');
      expect(links).toContain('/icons/apple-touch-icon.png');
      expect(meta(markup, 'theme-color')).toEqual(['#fbf8f3', '#1e1b18']);
    }
  });

  test('carries the choice of light or dark on the root element, with the one colour that goes with it', async () => {
    const root = (markup: string): string => tags(markup, 'html')[0] ?? '';
    expect(attribute(root(await site({})), 'data-theme')).toBeUndefined();
    for (const [appearance, ground] of [
      ['light', '#fbf8f3'],
      ['dark', '#1e1b18'],
    ] as const) {
      const markup = await site({}, {}, { ...locals({}), appearance });
      expect(attribute(root(markup), 'data-theme')).toBe(appearance);
      expect(meta(markup, 'theme-color')).toEqual([ground]);
    }
  });

  test('of an error page has no picture and no address', async () => {
    const markup = await site({ error: true, description: undefined });
    for (const name of ['og:image', 'og:url', 'og:description', 'og:locale:alternate']) {
      expect(meta(markup, name), name).toEqual([]);
    }
  });

  test('of an error page asks for no picture, so that a failed reading is not repeated', async () => {
    const asked = vi.fn(() => Promise.resolve([...ALL]));
    const request = (): App.Locals =>
      Object.defineProperty(locals({}), 'pictures', { get: asked, enumerable: false });
    await site({ error: true }, {}, request());
    expect(asked).not.toHaveBeenCalled();
    await site({}, {}, request());
    expect(asked).toHaveBeenCalled();
  });

  test('keeps the title and gives the preview its own when the page has one', async () => {
    const markup = await site({ title: undefined, previewTitle: 'Larkspur Summer' });
    expect(markup).toContain(`<title>${ORGANISATION}</title>`);
    expect(meta(markup, 'og:title')).toEqual([`Larkspur Summer · ${ORGANISATION}`]);
  });

  test('writes the preview before the structured data', async () => {
    const container = await AstroContainer.create();
    const markup = await container.renderToString(Head, {
      props: {
        title: 'About',
        picture: previewPicture(SEASON, ALL, {
          locale: 'en',
          organisation: ORGANISATION,
          origin: ORIGIN,
        }),
        event: { '@context': 'https://schema.org', '@type': 'Event', name: 'x' },
      },
      locals: locals({}),
      partial: true,
    });
    expect(markup.lastIndexOf('og:')).toBeLessThan(markup.indexOf('application/ld+json'));
  });
});
