/**
 * An invented featured season and the pictures of it (docs/slices/P1-21.md), as `readPublicPictures` gives them, for
 * the tests that need no database.
 */
import { LOCALES } from '@platform/i18n';
import { PICTURE_FORMATS, type StyleKey } from '@platform/season/pictures/formats';
import type { PublicPicture } from '@platform/season/pictures/public';
import type { PublicSeason } from '@platform/season/public';

export function pictured(overrides: Partial<PublicSeason> = {}): PublicSeason {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    slug: 'larkspur-summer-2031',
    name: {
      en: 'Larkspur Summer',
      ro: 'Vara Larkspur și prietenii',
      es: 'Verano Larkspur',
    },
    place: { en: 'Example Valley', ro: 'Valea Exemplu' },
    kind: 'mission',
    state: 'registration_open',
    featured: true,
    timeZone: 'Europe/Bucharest',
    // Before the day the tests run on, so that the season takes applications (`takesApplications`).
    registrationOpensOn: '2026-11-01',
    registrationClosesOn: '2031-04-30',
    trainingDay: null,
    startsOn: '2031-08-03',
    endsOn: '2031-08-14',
    evaluationDay: null,
    answersOn: null,
    contributionDueOn: null,
    travelDueOn: null,
    statedAge: null,
    startHour: null,
    startsAt: new Date('2031-08-03T07:00:00Z'),
    trainingVenue: null,
    trainingAddress: null,
    trainingHour: null,
    hero: null,
    words: null,
    costs: [],
    ...overrides,
  };
}

/** A name of a drawn file, another for each number. */
export function pictureName(number: number): string {
  return `${number.toString(16).padStart(32, '0')}.jpg`;
}

/** The organisation's card. */
export const CARD: PublicPicture = {
  season: null,
  style: 'waves',
  photo: null,
  language: 'en',
  format: 'link',
  name: pictureName(1),
  ...PICTURE_FORMATS.link,
};

/** The asset of each photograph. */
export const PHOTOS: Partial<Record<StyleKey, string>> = {
  'photo-1': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'photo-2': 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
};

/** Every picture of `season` in `styles`, each with a name of its own; the link in the first style. */
export function drawnSet(
  season: string,
  styles: readonly StyleKey[] = ['photo-1', 'waves', 'plain', 'night'],
): PublicPicture[] {
  let number = 100;
  const of = (
    style: StyleKey,
    format: PublicPicture['format'],
    language: PublicPicture['language'],
  ): PublicPicture => {
    number += 1;
    const photo = PHOTOS[style] ?? null;
    const name = pictureName(number);
    return { season, style, photo, language, format, name, ...PICTURE_FORMATS[format] };
  };
  const [first = 'waves'] = styles;
  return [
    ...styles.flatMap((style) =>
      (['story', 'post', 'square'] as const).flatMap((format) =>
        LOCALES.map((language) => of(style, format, language)),
      ),
    ),
    ...LOCALES.map((language) => of(first, 'link', language)),
  ];
}
