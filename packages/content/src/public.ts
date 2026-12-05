/**
 * What the public site reads of a page (docs/slices/P1-04.md, decisions 16 and 18): the blocks of its
 * current published revision, through the view `page_public`, and the published pictures they use, through
 * the view `media_public`. It reads nothing else: no table, no draft, no history, no author. `web` calls it
 * on a connection of the role `web_ro`, which may read those two views and nothing of the tables.
 *
 * Each stored block is parsed on its own: one that no longer passes (the library changed since it was
 * published) is left out and named in `skipped` by its key and type, never by a text, for `web` to log.
 *
 * `readPublicImages` is the reading of `media_public` on its own, for a page that shows a picture no block
 * names: the home page reads the featured season's hero through it (docs/slices/P1-06.md, decision 16).
 */
import { type VariantFormat } from '@platform/media/variants';

import { assetsOf, parseStoredBlock, storedBlockName, type Block, type PageKey } from './blocks.ts';
import { isPageKey, type Queryable } from './store.ts';

/** A published copy of an image: one width in one format, served at `/files/<name>`. */
export interface PublicVariant {
  format: VariantFormat;
  width: number;
  height: number;
  /** The name of the copy in the public store. */
  name: string;
  /**
   * The size of the copy's file, as the media worker recorded it (P-73); `null` for a stored variant that
   * gives none. The home page's phone poster keeps only the copies within its budget by it (decision 15).
   */
  bytes: number | null;
}

/** A published image as `media_public` gives it: the size of its source and its public copies. */
export interface PublicImage {
  id: string;
  width: number;
  height: number;
  variants: PublicVariant[];
}

export interface PublishedPage {
  key: PageKey;
  publishedAt: Date;
  blocks: Block[];
  /** The stored blocks left out because they fail `parseStoredBlock`, as `storedBlockName` names them. */
  skipped: { key: string; type: string }[];
  /** The published images the blocks use, by asset id as the blocks write it. */
  images: Map<string, PublicImage>;
}

interface PageRow {
  blocks: unknown;
  published_at: Date | string;
}

interface MediaRow {
  id: string;
  kind: string;
  width: number | null;
  height: number | null;
  variants: unknown;
}

function dateOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A stored size of a file: a whole number of bytes, zero or more. */
function sizeOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * The published copies of a stored `variants` column; one without a public name is not served. A size that
 * is missing or out of form leaves the copy served, with `bytes` null: a reader that needs the size passes
 * over such a copy.
 */
function publicVariants(value: unknown): PublicVariant[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (!isRecord(item)) return [];
    const { format, width, height } = item;
    const name = item['public_name'];
    if (
      (format !== 'avif' && format !== 'webp') ||
      typeof width !== 'number' ||
      typeof height !== 'number' ||
      typeof name !== 'string'
    ) {
      return [];
    }
    return [{ format, width, height, name, bytes: sizeOf(item['bytes']) }];
  });
}

/** An image of `media_public`, or `null` for a row that is no image, has no size or no copy. */
function imageOf(row: MediaRow): PublicImage | null {
  if (row.kind !== 'image' || row.width === null || row.height === null) return null;
  const variants = publicVariants(row.variants);
  if (variants.length === 0) return null;
  return { id: row.id.toLowerCase(), width: row.width, height: row.height, variants };
}

/** The form of an asset id as `media_public` answers to it: a UUID, in either case. */
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The published images of the assets `ids`, by id in lower case, as the block library writes the id of a
 * picture (`pictureSchema`) and as the database writes a UUID. An id that names no published image, no
 * image at all, or an image without a size or a public copy has no entry. An id out of the UUID form is
 * passed over before the query, which would otherwise refuse the whole list; with no id left, nothing is
 * sent.
 */
export async function readPublicImages(
  client: Queryable,
  ids: readonly string[],
): Promise<Map<string, PublicImage>> {
  const wanted = [...new Set(ids.filter((id) => ASSET_ID.test(id)).map((id) => id.toLowerCase()))];
  const images = new Map<string, PublicImage>();
  if (wanted.length === 0) return images;
  const media = await client.query(
    `select id, kind, width, height, variants from media_public where id = any($1::uuid[])`,
    [wanted],
  );
  const byId = new Map<string, PublicImage>();
  for (const row of media.rows) {
    const image = imageOf(row as MediaRow);
    if (image !== null) byId.set(image.id, image);
  }
  // In the order the ids were given, each once.
  for (const id of wanted) {
    const image = byId.get(id);
    if (image !== undefined) images.set(id, image);
  }
  return images;
}

/**
 * The current published revision of a page, or `null` when the page has none (a page with only a draft, a
 * page never opened, or a key outside the page keys, which is answered without a query).
 */
export async function readPublishedPage(
  client: Queryable,
  key: PageKey,
): Promise<PublishedPage | null> {
  if (!isPageKey(key)) return null;
  const page = await client.query('select blocks, published_at from page_public where key = $1', [
    key,
  ]);
  const [pageRow] = page.rows;
  if (pageRow === undefined) return null;
  const { blocks: stored, published_at: publishedAt } = pageRow as PageRow;

  const blocks: Block[] = [];
  const skipped: { key: string; type: string }[] = [];
  for (const value of Array.isArray(stored) ? (stored as unknown[]) : []) {
    const block = parseStoredBlock(value);
    if (block === null) skipped.push(storedBlockName(value));
    else blocks.push(block);
  }

  // The block library writes the id of a picture in lower case (`pictureSchema`), so the images are found
  // under the ids the blocks hold.
  const images = await readPublicImages(client, assetsOf(blocks));

  return { key, publishedAt: dateOf(publishedAt), blocks, skipped, images };
}
