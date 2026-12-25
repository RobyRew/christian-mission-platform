/**
 * What Share offers and what a link preview says (docs/slices/P1-21.md, "The popup", "Without a script" and "Link
 * previews"): the pure parts, `src/share.ts`, `src/share-networks.ts` and `src/link-preview.ts`.
 */
import { LOCALES, translate } from '@platform/i18n';
import type { HeroBlock } from '@platform/content/blocks';
import { describe, expect, test } from 'vitest';

import {
  homeDescription,
  homeSentence,
  previewPicture,
  withSeasonLine,
} from '../src/link-preview.ts';
import {
  altOf,
  choiceHref,
  choiceOf,
  fileNameOf,
  offerOf,
  pictureKey,
  shareData,
  shareOf,
  swatchOf,
} from '../src/share.ts';
import { networkAddress, NETWORKS } from '../src/share-networks.ts';
import { CARD, drawnSet, PHOTOS, pictured } from './support/pictures.ts';

const SEASON = pictured();
const ALL = [...drawnSet(SEASON.id), CARD];
const ORIGIN = 'https://www.example.org';
const ORGANISATION = 'Example Mission';
const OF = { organisation: ORGANISATION, origin: ORIGIN };

describe('offerOf', () => {
  test('offers every format, language and style of a finished round, the photograph first', () => {
    const offer = offerOf(ALL, SEASON.id);
    expect(offer.formats).toEqual(['link', 'story', 'post', 'square']);
    expect(offer.languages).toEqual(['en', 'ro', 'es']);
    for (const format of ['story', 'post', 'square'] as const) {
      expect(offer.styles[format]).toEqual(['photo-1', 'waves', 'plain', 'night']);
    }
    expect(offer.photos).toEqual({ 'photo-1': PHOTOS['photo-1'] });
    expect(Object.keys(offer.files)).toHaveLength(36);
  });

  test('offers the link alone in every language before the first picture, and without a season', () => {
    for (const offer of [offerOf([CARD], SEASON.id), offerOf(ALL, null)]) {
      expect(offer).toMatchObject({ formats: ['link'], languages: ['en', 'ro', 'es'], styles: {} });
    }
  });

  test('offers nothing of the pictures of another season', () => {
    expect(offerOf(ALL, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc').formats).toEqual(['link']);
  });

  test('leaves out a style that one language lacks, and a format that has none left', () => {
    const missing = ALL.filter(
      ({ format, style, language }) =>
        !(format === 'story' && style === 'night' && language === 'ro') && format !== 'square',
    );
    const offer = offerOf(missing, SEASON.id);
    expect(offer.formats).toEqual(['link', 'story', 'post']);
    expect(offer.styles.story).toEqual(['photo-1', 'waves', 'plain']);
    expect(offer.styles.post).toEqual(['photo-1', 'waves', 'plain', 'night']);
  });

  test('leaves out a language whose link is not drawn, and gives every choice left its file', () => {
    const missing = ALL.filter(({ language }) => language !== 'es');
    const offer = offerOf(missing, SEASON.id);
    expect(offer.languages).toEqual(['en', 'ro']);
    for (const format of offer.formats) {
      for (const style of offer.styles[format] ?? []) {
        for (const language of offer.languages) {
          expect(offer.files[pictureKey(format, style, language)]).toMatch(/^[0-9a-f]{32}\.jpg$/);
        }
      }
    }
  });
});

describe('choiceOf', () => {
  const offer = offerOf(ALL, SEASON.id);
  const choice = (query: string) => choiceOf(new URLSearchParams(query), offer, 'ro');

  test('is the link in the language of the page without parameters', () => {
    expect(choice('')).toEqual({ format: 'link', style: null, language: 'ro' });
  });

  test('takes each parameter', () => {
    expect(choice('format=story&style=night&in=es')).toEqual({
      format: 'story',
      style: 'night',
      language: 'es',
    });
  });

  test('takes the first style of a format when none is named', () => {
    expect(choice('format=post')).toEqual({ format: 'post', style: 'photo-1', language: 'ro' });
  });

  test.each([
    ['an unknown value', 'format=poster&style=gold&in=de'],
    ['a value given twice', 'format=story&format=story&in=es&in=es'],
    ['another case', 'format=STORY&in=EN'],
    ['a name every object has', 'format=constructor&style=__proto__&in=toString'],
    ['a style without a picture', 'style=night'],
  ])('is the default for %s', (_what, query) => {
    expect(choice(query)).toEqual({ format: 'link', style: null, language: 'ro' });
  });

  test('is the default style for one the season has not', () => {
    expect(choice('format=story&style=photo-3').style).toBe('photo-1');
    expect(choice('format=story&style=waves&style=night').style).toBe('photo-1');
  });

  test('is a language that is offered when the page’s is not', () => {
    const few = offerOf(
      ALL.filter(({ language }) => language === 'en'),
      SEASON.id,
    );
    expect(choiceOf(new URLSearchParams('in=ro'), few, 'ro').language).toBe('en');
  });

  test('is read back from the address it writes', () => {
    for (const query of ['format=square&style=plain&in=en', 'format=link&in=es']) {
      const made = choice(query);
      expect(choiceHref(made)).toBe(`/share?${query}`);
      expect(choice(choiceHref(made).split('?')[1] ?? '')).toEqual(made);
    }
  });
});

describe('shareOf', () => {
  test('gives a card for each language: names, line, address and picture', () => {
    const { cards, slug } = shareOf(SEASON, ALL, OF);
    expect(slug).toBe('larkspur-summer-2031');
    expect(
      cards.map(({ language, name, title, address }) => [language, name, title, address]),
    ).toEqual([
      ['en', 'Larkspur Summer', 'Larkspur Summer · Example Mission', `${ORIGIN}/?lang=en`],
      [
        'ro',
        'Vara Larkspur și prietenii',
        'Vara Larkspur și prietenii · Example Mission',
        `${ORIGIN}/?lang=ro`,
      ],
      ['es', 'Verano Larkspur', 'Verano Larkspur · Example Mission', `${ORIGIN}/?lang=es`],
    ]);
    const pictures = new Set(cards.map(({ picture }) => picture?.address));
    expect(pictures.size).toBe(3);
    expect(pictures).not.toContain(`${ORIGIN}/files/${CARD.name}`);
  });

  test('is the organisation’s link with its card without a season', () => {
    const { cards, offer } = shareOf(null, ALL, OF);
    expect(offer.formats).toEqual(['link']);
    expect(cards).toHaveLength(LOCALES.length);
    for (const card of cards) {
      expect(card.title).toBe(ORGANISATION);
      expect(card.picture?.address).toBe(`${ORIGIN}/files/${CARD.name}`);
      expect(card.line).toBe(translate(card.language, 'preview.home'));
    }
  });

  test('gives the script the files, the words of each picture and the links, and no address of a store', () => {
    const data = shareData(shareOf(SEASON, ALL, OF), OF);
    expect(Object.keys(data.files)).toHaveLength(36);
    expect(Object.keys(data.alts)).toHaveLength(9);
    expect(data.alts['story/en']).toBe(altOf(SEASON, { format: 'story', language: 'en', ...OF }));
    expect(data.links.ro).toEqual({
      name: 'Vara Larkspur și prietenii',
      address: `${ORIGIN}/?lang=ro`,
    });
  });

  test('names a file by the season, the format and the language', () => {
    expect(fileNameOf('larkspur-summer-2031', 'story', 'ro')).toBe(
      'larkspur-summer-2031-story-ro.jpg',
    );
  });
});

describe('swatchOf', () => {
  const variant = (format: 'avif' | 'webp', width: number) => ({
    format,
    width,
    height: width,
    name: `${String(width)}.${format}`,
  });
  const image = (variants: ReturnType<typeof variant>[]) =>
    ({ variants }) as unknown as Parameters<typeof swatchOf>[0];

  test('takes the WebP copy of 320, else the narrowest WebP, else none', () => {
    expect(
      swatchOf(image([variant('avif', 320), variant('webp', 640), variant('webp', 320)])),
    ).toBe('320.webp');
    expect(swatchOf(image([variant('webp', 1290), variant('webp', 640)]))).toBe('640.webp');
    expect(swatchOf(image([variant('avif', 320)]))).toBeUndefined();
    expect(swatchOf(undefined)).toBeUndefined();
  });
});

describe('networkAddress', () => {
  const NAME = `Fun & games #1 "tabără" și 'noi'`;
  const ADDRESS = `${ORIGIN}/?lang=ro`;

  test('writes the five addresses, each value whole after decoding', () => {
    const read = (network: (typeof NETWORKS)[number]) =>
      new URL(networkAddress(network, NAME, ADDRESS));
    const values = (network: (typeof NETWORKS)[number]) =>
      Object.fromEntries(read(network).searchParams);

    expect(values('whatsapp')).toEqual({ text: `${NAME} ${ADDRESS}` });
    expect(values('telegram')).toEqual({ url: ADDRESS, text: NAME });
    expect(values('x')).toEqual({ text: NAME, url: ADDRESS });
    expect(values('reddit')).toEqual({ url: ADDRESS, title: NAME });
    expect(values('facebook')).toEqual({ u: ADDRESS });
    expect(NETWORKS.map((network) => `${read(network).origin}${read(network).pathname}`)).toEqual([
      'https://wa.me/',
      'https://t.me/share/url',
      'https://x.com/intent/post',
      'https://www.reddit.com/submit',
      'https://www.facebook.com/sharer/sharer.php',
    ]);
    for (const network of NETWORKS) expect(read(network).hash).toBe('');
  });
});

describe('previewPicture', () => {
  const of = (locale: 'en' | 'ro' | 'es') => ({ locale, ...OF });

  test('is the season’s in the language, with its size and the words drawn in it', () => {
    const own = ALL.find(({ format, language }) => format === 'link' && language === 'ro');
    expect(previewPicture(SEASON, ALL, of('ro'))).toEqual({
      address: `${ORIGIN}/files/${own?.name ?? ''}`,
      width: 1200,
      height: 630,
      alt: 'Example Mission, Vara Larkspur și prietenii',
    });
  });

  test('is the organisation’s card without a season, and before the season’s is drawn', () => {
    for (const picture of [
      previewPicture(null, ALL, of('en')),
      previewPicture(SEASON, [CARD], of('en')),
    ]) {
      expect(picture).toMatchObject({
        address: `${ORIGIN}/files/${CARD.name}`,
        alt: 'Example Mission',
      });
    }
  });

  test('is none before the card is drawn', () => {
    expect(previewPicture(SEASON, [], of('en'))).toBeUndefined();
  });
});

describe('the home page’s description', () => {
  /** English writes a range of days with thin spaces around its dash. */
  const plain = (text: string): string => text.replaceAll('\u2009', '');

  const hero = {
    key: 'bhero0000001',
    type: 'hero',
    headline: { en: 'An invented headline' },
    sentence: { en: 'An invented sentence.' },
  } as HeroBlock;

  test('opens with the dates and the place, then the sentence of the season’s state', () => {
    expect(plain(homeDescription(SEASON, hero, 'en'))).toBe(
      `3–14 August 2031 · Example Valley. ${homeSentence(SEASON, hero, 'en') ?? ''}`,
    );
    expect(homeSentence(SEASON, hero, 'en')).not.toBe('An invented sentence.');
  });

  test('takes the season’s own words before the state’s', () => {
    const worded = pictured({
      words: { headline: { en: 'Come along' }, sentence: { en: 'Ten days together.' } },
    });
    expect(plain(homeDescription(worded, hero, 'en'))).toBe(
      '3–14 August 2031 · Example Valley. Ten days together.',
    );
  });

  test('takes the state’s sentence where the season’s own is not written in the language', () => {
    const worded = pictured({
      words: {
        headline: { en: 'Come along', ro: 'Vino cu noi' },
        sentence: { en: 'Ten days together.', es: 'Diez días juntos.' },
      },
    });
    const own = homeSentence(SEASON, hero, 'ro');
    expect(own).toBeDefined();
    expect(homeSentence(worded, hero, 'ro')).toBe(own);
    expect(homeDescription(worded, hero, 'ro')).not.toContain('together');
    expect(homeSentence(worded, hero, 'es')).toBe('Diez días juntos.');
    expect(homeSentence(worded, hero, 'en')).toBe('Ten days together.');
  });

  test('says the words written for open applications on the days of registration alone', () => {
    const words = { headline: { en: 'Applications are open' }, sentence: { en: 'Apply now.' } };
    const early = pictured({ words, registrationOpensOn: '2031-03-01' });
    expect(homeSentence(early, hero, 'en')).toBe(translate('en', 'home.state.announced.sentence'));
    const closed = pictured({
      words,
      state: 'registration_open',
      registrationClosesOn: '2025-05-31',
    });
    expect(homeSentence(closed, hero, 'en')).toBe(
      translate('en', 'home.state.preparation.sentence'),
    );
    expect(homeSentence(pictured({ words, state: 'registration_open' }), hero, 'en')).toBe(
      'Apply now.',
    );
  });

  test('is the hero block’s sentence without a season, else the site’s own', () => {
    expect(homeDescription(null, hero, 'en')).toBe('An invented sentence.');
    expect(homeDescription(null, hero, 'es')).toBe(translate('es', 'preview.home'));
    expect(homeDescription(null, undefined, 'ro')).toBe(translate('ro', 'preview.home'));
  });

  test('says nothing of a date or a place the season has not', () => {
    const bare = pictured({ place: null, startsOn: null, endsOn: null });
    expect(withSeasonLine(bare, 'en', 'A sentence.')).toBe('A sentence.');
    expect(withSeasonLine(pictured({ startsOn: null, endsOn: null }), 'es', 'Una frase.')).toBe(
      'Example Valley. Una frase.',
    );
  });
});
