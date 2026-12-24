/**
 * What the Share popup and the page `/share` offer (docs/slices/P1-21.md, "The popup"), made from the pictures
 * there are: the choices, the words of the link's card in each language, and the file of each picture.
 *
 * - The address shared is always the home page in the chosen language: it follows the season by itself.
 * - A choice without a picture is left out: a format is offered in the styles that have it in every language
 *   offered, so that no two choices together lead to a picture that is not there. While a first set is being
 *   drawn the offer grows with it, from the link alone.
 * - The choice of `/share` comes from its address and is looked up in the offer: nothing of an address reaches a
 *   file name, a query or a drawing.
 */
import type { HeroBlock } from '@platform/content/blocks';
import type { PublicImage } from '@platform/content/public';
import { type Locale, LOCALES } from '@platform/i18n';
import type { PictureFormat, StyleKey } from '@platform/season/pictures/formats';
import type { PublicPicture } from '@platform/season/pictures/public';
import { pictureAlt } from '@platform/season/pictures/words';
import type { PublicSeason } from '@platform/season/public';

import {
  homeDescription,
  hostOf,
  previewPicture,
  type PreviewPicture,
  seasonNameIn,
} from './link-preview.ts';
import { pageTitle } from './seo.ts';

/** The formats in the order they are offered. */
export const SHARE_FORMATS = [
  'link',
  'story',
  'post',
  'square',
] as const satisfies readonly PictureFormat[];
const PICTURED = SHARE_FORMATS.filter((format) => format !== 'link');
/** A format of a picture that is shared by itself, not with its link. */
export type PicturedFormat = (typeof PICTURED)[number];

/** The styles in the order they are offered: the default first. */
export const SHARE_STYLES: readonly StyleKey[] = [
  'photo-1',
  'photo-2',
  'photo-3',
  'waves',
  'plain',
  'night',
];

/** The path of the popup as a page. */
export const SHARE_PATH = '/share';

/** Where the Share button leads without the popup: the page `/share` with the link in `language`. */
export function shareHref(language: Locale): string {
  return `${SHARE_PATH}?in=${language}`;
}

/** The address of the popup's panel, its words and its first choice in `locale`. */
export function panelHref(locale: Locale): string {
  return `${SHARE_PATH}/panel?in=${locale}`;
}

/** What can be chosen, every combination of which has its picture. */
export interface ShareOffer {
  formats: PictureFormat[];
  languages: Locale[];
  /** The styles of each format but the link's, the default first. */
  styles: Partial<Record<PictureFormat, StyleKey[]>>;
  /** The name of each picture's file, by `pictureKey`. */
  files: Record<string, string>;
  /** The photograph's asset of each style that is one, for its swatch. */
  photos: Partial<Record<StyleKey, string>>;
}

/** A choice as the popup's script and the offer write it. */
export function pictureKey(format: PictureFormat, style: StyleKey, language: Locale): string {
  return `${format}/${style}/${language}`;
}

/** What the pictures of `season` let a visitor choose; without a season the link alone. */
export function offerOf(pictures: readonly PublicPicture[], season: string | null): ShareOffer {
  const own = season === null ? [] : pictures.filter((picture) => picture.season === season);
  const files: Record<string, string> = {};
  const photos: ShareOffer['photos'] = {};
  const drawn = new Set<Locale>();
  for (const picture of own) {
    if (picture.format === 'link') {
      drawn.add(picture.language);
      continue;
    }
    files[pictureKey(picture.format, picture.style, picture.language)] ??= picture.name;
    if (picture.photo !== null) photos[picture.style] = picture.photo;
  }
  // The link has words in every language, so before the first picture each is offered.
  const languages = drawn.size === 0 ? [...LOCALES] : LOCALES.filter((one) => drawn.has(one));
  const styles: ShareOffer['styles'] = {};
  for (const format of PICTURED) {
    const complete = SHARE_STYLES.filter((style) =>
      languages.every((language) => files[pictureKey(format, style, language)] !== undefined),
    );
    if (complete.length > 0) styles[format] = complete;
  }
  return {
    formats: ['link', ...PICTURED.filter((format) => styles[format] !== undefined)],
    languages,
    styles,
    files,
    photos,
  };
}

/** What is chosen: a style for a picture, none for the link. */
export interface ShareChoice {
  format: PictureFormat;
  style: StyleKey | null;
  language: Locale;
}

/** The one value of a parameter among `values`; null for another, for none, and for one given twice. */
function oneOf<T extends string>(
  search: URLSearchParams,
  name: string,
  values: readonly T[],
): T | null {
  const [given, ...more] = search.getAll(name);
  if (given === undefined || more.length > 0) return null;
  return values.find((value) => value === given) ?? null;
}

