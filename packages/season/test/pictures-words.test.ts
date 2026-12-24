import { LOCALES } from '@platform/i18n';
import { describe, expect, test } from 'vitest';

import {
  PHOTOS_MAX,
  PICTURE_FORMATS,
  type PictureFormat,
  pictureCount,
} from '../src/pictures/formats.ts';
import { desiredPictures, type DesiredPicture, keyOf } from '../src/pictures/recipe.ts';
import {
  pictureAlt,
  type PictureLine,
  pictureLines,
  type PictureOf,
  type PictureSeason,
  seasonLine,
} from '../src/pictures/words.ts';

// docs/slices/P1-21.md, "What each says" and "The job": what a picture says, which pictures there are and what each is
// compared by. Invented names alone.

const SEASON: PictureSeason = {
  name: { en: 'Summer mission 2031', ro: 'Misiunea de vară 2031', es: 'Misión de verano 2031' },
  place: { en: 'Example Valley', ro: 'Valea Exemplu' },
  state: 'registration_open',
  startsOn: '2031-08-03',
  endsOn: '2031-08-14',
  registrationOpensOn: '2031-03-01',
  registrationClosesOn: '2031-04-30',
};
const OF: PictureOf = {
  format: 'story',
  language: 'en',
  organisation: 'Example Mission',
  host: 'www.example.org',
};
const FORMATS = Object.keys(PICTURE_FORMATS) as PictureFormat[];
const of = (over: Partial<PictureOf> = {}): PictureOf => ({ ...OF, ...over });
/** The dates as the site writes them, whatever spaces the language puts around the dash. */
const plain = (text: string | undefined): string => (text ?? '').replace(/\s/gu, ' ');

describe('pictureLines', () => {
  test('gives a link picture the organisation and the name alone', () => {
    expect(pictureLines(SEASON, of({ format: 'link' }))).toEqual({
      organisation: 'Example Mission',
      name: 'Summer mission 2031',
    });
  });

  test.each(['story', 'post', 'square'] as const)('gives a %s every line', (format) => {
    const lines = pictureLines(SEASON, of({ format }));
    expect(Object.keys(lines)).toEqual([
      'organisation',
      'name',
      'when',
      'place',
      'state',
      'address',
    ] satisfies PictureLine[]);
    expect(plain(lines.when)).toMatch(/^3 ?– ?14 August 2031$/);
    expect(lines.place).toBe('Example Valley');
    expect(lines.state).toBe('Apply by 30 April 2031');
    expect(lines.address).toBe('www.example.org');
  });

  test('speaks the language, and English where a text has no translation', () => {
    const romanian = pictureLines(SEASON, of({ language: 'ro' }));
    expect(romanian.name).toBe('Misiunea de vară 2031');
    expect(romanian.place).toBe('Valea Exemplu');
    expect(romanian.state).toBe('Înscrie-te până pe 30 aprilie 2031');
    const spanish = pictureLines(SEASON, of({ language: 'es' }));
    expect(spanish.name).toBe('Misión de verano 2031');
    expect(spanish.place).toBe('Example Valley');
  });

  test('says when registration opens, until when it is open, and nothing later', () => {
    const state = (state: PictureSeason['state']): string | undefined =>
      pictureLines({ ...SEASON, state }, OF).state;
    expect(state('announced')).toBe('Registration opens 1 March 2031');
    expect(state('registration_open')).toBe('Apply by 30 April 2031');
    for (const later of ['preparation', 'in_mission', 'thanks'] as const) {
      expect(state(later)).toBeUndefined();
    }
  });

  test('leaves out the line of a day or a place that is missing', () => {
    expect(Object.keys(pictureLines({ ...SEASON, place: null }, OF))).not.toContain('place');
    expect(Object.keys(pictureLines({ ...SEASON, place: { en: ' ' } }, OF))).not.toContain('place');
    expect(
      Object.keys(pictureLines({ ...SEASON, startsOn: null, endsOn: null }, OF)),
    ).not.toContain('when');
    expect(Object.keys(pictureLines({ ...SEASON, registrationClosesOn: null }, OF))).not.toContain(
      'state',
    );
    expect(
      Object.keys(pictureLines({ ...SEASON, state: 'announced', registrationOpensOn: null }, OF)),
    ).not.toContain('state');
  });

  test('gives the card the name of the organisation alone', () => {
    for (const format of FORMATS) {
      expect(pictureLines(null, of({ format }))).toEqual({ organisation: 'Example Mission' });
    }
  });
});

describe('pictureAlt', () => {
  test('holds exactly the lines of the picture, in their order', () => {
    for (const format of FORMATS) {
      for (const language of LOCALES) {
        const about = of({ format, language });
        expect(pictureAlt(SEASON, about)).toBe(
          Object.values(pictureLines(SEASON, about)).join(', '),
        );
      }
    }
    expect(pictureAlt(null, OF)).toBe('Example Mission');
  });
});

describe('seasonLine', () => {
  test('joins the dates and the place, and is null without both', () => {
    expect(plain(seasonLine(SEASON, 'en') ?? '')).toMatch(
      /^3 ?– ?14 August 2031 · Example Valley$/,
    );
    expect(seasonLine({ ...SEASON, startsOn: null, endsOn: null }, 'ro')).toBe('Valea Exemplu');
    expect(seasonLine({ startsOn: null, endsOn: null, place: null }, 'en')).toBeNull();
  });
});

