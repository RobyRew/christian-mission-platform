/**
 * What the site gives the blocks it fills from what is published (docs/slices/P2-15.md, choice 8): the items
 * of each fed block type, already read and written in the page's language by the site, so that this package
 * reads nothing and depends on none of the packages that hold them. Pure: the counts and thresholds of
 * docs/plan/05-design.md §5 are here, in one place.
 */
import type { FedBlockType } from './blocks.ts';
import type { PublicImage } from './public.ts';

/** One line of a teaser: its title, a line beside it (a kind, a day), the line under it, and its address. */
export interface FeedLine {
  title: string;
  /** The language of the title when it is not the page's (`fallbackLang`). */
  lang?: string | undefined;
  detail?: string | undefined;
  description?: string | undefined;
  href: string;
}

/** One voice: a published testimonial as its card draws it. */
export interface FeedVoice {
  name: string;
  quote: string;
  lang?: string | undefined;
  /** The season and the place: the parts of one line, drawn with a mark between them. */
  where?: readonly string[] | undefined;
  photo: PublicImage | null;
}

/** One tile of the gallery. */
export interface FeedTile {
  image: PublicImage;
  alt: string;
  href: string;
}

/**
 * The items of each fed type the page holds a block of; a type the site did not read is absent. In `app`'s
 * preview no feed is read at all (choice 10): `feeds` itself is then absent.
 */
export interface BlockFeeds {
  resources_teaser?: FeedLine[];
  events_teaser?: FeedLine[];
  testimonials?: FeedVoice[];
  gallery?: FeedTile[];
}

/** The most items a fed block draws, and the fewest it is drawn with (05 §5: voices, gallery). */
export const FEED_COUNTS: Readonly<Record<FedBlockType, { most: number; fewest: number }>> = {
  resources_teaser: { most: 3, fewest: 1 },
  events_teaser: { most: 3, fewest: 1 },
  testimonials: { most: 6, fewest: 3 },
  gallery: { most: 6, fewest: 6 },
};

/** Where on the site each fed block leads to, at its end (docs/slices/P1-22.md, "Every old address of the site"). */
export const FEED_PATHS: Readonly<Record<FedBlockType, string>> = {
  resources_teaser: '/rules?season=all&kind=all#materials',
  events_teaser: '/rules#dates',
  testimonials: '/#voices',
  gallery: '/gallery',
};

/** The items of `type` a block draws: at most `most` of them, none when they are fewer than `fewest`. */
export function drawnItems<T>(type: FedBlockType, items: readonly T[] | undefined): T[] {
  const { most, fewest } = FEED_COUNTS[type];
  if (items === undefined || items.length < fewest) return [];
  return items.slice(0, most);
}