/** The language offered to a reader of `locale`. */
export function languageOf(offer: ShareOffer, locale: Locale): Locale {
  return offer.languages.includes(locale) ? locale : (offer.languages[0] ?? locale);
}

/** The choice an address of `/share` names; what it names wrongly is the default. */
export function choiceOf(search: URLSearchParams, offer: ShareOffer, locale: Locale): ShareChoice {
  const format = oneOf(search, 'format', offer.formats) ?? 'link';
  const styles = offer.styles[format] ?? [];
  return {
    format,
    style: oneOf(search, 'style', styles) ?? styles[0] ?? null,
    language: oneOf(search, 'in', offer.languages) ?? languageOf(offer, locale),
  };
}

/** The address of `/share` with this choice. */
export function choiceHref({ format, style, language }: ShareChoice): string {
  const search = new URLSearchParams({ format });
  if (style !== null) search.set('style', style);
  search.set('in', language);
  return `${SHARE_PATH}?${search.toString()}`;
}

/** The link as a chat shows it in one language, and what a network is given of it. */
export interface ShareCard {
  language: Locale;
  /** The season's name, or the organisation's without a season: what stands beside the address in a post. */
  name: string;
  /** The title and the sentence of the home page's own preview. */
  title: string;
  line: string;
  /** The home page in this language. */
  address: string;
  picture: PreviewPicture | undefined;
}

export interface Share {
  /** Null offers the organisation's link alone. */
  season: PublicSeason | null;
  offer: ShareOffer;
  /** One for each language offered. */
  cards: ShareCard[];
  /** The start of a file's name: the season's address name. */
  slug: string;
}

/** All of it for `season`; `hero` is the home page's hero block, whose sentence is used without a season. */
export function shareOf(
  season: PublicSeason | null,
  pictures: readonly PublicPicture[],
  of: { organisation: string; origin: string; hero?: HeroBlock | undefined },
): Share {
  const { organisation, origin, hero } = of;
  const offer = offerOf(pictures, season?.id ?? null);
  return {
    season,
    offer,
    slug: season?.slug ?? 'mission',
    cards: offer.languages.map((language) => {
      const name = season === null ? organisation : seasonNameIn(season, language);
      return {
        language,
        name,
        title: season === null ? organisation : pageTitle(name, organisation),
        line: homeDescription(season, hero, language),
        address: `${origin}/?lang=${language}`,
        picture: previewPicture(season, pictures, { locale: language, organisation, origin }),
      };
    }),
  };
}

/** The alternative text of a picture of `season`: the words drawn in it. */
export function altOf(
  season: PublicSeason,
  of: { format: PictureFormat; language: Locale; organisation: string; origin: string },
): string {
  const { format, language, organisation, origin } = of;
  return pictureAlt(season, { format, language, organisation, host: hostOf(origin) });
}

/** The name a shared or downloaded file is given. */
export function fileNameOf(slug: string, format: PictureFormat, language: Locale): string {
  return `${slug}-${format}-${language}.jpg`;
}

/** The width of the copy a swatch shows. */
const SWATCH_WIDTH = 320;

/** The name of a photograph's copy for its swatch: the WebP one 320 px wide, else the narrowest there is. */
export function swatchOf(image: PublicImage | undefined): string | undefined {
  const copies = (image?.variants ?? []).filter(({ format }) => format === 'webp');
  const exact = copies.find(({ width }) => width === SWATCH_WIDTH);
  return (exact ?? copies.toSorted((one, other) => one.width - other.width)[0])?.name;
}

/** What the popup's script reads of all this, in the panel's `data-share`. */
export interface ShareData {
  slug: string;
  styles: ShareOffer['styles'];
  files: ShareOffer['files'];
  /** The alternative text of each format in each language, by `<format>/<language>`. */
  alts: Record<string, string>;
  /** The words and the address of the link in each language. */
  links: Partial<Record<Locale, { name: string; address: string }>>;
}

export function shareData(share: Share, of: { organisation: string; origin: string }): ShareData {
  const { season, offer, cards, slug } = share;
  const alts: ShareData['alts'] = {};
  if (season !== null) {
    for (const format of offer.formats) {
      if (format === 'link') continue;
      for (const language of offer.languages) {
        alts[`${format}/${language}`] = altOf(season, { format, language, ...of });
      }
    }
  }
  return {
    slug,
    styles: offer.styles,
    files: offer.files,
    alts,
    links: Object.fromEntries(
      cards.map(({ language, name, address }) => [language, { name, address }]),
    ),
  };
}
