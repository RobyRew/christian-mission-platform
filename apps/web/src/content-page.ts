/**
 * The six content pages of the public site (docs/slices/P1-07.md, decisions 3 to 6 and 15): About, Mission,
 * Get ready, Donate (`get-involved`), Privacy and Terms; and the blocks of the key dates (`calendar.ts`,
 * docs/slices/P1-S2.md, decision 11). Each page file names its page key and its name; this
 * module reads the page and the featured season, and decides what the frame (`ContentPage.astro`) draws: the
 * published page, the page "being written" when it has no published revision, or the error page when a
 * reading failed.
 *
 * Every page resolves the season's variables with the values of the featured season, read once per page
 * (decision 6): no region, so `cost.<region>` resolves and `cost` does not, and no contact names, which
 * `factsOf` never gives. Without a featured season the values are empty and a text holding a variable is
 * left out.
 *
 * The functions are pure apart from the readers, which a test replaces.
 */
import type { Block, PageKey, RuleCard } from '@platform/content/blocks';
import type { BlockFeeds } from '@platform/content/feeds';
import type { PublicImage, PublishedPage } from '@platform/content/public';
import { pageValues, resolvedText, type Values } from '@platform/content/values';
import { ownText } from '@platform/home/pages/parts.ts';
import { type Locale, type MessageKey, translator } from '@platform/i18n';
import { factsOf, type PublicSeason } from '@platform/season/public';

import { ContentReadError, pageContent } from './content.ts';
import { blockFeeds } from './feeds.ts';
import { featuredFor } from './home.ts';
import { withSeasonLine } from './link-preview.ts';
import { featuredSeason, SeasonReadError } from './season.ts';
import { pageTitle } from './seo.ts';

/** What a content page reads: its published revision and the featured season. */
export interface ContentPageReaders {
  pageContent(key: PageKey): Promise<PublishedPage | null>;
  featuredSeason(): Promise<PublicSeason | null>;
  /**
   * The items of the blocks the site fills from what is published (docs/slices/P2-15.md); none when not
   * given, as a test's readers leave it out.
   */
  blockFeeds?: (
    blocks: readonly Block[],
    context: { season: PublicSeason | null; locale: Locale; now: Date },
  ) => Promise<BlockFeeds>;
}

/** A published content page as its frame draws it. */
export interface ContentPageView {
  key: PageKey;
  /** The page's name as the `h1`, or null when the first block's hero carries it (decision 4). */
  heading: string | null;
  /** `<name> · <organisation>`. */
  title: string;
  description: string;
  blocks: Block[];
  images: Map<string, PublicImage>;
  values: Values;
  season: PublicSeason | null;
  /** When the revision drawn was published, or null for a page that has none and draws content of its own. */
  publishedAt: Date | null;
  /** The items of the page's fed blocks. */
  feeds: BlockFeeds;
}

export type ContentPageResult =
  | { state: 'published'; view: ContentPageView }
  | { state: 'empty'; title: string; heading: string; description: string }
  | { state: 'failed' };

/** The neutral sentence that describes each content page when its hero gives none (decision 15). */
const DESCRIPTIONS: Partial<Record<PageKey, MessageKey>> = {
  about: 'pages.about.description',
  mission: 'pages.mission.description',
  rules: 'pages.rules.description',
  calendar: 'pages.calendar.description',
  'get-involved': 'pages.getInvolved.description',
  privacy: 'pages.privacy.description',
  terms: 'pages.terms.description',
};

const DEFAULT_READERS: ContentPageReaders = { pageContent, featuredSeason, blockFeeds };

/**
 * The readers of this process for one request: the featured season through `featuredFor`, so the page and
 * the frame's apply action read it once.
 */
export function readersFor(locals: Pick<App.Locals, 'featured'>): ContentPageReaders {
  return { pageContent, featuredSeason: () => featuredFor(locals), blockFeeds };
}

/** The page `key` as its file draws it (decisions 3 to 6, 15). */
export async function loadContentPage(options: {
  key: PageKey;
  name: MessageKey;
  locale: Locale;
  organisation: string;
  /**
   * Mission only: the featured season counts as content (decision 5), and its dates and place open the
   * description (docs/slices/P1-21.md, "Link previews").
   */
  withSeason?: boolean;
  /**
   * The page draws content of its own beside its blocks, which counts as content (decision 5): the key
   * dates of a public season (docs/slices/P1-S2.md, decision 11).
   */
  ownContent?: boolean;
  readers?: ContentPageReaders;
}): Promise<ContentPageResult> {
  const { key, locale, organisation, withSeason = false, ownContent = false } = options;
  const readers = options.readers ?? DEFAULT_READERS;
  const t = translator(locale);
  const name = t(options.name);
  const title = pageTitle(name, organisation);

  let page: PublishedPage | null;
  let season: PublicSeason | null;
  try {
    [page, season] = await Promise.all([readers.pageContent(key), readers.featuredSeason()]);
  } catch (failure) {
    // Each reader has logged its failure by its name and code; the page answers with the error page.
    if (failure instanceof ContentReadError || failure instanceof SeasonReadError) {
      return { state: 'failed' };
    }
    throw failure;
  }

  const described = DESCRIPTIONS[key];
  const neutral = described === undefined ? '' : t(described);
  if (page === null && !(withSeason && season !== null) && !ownContent) {
    return { state: 'empty', title, heading: name, description: neutral };
  }

  const values: Values = season === null ? new Map() : pageValues(factsOf(season), locale);
  const blocks = page?.blocks ?? [];
  const images = page?.images ?? new Map<string, PublicImage>();
  const sentence = pageDescription(blocks, locale, values, neutral);
  const feeds =
    readers.blockFeeds === undefined
      ? {}
      : await readers.blockFeeds(blocks, { season, locale, now: new Date() });
  return {
    state: 'published',
    view: {
      key,
      heading: pageHeading(blocks, locale, values, name),
      title,
      description: withSeason ? withSeasonLine(season, locale, sentence) : sentence,
      blocks,
      images,
      values,
      season,
      publishedAt: page?.publishedAt ?? null,
      feeds,
    },
  };
}

/**
 * The page's name as its `h1`, or null when the first block is a hero whose headline resolves to a text,
 * since `Hero.astro` writes that headline as the `h1` (decision 4).
 */
export function pageHeading(
  blocks: readonly Block[],
  locale: Locale,
  values: Values,
  name: string,
): string | null {
  const first = blocks[0];
  if (first?.type !== 'hero') return name;
  const headline = resolvedText(first.headline, locale, values);
  return headline === null || headline === '' ? name : null;
}

/**
 * The page's description: the sentence of the first block when it is a hero whose sentence is written in
 * `locale` and resolves; otherwise `fallback`, which is written in every language (decision 15).
 */
export function pageDescription(
  blocks: readonly Block[],
  locale: Locale,
  values: Values,
  fallback: string,
): string {
  const first = blocks[0];
  if (first?.type !== 'hero' || first.sentence === undefined) return fallback;
  const sentence = ownText(first.sentence, locale, values);
  return sentence === null || sentence === '' ? fallback : sentence;
}

/**
 * The packing list (decision 10): the cards of tone `bring` of every `rule_cards` block of the Rules page,
 * in the order of the page; none for a page without one, or without a published revision.
 */
export function packingCards(rules: PublishedPage | null): RuleCard[] {
  if (rules === null) return [];
  return rules.blocks.flatMap((block) =>
    block.type === 'rule_cards' ? block.cards.filter((card) => card.tone === 'bring') : [],
  );
}
