/**
 * Which pictures should be there, and what each is made from (docs/slices/P1-21.md, "The job"): the list a round
 * works through, in its order, and the recipe a picture is compared by. Nothing is drawn or read here.
 */
import { createHash } from 'node:crypto';

import { BASE_LOCALE, type Locale, LOCALES } from '@platform/i18n';

import type { PictureFormat, PictureStyle } from './formats.ts';
import { type PictureLine, pictureLines, type PictureSeason } from './words.ts';

/** Raised when the drawing changes: every picture is then drawn again. */
export const PICTURE_VERSION = 1;

/** The formats drawn in every style, in the order they are drawn. A link picture is drawn in one. */
const STYLED_FORMATS = ['story', 'post', 'square'] as const satisfies readonly PictureFormat[];
const DRAWN_STYLES = ['waves', 'plain', 'night'] as const satisfies readonly PictureStyle[];
/** The formats that travel without their link, or are shown on a screen or on paper. */
const WITH_CODE: readonly PictureFormat[] = ['post', 'square'];

/** What tells one picture of the set from another: the columns of the index `season_picture_live`. */
export interface PictureKey {
  /** The season's id; null is the organisation's card. */
  season: string | null;
  style: PictureStyle;
  /** The asset of the photograph; null for a style without one. */
  photo: string | null;
  language: Locale;
  format: PictureFormat;
}

export interface DesiredPicture extends PictureKey {
  lines: Partial<Record<PictureLine, string>>;
  /** The address of the code; null for a format without one. */
  code: string | null;
  /** The SHA-256 of everything the picture is made from. */
  recipe: string;
}

/** The key as one text, for a map. */
export function keyOf({ season, style, photo, language, format }: PictureKey): string {
  return [season ?? 'card', style, photo ?? '-', language, format].join(' ');
}

/** The home page in a language: the address of the code. */
function homeAddress(origin: string, language: Locale): string {
  return `${origin}/?lang=${language}`;
}

/**
 * The digest of what a picture is made from: its words as they are set, how it is drawn, the photograph, the host
 * and the address of its code, the season whose curves it has, and the version of the drawing. A fact that is in
 * no picture, as the contribution, is not in it.
 */
function recipeOf(picture: Omit<DesiredPicture, 'recipe'>, host: string, version: number): string {
  const { season, style, photo, format, lines, code } = picture;
  // Sorted by the line's name: the order the lines were added in changes nothing.
  const words = Object.entries(lines).sort(([one], [other]) => (one < other ? -1 : 1));
  return createHash('sha256')
    .update(JSON.stringify([version, season, style, format, photo, host, code, words]))
    .digest('hex');
}

/**
 * The pictures that should be there: the organisation's card; for the featured season its link picture in each
 * language, over the first photograph or else in waves; then story, post and square in each language, by style with
 * the default first. 1 without a season, else 31, 40, 49 or 58.
 */
export function desiredPictures(of: {
  /** The season on the home page, or null. */
  season: (PictureSeason & { id: string }) | null;
  /** The assets of its usable photographs, by position. */
  photos: readonly string[];
  /** `ORG_NAME`. */
  organisation: string;
  /** `WEB_ORIGIN`, as `URL.origin` gives it. */
  origin: string;
  version?: number;
}): DesiredPicture[] {
  const { season, photos, organisation, origin, version = PICTURE_VERSION } = of;
  const { host } = new URL(origin);
  const picture = (
    about: PictureSeason | null,
    key: Omit<PictureKey, 'season'>,
    id: string | null,
  ): DesiredPicture => {
    const { language, format } = key;
    const made = {
      ...key,
      season: id,
      lines: pictureLines(about, { format, language, organisation, host }),
      code: WITH_CODE.includes(format) ? homeAddress(origin, language) : null,
    };
    return { ...made, recipe: recipeOf(made, host, version) };
  };

  const card = picture(
    null,
    { style: 'waves', photo: null, language: BASE_LOCALE, format: 'link' },
    null,
  );
  if (season === null) return [card];
  const styles = [
    ...photos.map((photo) => ({ style: 'photo' as const, photo })),
    ...DRAWN_STYLES.map((style) => ({ style, photo: null })),
  ];
  const links = styles
    .slice(0, 1)
    .flatMap((style) =>
      LOCALES.map((language) => picture(season, { ...style, language, format: 'link' }, season.id)),
    );
  const others = styles.flatMap((style) =>
    STYLED_FORMATS.flatMap((format) =>
      LOCALES.map((language) => picture(season, { ...style, language, format }, season.id)),
    ),
  );
  return [card, ...links, ...others];
}
