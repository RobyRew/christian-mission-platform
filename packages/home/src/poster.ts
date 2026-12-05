/**
 * The hero picture's phone source and its preload (docs/slices/P1-06.md, decision 15; 05 §4, §10): on a
 * phone the poster is the page's largest element, an AVIF of at most 120 KB. The phone source lists only
 * the AVIF copies within that budget, so the budget holds by construction for any picture staff choose; a
 * picture whose fitting copies are all narrow is drawn softer, not heavier.
 */
import type { PublicImage, PublicVariant } from '@platform/content/public';

/** The most bytes of the hero poster a phone downloads (05 §4). */
export const PHONE_POSTER_MAX_BYTES = 120_000;

/** The media condition of the phone source: below the 48 rem breakpoint. */
export const PHONE_MEDIA = '(width < 48rem)';

/**
 * The `sizes` of the phone source and of its preload, which must agree for the browser to reuse the
 * preloaded copy: the frame spans the phone's width.
 */
export const PHONE_SIZES = '100vw';

/**
 * The AVIF copies of `image` whose recorded size is within the budget, narrowest first. A copy whose size
 * is not recorded is left out, since nothing shows it fits.
 */
export function phoneSources(image: PublicImage): PublicVariant[] {
  return image.variants
    .filter(
      (variant) =>
        variant.format === 'avif' &&
        variant.bytes !== null &&
        variant.bytes <= PHONE_POSTER_MAX_BYTES,
    )
    .sort((one, other) => one.width - other.width);
}

/** The attributes of the head's preload of the phone source. */
export interface PosterPreload {
  imagesrcset: string;
  imagesizes: string;
  /** The phone source's media condition, so a wide screen does not fetch a copy it never draws. */
  media: string;
}

/**
 * The `imagesrcset`, `imagesizes` and `media` of the head's preload of the phone source, the same as the
 * source's own; `src` turns a copy's public name into its address. Null when no copy fits, so nothing is
 * preloaded.
 */
export function preloadOf(image: PublicImage, src: (name: string) => string): PosterPreload | null {
  const sources = phoneSources(image);
  if (sources.length === 0) return null;
  return {
    imagesrcset: sources.map((variant) => `${src(variant.name)} ${variant.width}w`).join(', '),
    imagesizes: PHONE_SIZES,
    media: PHONE_MEDIA,
  };
}
