/**
 * The formats and styles of the pictures people share (docs/slices/P1-21.md, "The pictures"). No import but a
 * type, so a browser script takes this module without anything else of the package.
 */

/** Each format with its size in pixels. */
export const PICTURE_FORMATS = {
  link: { width: 1200, height: 630 },
  story: { width: 1080, height: 1920 },
  post: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
} as const;

export type PictureFormat = keyof typeof PICTURE_FORMATS;

/** How a picture is drawn. */
export type PictureStyle = 'photo' | 'waves' | 'plain' | 'night';

/** A style as a person picks it: a photograph is one of three. */
export type StyleKey = 'photo-1' | 'photo-2' | 'photo-3' | 'waves' | 'plain' | 'night';

/** How many photographs a season's pictures may use; the positions of `season_photo` say the same. */
export const PHOTOS_MAX = 3;

/** The name of a drawn file: 32 hexadecimal characters of the digest of its bytes. */
export const PICTURE_NAME = /^[0-9a-f]{32}\.jpg$/;

/** The languages of the pictures: as many as the site's, which a test compares. */
const LANGUAGES = 3;
/** Story, post and square: drawn in every style, where a link is drawn in one. */
const STYLED_FORMATS = 3;
/** Waves, plain and night. */
const DRAWN_STYLES = 3;

/** How many pictures a season with `photos` usable photographs has: 30, 39, 48, 57. */
export function pictureCount(photos: number): number {
  return LANGUAGES + LANGUAGES * STYLED_FORMATS * (DRAWN_STYLES + photos);
}
