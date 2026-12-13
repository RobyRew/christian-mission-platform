/**
 * What the preview of a page reads (docs/slices/P1-04.md, part 2, ruling 34), inside the page's
 * transaction: the revision asked for, the pictures its blocks use as the components take them, and the
 * values of the season's variables as the public site resolves them now.
 *
 * - The revision: `draft` reads the draft as `getDraft` does (in `draft` mode, so a field still blank is
 *   left out by its component as the site would leave it out); a number reads that revision as
 *   `getRevision` does (a published one block by block, as the site reads it). Either names the blocks it
 *   left out in `leftOut`.
 * - The pictures: each image of the blocks that is ready, with its variants named by the private route of
 *   ruling 35 (`pageFilePath`), so that `Blocks.astro` draws them with `src` as given. An image that is
 *   pending or failed is not in the map and is not drawn, as a picture the site cannot serve is not.
 * - The values: the featured season's facts through `factsOf` and `pageValues`, as the site's pages give
 *   them to `Blocks.astro` (apps/web/src/content-page.ts); without a featured season there are none, and a
 *   text holding a variable is left out as it would be on the site. `app` reads the season's tables, not
 *   the views of `web`, which its role may not read.
 * - The apply address: `app`'s own apply path of the featured season while it takes applications, as the
 *   site's frame gives it (apps/web/src/site-actions.ts); none in any other state.
 */
import { assetsOf, type Block, type PageKey } from '@platform/content/blocks';
import type { PublicImage } from '@platform/content/public';
import { currentRevision, getDraft, getRevision, type Revision } from '@platform/content/store';
import { pageValues, type Values } from '@platform/content/values';
import { applyPath } from '@platform/core/identity';
import type { Locale } from '@platform/i18n';
import { getAsset, type MediaAsset } from '@platform/media/assets';
import { factsOf } from '@platform/season/public';
import { listCosts, listSeasons, type Season } from '@platform/season/store';
import type pg from 'pg';

import { pageFilePath } from './paths.ts';

/** The revision a preview names: the draft, or a number. */
export type PreviewRevision = 'draft' | number;

/**
 * `?revision=` as the preview takes it: `draft`, or a whole number from 1 that a revision's number may be;
 * `undefined` for anything else, which the page answers 404.
 */
export function previewRevisionOf(value: string | null): PreviewRevision | undefined {
  if (value === 'draft') return 'draft';
  if (value === null || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const number = Number(value);
  return number <= 2_147_483_647 ? number : undefined;
}

/**
 * The revision a preview opened without `?revision=` shows, as the tab "Preview" of a page opens it
 * (docs/slices/P1-18.md): the draft when the page has one, its current revision otherwise; nothing for a
 * page with neither, which the page answers 404. A `?revision=` given but out of form stays 404
 * (`previewRevisionOf`).
 */
export async function defaultRevisionOf(
  client: pg.PoolClient,
  key: PageKey,
): Promise<PreviewRevision | undefined> {
  if ((await getDraft(client, key)) !== null) return 'draft';
  const current = await currentRevision(client, key);
  return current === null ? undefined : current.number;
}

/** What the preview draws. */
export interface Preview {
  revision: Revision;
  images: Map<string, PublicImage>;
  values: Values;
  apply: string | undefined;
}

/**
 * A ready image as `Picture.astro` takes it, each variant named by its address on the private route; `null`
 * for an asset that is no ready image with its size and a variant.
 */
export function previewImage(asset: MediaAsset): PublicImage | null {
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

/** The ready images of the blocks, by asset id in lower case, as the blocks write it. */
async function imagesOf(
  client: pg.PoolClient,
  blocks: readonly Block[],
): Promise<Map<string, PublicImage>> {
  const images = new Map<string, PublicImage>();
  for (const id of assetsOf(blocks)) {
    const asset = await getAsset(client, id);
    const image = asset === null ? null : previewImage(asset);
    if (image !== null) images.set(id.toLowerCase(), image);
  }
  return images;
}

/** The apply address of the featured season while it takes applications. */
function applyOf(season: Season | undefined): string | undefined {
  if (season?.state !== 'registration_open') return undefined;
  try {
    return applyPath(season.slug);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/** The values of the featured season's variables in `locale`, and its apply address. */
async function seasonOf(
  client: pg.PoolClient,
  locale: Locale,
): Promise<{ values: Values; apply: string | undefined }> {
  const featured = (await listSeasons(client)).find((season) => season.featured);
  if (featured === undefined) return { values: new Map(), apply: undefined };
  const costs = await listCosts(client, featured.id);
  const facts = factsOf({
    ...featured,
    words: null,
    costs: costs.map(({ region, regionName, amountMinor, currency, note }) => ({
      region,
      regionName,
      amountMinor,
      currency,
      note,
    })),
  });
  return { values: pageValues(facts, locale), apply: applyOf(featured) };
}

/** The preview of the revision `revision` of `key` in `locale`, or `null` when there is no such revision. */
export async function readPreview(
  client: pg.PoolClient,
  key: PageKey,
  revision: PreviewRevision,
  locale: Locale,
): Promise<Preview | null> {
  const read =
    revision === 'draft' ? await getDraft(client, key) : await getRevision(client, key, revision);
  if (read === null) return null;
  const images = await imagesOf(client, read.blocks);
  const { values, apply } = await seasonOf(client, locale);
  return { revision: read, images, values, apply };
}
