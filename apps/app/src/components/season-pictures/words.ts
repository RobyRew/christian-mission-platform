/**
 * What the part "Pictures to share" says (docs/slices/P1-21.md, "The staff's part"): the line of its closed row,
 * the outcome of a post, and the name of a drawn picture.
 */
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';
import { pictureCount } from '@platform/season/pictures/formats';
import type { PictureCounts } from '@platform/season/pictures/photos';
import type { PublicPicture } from '@platform/season/pictures/public';

/** The codes of `?error=pictures.<code>`, each with its line. */
const REFUSED = {
  asset: 'season.pictures.refused.asset',
  position: 'season.pictures.full',
  stale: 'season.pictures.refused.stale',
  failed: 'season.pictures.refused.failed',
} as const satisfies Record<string, MessageKey>;

export type PicturesRefusal = keyof typeof REFUSED;

/** How many of the pictures that should be there are, "48 of 48 drawn". */
export function progressText(t: Translate, counts: PictureCounts): string {
  const total = pictureCount(counts.usable);
  return t('season.pictures.progress', {
    count: String(Math.min(counts.drawn, total)),
    total: String(total),
  });
}

/** The closed row: what is chosen and, on the home page, what is drawn. */
export function picturesText(
  t: Translate,
  locale: Locale,
  featured: boolean,
  counts: PictureCounts,
): string {
  const parts: string[] = [];
  if (counts.chosen > 0) {
    parts.push(
      t(plural(locale, 'season.pictures.count', counts.chosen), { count: String(counts.chosen) }),
    );
  }
  if (featured) parts.push(progressText(t, counts));
  return parts.length === 0 ? t('season.hero.none') : parts.join(' · ');
}

/**
 * The lines after a post, from the address: nothing for a value this part does not write. A photograph added while
 * the season is not on the home page is told when its pictures are drawn, not that they are.
 */
export function outcomeOf(
  t: Translate,
  url: URL,
  featured: boolean,
): { refused: boolean; lines: string[] } | undefined {
  switch (url.searchParams.get('done')) {
    case 'pictures.add':
      return {
        refused: false,
        lines: featured
          ? [t('season.pictures.done.add')]
          : [t('season.pictures.done.added'), t('season.pictures.waiting')],
      };
    case 'pictures.remove':
      return { refused: false, lines: [t('season.pictures.done.remove')] };
  }
  const error = url.searchParams.get('error') ?? '';
  const code = error.startsWith('pictures.') ? error.slice('pictures.'.length) : '';
  return Object.hasOwn(REFUSED, code)
    ? { refused: true, lines: [t(REFUSED[code as PicturesRefusal])] }
    : undefined;
}

/**
 * The words of a photograph: its own in `locale`, else in English. One without words, a hero marked as decorative or
 * a photograph that left the site, is named by its place among the chosen, or as the hero picture it is.
 */
export function altOf(
  t: Translate,
  locale: Locale,
  alt: { en: string; ro?: string | undefined; es?: string | undefined } | null,
  position?: number,
): { text: string; lang: Locale } {
  if (alt !== null) {
    const own = alt[locale];
    return own === undefined ? { text: alt.en, lang: 'en' } : { text: own, lang: locale };
  }
  const text =
    position === undefined
      ? t('season.section.hero')
      : t('share.style.photoNumber', { number: String(position) });
  return { text, lang: locale };
}

/** The style of a drawn picture as Share names it: a photograph by its number when there are several. */
function styleName(t: Translate, picture: PublicPicture, photos: number): string {
  switch (picture.style) {
    case 'waves':
    case 'plain':
    case 'night':
      return t(`share.style.${picture.style}`);
    default:
      return photos > 1
        ? t('share.style.photoNumber', { number: picture.style.slice('photo-'.length) })
        : t('share.style.photo');
  }
}

/** The format and the style of a drawn picture, "Story, Waves", before the words that are in it. */
export function pictureName(t: Translate, picture: PublicPicture, photos: number): string {
  return `${t(`share.format.${picture.format}`)}, ${styleName(t, picture, photos)}`;
}
