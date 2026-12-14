/**
 * The loader of the six content pages (docs/slices/P1-07.md, decisions 4 to 6 and 15; acceptance tests 1 to
 * 5): `loadContentPage` with readers the test gives, and the pure functions it is made of, `pageHeading`,
 * `pageDescription` and `previewImage`. No database: the readers are replaced, as "The pieces" allows.
 */
import { describe, expect, test, vi } from 'vitest';

import type { Block, PageKey } from '@platform/content/blocks';
import { siteDateLocale } from '@platform/content/dates';
import type { PublicImage, PublicVariant, PublishedPage } from '@platform/content/public';
import { resolvedText, type Values } from '@platform/content/values';
import { seasonValues } from '@platform/core/season/variables';
import { LOCALES, translate, type Locale, type MessageKey } from '@platform/i18n';
import { factsOf, type PublicSeason } from '@platform/season/public';

import { ContentReadError } from '../src/content.ts';
import {
  loadContentPage,
  pageDescription,
  pageHeading,
  previewImage,
} from '../src/content-page.ts';
import { SeasonReadError } from '../src/season.ts';

const ORIGIN = 'https://mission.example.org';
const ORGANISATION = 'Example Mission';
const ASSET = '0b7c2a4e-1f3d-4c5b-9a8e-6d2f1e0c3b4a';
const OTHER_ASSET = '5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716';
const NO_VALUES: Values = new Map();

function season(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'larkspur-summer-2027',
    name: {
      en: 'Larkspur Summer Season',
      ro: 'Sezonul de vară Larkspur',
      es: 'Temporada de verano Larkspur',
    },
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    registrationOpensOn: '2027-01-15',
    registrationClosesOn: '2027-05-31',
    trainingDay: '2027-06-20',
    startsOn: '2027-07-11',
    endsOn: '2027-07-25',
    evaluationDay: '2027-09-05',
    startHour: '10:00',
    startsAt: new Date('2027-07-11T07:00:00Z'),
    trainingVenue: 'Hall of the Example Church',
    trainingAddress: '12 Meadow Lane, Exampletown, example.org',
    trainingHour: '09:30',
    hero: null,
    words: null,
    costs: [
      {
        region: 'north',
        regionName: { en: 'North', ro: 'Nord', es: 'Norte' },
        amountMinor: 25000,
        currency: 'EUR',
        note: null,
      },
    ],
    ...overrides,
  };
}

function page(
  key: PageKey,
  blocks: Block[],
  images = new Map<string, PublicImage>(),
): PublishedPage {
  return { key, publishedAt: new Date('2026-11-30T10:00:00Z'), blocks, skipped: [], images };
}

function variant(format: 'avif' | 'webp', width: number): PublicVariant {
  return {
    format,
    width,
    height: Math.round((width * 2) / 3),
    name: `${ASSET}-${String(width)}.${format}`,
    bytes: width * 40,
  };
}

function image(variants: PublicVariant[], id = ASSET): PublicImage {
  return { id, width: 2400, height: 1600, variants };
}

const richText: Block = {
  key: 'brich000001',
  type: 'rich_text',
  body: { en: '## Who we are\n\nAn invented organisation that serves together.' },
};

const steps: Block = {
  key: 'bsteps00001',
  type: 'steps',
  items: [{ label: { en: 'Read' } }, { label: { en: 'Apply' } }, { label: { en: 'Prepare' } }],
};

function hero(fields: Partial<Omit<Extract<Block, { type: 'hero' }>, 'key' | 'type'>> = {}): Block {
  return {
    key: 'bhero000001',
    type: 'hero',
    headline: { en: 'Serving together', ro: 'Slujim împreună' },
    ...fields,
  };
}

/** Readers that answer with `content` for every key and `featured` for the featured season. */
function readers(content: PublishedPage | null, featured: PublicSeason | null) {
  return {
    pageContent: vi.fn<(key: PageKey) => Promise<PublishedPage | null>>(() =>
      Promise.resolve(content),
    ),
    featuredSeason: vi.fn<() => Promise<PublicSeason | null>>(() => Promise.resolve(featured)),
  };
}

