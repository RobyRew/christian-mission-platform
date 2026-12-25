/**
 * The items of the blocks the site fills from what is published (docs/slices/P2-15.md, choice 8): read only
 * for the fed types a page holds a block of, through the public readers that exist (`publicResources`,
 * `publicEvents`, `showcaseReader`) on the pool the readers of the pages share, and written in the page's
 * language as `@platform/content/feeds` takes them. A reader that fails has logged its failure by its name
 * and code; its type then has no item and its block is not drawn, and the page stands.
 */
import { type Block, FED_BLOCK_TYPES, type FedBlockType } from '@platform/content/blocks';
import {
  type BlockFeeds,
  FEED_COUNTS,
  type FeedLine,
  type FeedTile,
  type FeedVoice,
} from '@platform/content/feeds';
import { siteDateLocale } from '@platform/content/dates';
import { fallbackLang } from '@platform/content/values';
import { textIn } from '@platform/forms/definition';
import { type Locale, translator } from '@platform/i18n';
import type { PublicResource } from '@platform/resources/listing';
import type { PublicEvent } from '@platform/season/events/public';
import type { PublicSeason } from '@platform/season/public';
import { wordsIn } from '@platform/showcase/input';
import type { PublicGalleryItem, PublicTestimonial } from '@platform/showcase/public';

import { publicEvents } from './events.ts';
import { filterHref, publicResources, RESOURCES_PLACE } from './resources.ts';
import { showcaseReader } from './showcase.ts';

/** What the feeds are read through; the process's readers unless a test gives its own. */
export interface FeedReaders {
  resources(): Promise<PublicResource[]>;
  events(from: Date): Promise<PublicEvent[]>;
  testimonials(): Promise<PublicTestimonial[]>;
  gallery(): Promise<PublicGalleryItem[]>;
}

const DEFAULT_READERS: FeedReaders = {
  resources: () => publicResources(),
  events: (from) => publicEvents({ from, to: null }),
  testimonials: async () => (await showcaseReader().testimonials(1)).items,
  gallery: async () => (await showcaseReader().gallery('all', 1)).items,
};

/** The fed types `blocks` hold a block of. */
export function fedTypesOf(blocks: readonly Block[]): Set<FedBlockType> {
  const types = new Set<FedBlockType>();
  for (const block of blocks) {
    const type = FED_BLOCK_TYPES.find((fed) => fed === block.type);
    if (type !== undefined) types.add(type);
  }
  return types;
}

/**
 * The resources of the teaser: those tagged with the featured season when it has any, else every published
 * one, in the order Get ready lists them; each leads to its row there.
 */
export function resourceLines(
  resources: readonly PublicResource[],
  season: PublicSeason | null,
  locale: Locale,
): FeedLine[] {
  const t = translator(locale);
  const tagged =
    season === null
      ? []
      : resources.filter((resource) => resource.seasons.some((each) => each.slug === season.slug));
  const shown = tagged.length > 0 ? tagged : resources;
  return shown.slice(0, FEED_COUNTS.resources_teaser.most).map((resource) => ({
    title: textIn(resource.title, locale),
    lang: fallbackLang(resource.title, locale),
    detail: t(`resources.public.kind.${resource.kind}`),
    // Every season and every kind: Get ready shows the first few of the featured season, and the row is among all.
    href: filterHref('all', 'all', '', { ...RESOURCES_PLACE, anchor: `resource-${resource.id}` }),
  }));
}

/**
 * The next public events that are not cancelled, each with its day in its own time zone and its place; each leads to its
 * row among the dates of Get ready.
 */
export function eventLines(events: readonly PublicEvent[], locale: Locale): FeedLine[] {
  return events
    .filter((event) => !event.cancelled)
    .slice(0, FEED_COUNTS.events_teaser.most)
    .map((event) => ({
      title: textIn(event.title, locale),
      lang: fallbackLang(event.title, locale),
      detail: new Intl.DateTimeFormat(siteDateLocale(locale), {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: event.timeZone,
      }).format(event.startsAt),
      description: event.place ?? undefined,
      href: `/rules#event-${event.id}`,
    }));
}

/** The voices of the newest testimonials: the quote, the name and the season. The village is not among them (P-299). */
export function voicesOf(testimonials: readonly PublicTestimonial[], locale: Locale): FeedVoice[] {
  return testimonials.map((testimonial) => {
    const quote = wordsIn(testimonial.quote, locale);
    return {
      name: testimonial.name,
      quote: quote.text,
      lang: quote.lang === locale ? undefined : quote.lang,
      where:
        testimonial.season === null ? undefined : [wordsIn(testimonial.season.name, locale).text],
      photo: testimonial.photo,
    };
  });
}

/** The tiles of the newest pictures, each leading to its page. */
export function tilesOf(items: readonly PublicGalleryItem[], locale: Locale): FeedTile[] {
  return items.map((item) => ({
    image: item.image,
    alt: item.alt === null ? '' : wordsIn(item.alt, locale).text,
    href: `/gallery/${item.id}`,
  }));
}

/** `read`'s answer, or `empty` when it throws: the reader logged its failure already. */
async function orNone<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch {
    return empty;
  }
}

/** The items of every fed block `blocks` hold, read for the page's language at the moment `now`. */
export async function blockFeeds(
  blocks: readonly Block[],
  context: { season: PublicSeason | null; locale: Locale; now: Date },
  readers: FeedReaders = DEFAULT_READERS,
): Promise<BlockFeeds> {
  const types = fedTypesOf(blocks);
  const { season, locale, now } = context;
  const feeds: BlockFeeds = {};
  const [resources, events, testimonials, gallery] = await Promise.all([
    types.has('resources_teaser') ? orNone(() => readers.resources(), []) : undefined,
    types.has('events_teaser') ? orNone(() => readers.events(now), []) : undefined,
    types.has('testimonials') ? orNone(() => readers.testimonials(), []) : undefined,
    types.has('gallery') ? orNone(() => readers.gallery(), []) : undefined,
  ]);
  if (resources !== undefined) feeds.resources_teaser = resourceLines(resources, season, locale);
  if (events !== undefined) feeds.events_teaser = eventLines(events, locale);
  if (testimonials !== undefined) feeds.testimonials = voicesOf(testimonials, locale);
  if (gallery !== undefined) feeds.gallery = tilesOf(gallery, locale);
  return feeds;
}