const ID = '6d1f0c1e-1111-4222-8333-444455556666';
const PHOTOS = [
  '00000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-00000000000b',
  '00000000-0000-4000-8000-00000000000c',
];

function desired(
  over: Partial<Parameters<typeof desiredPictures>[0]> = {},
  season: Partial<PictureSeason> = {},
): DesiredPicture[] {
  return desiredPictures({
    season: { ...SEASON, id: ID, ...season },
    photos: [],
    organisation: 'Example Mission',
    origin: 'https://www.example.org',
    ...over,
  });
}

describe('desiredPictures', () => {
  test('is as many as pictureCount says, and the card', () => {
    expect([0, 1, 2, 3].map(pictureCount)).toEqual([30, 39, 48, 57]);
    for (let photos = 0; photos <= PHOTOS_MAX; photos += 1) {
      const found = desired({ photos: PHOTOS.slice(0, photos) });
      expect(found).toHaveLength(pictureCount(photos) + 1);
      expect(new Set(found.map(keyOf)).size).toBe(found.length);
    }
    expect(desired({ season: null })).toHaveLength(1);
  });

  test('begins with the card and the links, then goes by style, format and language', () => {
    const short = (picture: DesiredPicture): string =>
      [picture.photo?.slice(-1) ?? picture.style, picture.format, picture.language].join(' ');
    const found = desired({ photos: PHOTOS.slice(0, 2) }).map(short);
    expect(found.slice(0, 8)).toEqual([
      'waves link en',
      'a link en',
      'a link ro',
      'a link es',
      'a story en',
      'a story ro',
      'a story es',
      'a post en',
    ]);
    expect(found.slice(4).filter((_, index) => index % 9 === 0)).toEqual([
      'a story en',
      'b story en',
      'waves story en',
      'plain story en',
      'night story en',
    ]);
    expect(desired().map(short).slice(1, 4)).toEqual([
      'waves link en',
      'waves link ro',
      'waves link es',
    ]);
    expect(desired()[0]).toMatchObject({ season: null, language: 'en', code: null });
  });

  test('puts a code on what travels without its link, to the home page in the language', () => {
    for (const { format, language, code } of desired()) {
      expect(code).toBe(
        format === 'post' || format === 'square'
          ? `https://www.example.org/?lang=${language}`
          : null,
      );
    }
  });
});

describe('the recipe', () => {
  /** The keys of the pictures whose recipe is another than in `before`. */
  function changed(after: DesiredPicture[], before = desired()): DesiredPicture[] {
    const recipes = new Map(before.map((picture) => [keyOf(picture), picture.recipe]));
    return after.filter((picture) => recipes.get(keyOf(picture)) !== picture.recipe);
  }

  test('is the same every time, 64 hexadecimal characters', () => {
    expect(changed(desired())).toEqual([]);
    for (const { recipe } of desired()) expect(recipe).toMatch(/^[0-9a-f]{64}$/);
  });

  test('changes with each word that is in the picture, and in no other picture', () => {
    const formats = (pictures: DesiredPicture[]): string[] =>
      [...new Set(pictures.map((picture) => picture.format))].sort();
    const all = ['link', 'post', 'square', 'story'];
    const tall = ['post', 'square', 'story'];

    const renamed = changed(desired({}, { name: { ...SEASON.name, ro: 'Alt nume 2031' } }));
    expect(renamed).toHaveLength(10);
    expect(new Set(renamed.map((picture) => picture.language))).toEqual(new Set(['ro']));
    expect(formats(renamed)).toEqual(all);

    for (const change of [
      { place: { en: 'Another Valley' } },
      { startsOn: '2031-08-04' },
      { endsOn: '2031-08-15' },
      { registrationClosesOn: '2031-05-01' },
      { state: 'preparation' },
    ] satisfies Partial<PictureSeason>[]) {
      const found = changed(desired({}, change));
      expect(formats(found), JSON.stringify(change)).toEqual(tall);
      expect(found, JSON.stringify(change)).toHaveLength(27);
    }
    // The day registration opens is not said while it is open.
    expect(changed(desired({}, { registrationOpensOn: '2031-03-02' }))).toEqual([]);
  });

  test('changes with the organisation, the address, the photograph and the version', () => {
    expect(changed(desired({ organisation: 'Another Example' }))).toHaveLength(31);
    expect(changed(desired({ origin: 'https://example.com' }))).toHaveLength(31);
    expect(changed(desired({ version: 1_000 }))).toHaveLength(31);
    const one = desired({ photos: PHOTOS.slice(0, 1) });
    const other = desired({ photos: PHOTOS.slice(1, 2) });
    const over = one.filter((picture) => picture.photo !== null).map((picture) => picture.recipe);
    expect(over).toHaveLength(12);
    for (const { recipe } of other) expect(over).not.toContain(recipe);
  });

  test('does not change with the contribution, which is in no picture', () => {
    const paid = { ...SEASON, costs: [{ region: 'east', amountMinor: 12_000, currency: 'EUR' }] };
    expect(changed(desired({}, paid))).toEqual([]);
  });
});