function load(
  options: {
    key?: PageKey;
    name?: MessageKey;
    locale?: Locale;
    withSeason?: boolean;
  },
  given: ReturnType<typeof readers>,
) {
  return loadContentPage({
    key: options.key ?? 'about',
    name: options.name ?? 'nav.about',
    locale: options.locale ?? 'en',
    origin: ORIGIN,
    organisation: ORGANISATION,
    ...(options.withSeason === undefined ? {} : { withSeason: options.withSeason }),
    readers: given,
  });
}

function expectedValues(featured: PublicSeason, locale: Locale): [string, string][] {
  // The public site writes its days in its own date locale (English day-month, P-284).
  return [
    ...seasonValues(factsOf(featured), locale, { dateLocale: siteDateLocale(locale) }).entries(),
  ].sort(([a], [b]) => a.localeCompare(b));
}

function entriesOf(values: Values): [string, string][] {
  return [...values.entries()].sort(([a], [b]) => a.localeCompare(b));
}

describe('test 1: loadContentPage', () => {
  test('a published page gives `published` with its blocks, images and values', async () => {
    const images = new Map([[OTHER_ASSET, image([variant('webp', 640)], OTHER_ASSET)]]);
    const published = page('about', [richText, steps], images);
    const featured = season();
    const given = readers(published, featured);

    const result = await load({}, given);

    expect(result.state).toBe('published');
    if (result.state !== 'published') return;
    const { view } = result;
    expect(view.key).toBe('about');
    expect(view.blocks).toEqual([richText, steps]);
    expect([...view.images.entries()]).toEqual([...images.entries()]);
    expect(entriesOf(view.values)).toEqual(expectedValues(featured, 'en'));
    expect(view.season).toEqual(featured);
    // No hero first: the frame writes the page's name as the `h1` (decision 4).
    expect(view.heading).toBe('About');
    expect(view.title).toBe('About · Example Mission');
    expect(view.description).toBe(translate('en', 'pages.about.description'));
    expect(view.image).toBeUndefined();
  });

  test('reads the page by its key and the featured season once', async () => {
    const given = readers(page('rules', [richText]), season());
    await load({ key: 'rules', name: 'nav.rules' }, given);
    expect(given.pageContent).toHaveBeenCalledTimes(1);
    expect(given.pageContent).toHaveBeenCalledWith('rules');
    expect(given.featuredSeason).toHaveBeenCalledTimes(1);
  });

  test('a first-block hero carries the heading, the description and the preview image', async () => {
    const images = new Map([[ASSET, image([variant('webp', 640), variant('webp', 1290)])]]);
    const first = hero({
      sentence: { en: 'An invented sentence about the work.' },
      picture: { asset: ASSET, alt: { en: 'An invented scene' } },
    });
    const given = readers(page('about', [first, richText], images), season());

    const result = await load({}, given);

    expect(result.state).toBe('published');
    if (result.state !== 'published') return;
    expect(result.view.heading).toBeNull();
    expect(result.view.title).toBe('About · Example Mission');
    expect(result.view.description).toBe('An invented sentence about the work.');
    expect(result.view.image).toBe(`${ORIGIN}/files/${ASSET}-1290.webp`);
  });

  test('a published page in Romanian takes the Romanian name and description', async () => {
    const given = readers(page('get-involved', [steps]), null);
    const result = await load(
      { key: 'get-involved', name: 'nav.getInvolved', locale: 'ro' },
      given,
    );
    expect(result.state).toBe('published');
    if (result.state !== 'published') return;
    const name = translate('ro', 'nav.getInvolved');
    expect(name).not.toBe(translate('en', 'nav.getInvolved'));
    expect(result.view.heading).toBe(name);
    expect(result.view.title).toBe(`${name} · Example Mission`);
    expect(result.view.description).toBe(translate('ro', 'pages.getInvolved.description'));
    expect(result.view.season).toBeNull();
    expect(result.view.values.size).toBe(0);
  });

  test.each(LOCALES)(
    'each of the six pages without a hero first takes its own description in %s',
    async (locale) => {
      const PAGES: [PageKey, MessageKey, MessageKey][] = [
        ['about', 'nav.about', 'pages.about.description'],
        ['mission', 'nav.mission', 'pages.mission.description'],
        ['rules', 'nav.rules', 'pages.rules.description'],
        ['get-involved', 'nav.getInvolved', 'pages.getInvolved.description'],
        ['privacy', 'nav.privacy', 'pages.privacy.description'],
        ['terms', 'nav.terms', 'pages.terms.description'],
      ];
      const descriptions: string[] = [];
      for (const [key, name, described] of PAGES) {
        const result = await load({ key, name, locale }, readers(page(key, [richText]), null));
        expect(result.state, key).toBe('published');
        if (result.state !== 'published') return;
        expect(result.view.description, key).toBe(translate(locale, described));
        descriptions.push(result.view.description);
      }
      // Six sentences, no two alike: no page takes another's.
      expect(new Set(descriptions).size).toBe(PAGES.length);
    },
  );

  test('no revision gives `empty` with the page name', async () => {
    const given = readers(null, season());
    const result = await load({}, given);
    expect(result).toEqual({
      state: 'empty',
      title: 'About · Example Mission',
      heading: 'About',
    });
  });

  test('no revision gives `empty` with the page name in the locale', async () => {
    const given = readers(null, null);
    const result = await load({ key: 'privacy', name: 'nav.privacy', locale: 'es' }, given);
    const name = translate('es', 'nav.privacy');
    expect(result).toEqual({ state: 'empty', title: `${name} · Example Mission`, heading: name });
  });

  test('mission with withSeason: a featured season and no revision gives `published` with no blocks', async () => {
    const featured = season();
    const given = readers(null, featured);
    const result = await load({ key: 'mission', name: 'nav.mission', withSeason: true }, given);

    expect(result.state).toBe('published');
    if (result.state !== 'published') return;
    expect(result.view.key).toBe('mission');
    expect(result.view.blocks).toEqual([]);
    expect(result.view.images.size).toBe(0);
    expect(result.view.season).toEqual(featured);
    expect(entriesOf(result.view.values)).toEqual(expectedValues(featured, 'en'));
    // The title follows the page's name, never the season's (decision 15).
    expect(result.view.title).toBe('Mission · Example Mission');
    expect(result.view.description).toBe(translate('en', 'pages.mission.description'));
  });

  test('mission with withSeason: neither a revision nor a featured season gives `empty`', async () => {
    const given = readers(null, null);
    const result = await load({ key: 'mission', name: 'nav.mission', withSeason: true }, given);
    expect(result).toEqual({
      state: 'empty',
      title: 'Mission · Example Mission',
      heading: 'Mission',
    });
  });

  test('without withSeason a featured season does not count as content', async () => {
    const given = readers(null, season());
    const result = await load({ key: 'mission', name: 'nav.mission' }, given);
    expect(result.state).toBe('empty');
  });

  test('a page reader that throws ContentReadError gives `failed`', async () => {
    const given = readers(null, season());
    given.pageContent.mockImplementation(() =>
      Promise.reject(new ContentReadError('about', 'ECONNREFUSED')),
    );
    await expect(load({}, given)).resolves.toEqual({ state: 'failed' });
  });

  test('a season reader that throws SeasonReadError gives `failed`', async () => {
    const given = readers(page('about', [richText]), null);
    given.featuredSeason.mockImplementation(() =>
      Promise.reject(new SeasonReadError('featured_season', '57P01')),
    );
    await expect(load({}, given)).resolves.toEqual({ state: 'failed' });
  });

  test('a season reader that throws gives `failed` for mission with withSeason too', async () => {
    const given = readers(null, null);
    given.featuredSeason.mockImplementation(() =>
      Promise.reject(new SeasonReadError('featured_season', null)),
    );
    await expect(
      load({ key: 'mission', name: 'nav.mission', withSeason: true }, given),
    ).resolves.toEqual({ state: 'failed' });
  });
});

