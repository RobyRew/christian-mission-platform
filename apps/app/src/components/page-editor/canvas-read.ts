/**
 * What the page in the editor's frame is drawn from (docs/slices/P1-23.md, section 4, Website), read in the page's
 * transaction under `content.manage`: the draft, or the page as visitors see it where there is none, or one of its
 * versions; its pictures; and the season whose words, days and picture the site would draw it with.
 *
 * - The season is the one in hand, and without one the season the site has on its first page. Its words are those of one
 *   state: the state it is in, or the one the editor is writing for.
 * - `app` reads the tables of the season and not the views of the public site, which its role may not read. What the
 *   site fills in from what is published, the voices and the pictures, is for the same reason not read: its card says
 *   where it comes from.
 * - The pictures are named by the private route of the pages (`pageFilePath`), since the pictures of a draft are in no
 *   public store.
 */
import { assetsOf, type Block, type PageKey } from '@platform/content/blocks';
import type { PublicImage } from '@platform/content/public';
import { currentRevision, getDraft, getRevision, type Revision } from '@platform/content/store';
import { PUBLIC_STATES } from '@platform/core/season/states';
import type { HomeState } from '@platform/home/compose';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import type { PublicRegion, PublicSeason } from '@platform/season/public';
import {
  listCosts,
  listRegions,
  listSeasons,
  listWords,
  type Season,
} from '@platform/season/store';
import type pg from 'pg';

import { pageFilePath } from './paths.ts';

export interface Canvas {
  /** The version that is drawn; none for a page nobody has written. */
  revision: Revision | null;
  blocks: readonly Block[];
  images: Map<string, PublicImage>;
  /** The season the page is drawn with; none between two seasons. */
  season: PublicSeason | null;
  regions: PublicRegion[];
}

/**
 * The season in hand, by its id or its short name; without one the season the site shows. A season visitors have not been
 * told of is given to whoever prepares it alone (`prepares`): an Editor writes the pages and sees no season before that.
 */
export async function seasonInHand(
  client: pg.PoolClient,
  asked: string | undefined,
  prepares: (season: string) => boolean = () => false,
): Promise<Season | undefined> {
  const seasons = await listSeasons(client);
  const named =
    asked === undefined
      ? undefined
      : seasons.find((season) => season.id === asked || season.slug === asked);
  return named !== undefined &&
    (named.featured || PUBLIC_STATES.includes(named.state) || prepares(named.id))
    ? named
    : seasons.find((season) => season.featured);
}

/**
 * `season` as the site has it, with its words for `state`. A state the season is not in is drawn as it will be: the
 * days of registration, which the site lets decide whether one can apply, are then left out.
 */
async function asVisitorsSee(
  client: pg.PoolClient,
  season: Season,
  state: HomeState | undefined,
): Promise<PublicSeason | null> {
  if (state === 'none') return null;
  const words = await listWords(client, season.id);
  const costs = await listCosts(client, season.id);
  const shown = state ?? season.state;
  const text = words.find((each) => each.state === shown);
  return {
    ...season,
    state: shown,
    ...(shown === season.state ? {} : { registrationOpensOn: null, registrationClosesOn: null }),
    words: text === undefined ? null : { headline: text.headline, sentence: text.sentence },
    costs: costs.map(({ region, regionName, amountMinor, currency, note }) => ({
      region,
      regionName,
      amountMinor,
      currency,
      note,
    })),
  };
}

/**
 * A ready image as `Picture.astro` takes it, each variant named by its address on the private route; `null`
 * for an asset that is no ready image with its size and a variant.
 */
function imageOf(asset: MediaAsset): PublicImage | null {
  if (asset.kind !== 'image' || asset.state !== 'ready') return null;
  if (asset.width === null || asset.height === null || asset.variants.length === 0) return null;
  const id = asset.id.toLowerCase();
  return {
    id,
    width: asset.width,
    height: asset.height,
    variants: asset.variants.map((variant) => ({
      format: variant.format,
      width: variant.width,
      height: variant.height,
      name: pageFilePath(id, variant.width, variant.format),
      bytes: variant.bytes,
    })),
  };
}

/** The version `number`, else the draft, else the page as visitors see it. */
async function shownRevision(
  client: pg.PoolClient,
  key: PageKey,
  number: number | undefined,
): Promise<Revision | null> {
  if (number !== undefined) return getRevision(client, key, number);
  return (await getDraft(client, key)) ?? (await currentRevision(client, key));
}

export async function readCanvas(
  client: pg.PoolClient,
  key: PageKey,
  asked: {
    number?: number | undefined;
    season?: string | undefined;
    state?: HomeState | undefined;
    prepares?: ((season: string) => boolean) | undefined;
  },
): Promise<Canvas> {
  const revision = await shownRevision(client, key, asked.number);
  const blocks = revision?.blocks ?? [];
  const inHand = await seasonInHand(client, asked.season, asked.prepares);
  const season =
    inHand === undefined
      ? null
      : await asVisitorsSee(client, inHand, key === 'home' ? asked.state : undefined);
  const images = new Map<string, PublicImage>();
  const ids = new Set(assetsOf(blocks));
  const hero = season?.hero ?? null;
  if (hero !== null) ids.add(hero.asset);
  for (const id of ids) {
    const asset = await getAsset(client, id);
    const image = asset === null ? null : imageOf(asset);
    if (image === null) continue;
    images.set(id.toLowerCase(), image);
    images.set(id, image);
  }
  const regions = key === 'home' ? await listRegions(client) : [];
  return {
    revision,
    blocks,
    images,
    season,
    regions: regions.map(({ key: region, name, countries }) => ({
      key: region,
      name,
      countries: [...countries],
    })),
  };
}