describe('test 2: pageHeading', () => {
  const values = seasonValues(factsOf(season()), 'en');

  test('gives null for a first-block hero whose headline resolves', () => {
    expect(pageHeading([hero(), richText], 'en', NO_VALUES, 'About')).toBeNull();
    // A Spanish page whose hero has no Spanish headline resolves it in English.
    expect(pageHeading([hero()], 'es', NO_VALUES, 'Acerca de')).toBeNull();
    expect(
      pageHeading([hero({ headline: { en: '{season.name}' } })], 'en', values, 'Mission'),
    ).toBeNull();
  });

  test('gives the name for a hero whose headline holds a variable without a value', () => {
    expect(
      pageHeading([hero({ headline: { en: '{season.name}' } })], 'en', NO_VALUES, 'Mission'),
    ).toBe('Mission');
    expect(
      pageHeading([hero({ headline: { en: 'Join us {cost}' } })], 'en', values, 'Mission'),
    ).toBe('Mission');
  });

  test('gives the name for a hero not first', () => {
    expect(pageHeading([richText, hero()], 'en', NO_VALUES, 'About')).toBe('About');
  });

  test('gives the name for a page without a hero', () => {
    expect(pageHeading([richText, steps], 'en', NO_VALUES, 'About')).toBe('About');
    expect(pageHeading([], 'ro', NO_VALUES, 'Despre')).toBe('Despre');
  });
});

describe('test 3: pageDescription', () => {
  const sentence = { en: 'An invented sentence.', ro: 'O propoziție inventată.' };

  test("gives the hero's sentence in the locale", () => {
    const blocks = [hero({ sentence }), richText];
    expect(pageDescription(blocks, 'ro', NO_VALUES, 'fallback')).toBe('O propoziție inventată.');
    expect(pageDescription(blocks, 'en', NO_VALUES, 'fallback')).toBe('An invented sentence.');
  });

  test('gives the English sentence where the locale lacks one', () => {
    expect(pageDescription([hero({ sentence })], 'es', NO_VALUES, 'fallback')).toBe(
      'An invented sentence.',
    );
  });

  test("gives the sentence with the season's variables resolved", () => {
    const values = seasonValues(factsOf(season()), 'en');
    const start = values.get('season.start');
    expect(start).toBeDefined();
    const blocks = [hero({ sentence: { en: 'We leave on {season.start}.' } })];
    expect(pageDescription(blocks, 'en', values, 'fallback')).toBe(`We leave on ${start ?? ''}.`);
  });

  test('gives the fallback for a sentence that does not resolve', () => {
    const blocks = [hero({ sentence: { en: 'We leave on {season.start}.' } })];
    expect(pageDescription(blocks, 'en', NO_VALUES, 'fallback')).toBe('fallback');
  });

  test('gives the fallback for a hero without a sentence', () => {
    expect(pageDescription([hero()], 'en', NO_VALUES, 'fallback')).toBe('fallback');
  });

  test('gives the fallback for a page without a hero first', () => {
    expect(pageDescription([richText, steps], 'en', NO_VALUES, 'fallback')).toBe('fallback');
    expect(pageDescription([richText, hero({ sentence })], 'en', NO_VALUES, 'fallback')).toBe(
      'fallback',
    );
    expect(pageDescription([], 'en', NO_VALUES, 'fallback')).toBe('fallback');
  });
});

describe('test 4: previewImage', () => {
  const pictured = hero({ picture: { asset: ASSET, alt: { en: 'An invented scene' } } });
  const imagesOf = (variants: PublicVariant[]) => new Map([[ASSET, image(variants)]]);

  test('gives the WebP variant of 1290 as an absolute address on the origin', () => {
    const images = imagesOf([
      variant('webp', 1920),
      variant('avif', 1290),
      variant('webp', 640),
      variant('webp', 1290),
      variant('avif', 640),
    ]);
    expect(previewImage([pictured, richText], images, ORIGIN)).toBe(
      `${ORIGIN}/files/${ASSET}-1290.webp`,
    );
  });

  test('gives the widest WebP variant below 1290 when none is 1290 wide', () => {
    const images = imagesOf([
      variant('webp', 1600),
      variant('webp', 640),
      variant('avif', 1200),
      variant('webp', 1024),
      variant('webp', 320),
    ]);
    expect(previewImage([pictured], images, ORIGIN)).toBe(`${ORIGIN}/files/${ASSET}-1024.webp`);
  });

  test('gives the smallest WebP variant when every one is wider than 1290', () => {
    const images = imagesOf([
      variant('webp', 2400),
      variant('avif', 640),
      variant('webp', 1600),
      variant('webp', 1920),
    ]);
    expect(previewImage([pictured], images, ORIGIN)).toBe(`${ORIGIN}/files/${ASSET}-1600.webp`);
  });

  test('gives undefined for a hero without a published picture', () => {
    expect(previewImage([pictured], new Map(), ORIGIN)).toBeUndefined();
    const other = new Map([[OTHER_ASSET, image([variant('webp', 1290)], OTHER_ASSET)]]);
    expect(previewImage([pictured], other, ORIGIN)).toBeUndefined();
    expect(previewImage([hero()], imagesOf([variant('webp', 1290)]), ORIGIN)).toBeUndefined();
  });

  test('gives undefined for a page whose first block is not a hero', () => {
    const images = imagesOf([variant('webp', 1290)]);
    expect(previewImage([richText, pictured], images, ORIGIN)).toBeUndefined();
    expect(previewImage([], images, ORIGIN)).toBeUndefined();
  });
});

describe('test 5: the values of a page', () => {
  const regional = season({
    costs: [
      {
        region: 'north',
        regionName: { en: 'North' },
        amountMinor: 25000,
        currency: 'EUR',
        note: null,
      },
      {
        region: 'south',
        regionName: { en: 'South' },
        amountMinor: 18000,
        currency: 'EUR',
        note: null,
      },
    ],
  });

  async function valuesOf(featured: PublicSeason | null, locale: Locale): Promise<Values> {
    const result = await load({ locale }, readers(page('about', [richText]), featured));
    expect(result.state).toBe('published');
    if (result.state !== 'published') throw new Error('the page is not published');
    return result.view.values;
  }

  test.each(LOCALES)('with a featured season, {season.start} resolves in %s', async (locale) => {
    const values = await valuesOf(regional, locale);
    const start = new Intl.DateTimeFormat(siteDateLocale(locale), {
      dateStyle: 'long',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2027, 6, 11)));
    // A text worded in every language, so each page draws its own words with its own values.
    const text = {
      en: 'From {season.start}',
      ro: 'From {season.start}',
      es: 'From {season.start}',
    };
    expect(resolvedText(text, locale, values)).toBe(`From ${start}`);
  });

  test('the dates differ between the locales', async () => {
    const text = { en: '{season.start}', ro: '{season.start}', es: '{season.start}' };
    const english = resolvedText(text, 'en', await valuesOf(regional, 'en'));
    const romanian = resolvedText(text, 'ro', await valuesOf(regional, 'ro'));
    expect(english).not.toBeNull();
    expect(romanian).not.toBeNull();
    expect(english).not.toBe(romanian);
  });

  test.each(['ro', 'es'] as const)(
    'a text in English only takes the English values on a page in %s',
    async (locale) => {
      const values = await valuesOf(regional, locale);
      const start = new Intl.DateTimeFormat(siteDateLocale('en'), {
        dateStyle: 'long',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(2027, 6, 11)));
      expect(resolvedText({ en: 'From {season.start}' }, locale, values)).toBe(`From ${start}`);
    },
  );

  test('{cost.<region>} resolves and {cost} does not', async () => {
    const values = await valuesOf(regional, 'en');
    const north = seasonValues(factsOf(regional), 'en').get('cost.north');
    expect(north).toBeDefined();
    expect(resolvedText({ en: 'North: {cost.north}' }, 'en', values)).toBe(`North: ${north ?? ''}`);
    expect(resolvedText({ en: '{cost.south}' }, 'en', values)).not.toBeNull();
    expect(resolvedText({ en: 'You pay {cost}' }, 'en', values)).toBeNull();
    expect(resolvedText({ en: '{cost.note}' }, 'en', values)).toBeNull();
    expect(values.has('cost')).toBe(false);
  });

  test('{contact.<region>} does not resolve', async () => {
    const values = await valuesOf(regional, 'en');
    expect(resolvedText({ en: 'Ask {contact.north}' }, 'en', values)).toBeNull();
    expect(resolvedText({ en: 'Ask {contact}' }, 'en', values)).toBeNull();
    expect([...values.keys()].some((name) => name.startsWith('contact'))).toBe(false);
  });

  test('without a featured season no variable resolves', async () => {
    const values = await valuesOf(null, 'en');
    expect(values.size).toBe(0);
    for (const text of ['{season.start}', '{season.name}', '{cost.north}', '{season.year}']) {
      expect(resolvedText({ en: text }, 'en', values), text).toBeNull();
    }
    // A text without a variable is drawn as written.
    expect(resolvedText({ en: 'Plain words' }, 'en', values)).toBe('Plain words');
  });
});
