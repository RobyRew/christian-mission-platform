/**
 * What the public site reads of testimonials and the gallery (docs/slices/P2-09.md; PUB-07, PUB-08), through
 * the views `testimonial_public` and `gallery_item_public` the role `web_ro` may read, and the pictures
 * through `media_public` (`readPublicImages`). Newest published first, 24 to a page; a page out of form or
 * out of range is read as the first, never refused. No context: the views give published rows only.
 */
import { type PublicImage, readPublicImages } from '@platform/content/public';
import type { Queryable } from '@platform/content/store';

import { isSource, type Source, type Words } from './input.ts';

/** How many cards or tiles a page holds. */
export const PAGE_SIZE = 24;

function rowsOf<R>(result: { rows: unknown[] }): R[] {
  return result.rows as R[];
}

/** The season a published row names, while it is out of draft; `archived` marks a past season. */
export interface PublicSeasonName {
  slug: string;
  name: Words;
  archived: boolean;
}

export interface PublicTestimonial {
  id: string;
  name: string;
  quote: Words;
  place: Words | null;
  photo: PublicImage | null;
  season: PublicSeasonName | null;
}

export interface PublicGalleryItem {
  id: string;
  source: Source;
  image: PublicImage;
  alt: Words | null;
  caption: Words | null;
  /** A synced post's own caption and counts, when the provider gave them. */
  postCaption: string | null;
  permalink: string | null;
  likes: number | null;
  comments: number | null;
  season: PublicSeasonName | null;
}

/** One page of a list, the page it is, and how many pages there are. */
export interface PublicPage<T> {
  items: T[];
  page: number;
  pages: number;
  total: number;
}

/** The page a `?page=` asks for: a whole number from 1, else the first. */
export function pageOf(value: string | null): number {
  if (value === null || !/^[1-9][0-9]{0,4}$/.test(value)) return 1;
  return Number(value);
}

function seasonOf(row: {
  season_slug: string | null;
  season_name: Words | null;
  season_archived: boolean | null;
}): PublicSeasonName | null {
  return row.season_slug === null || row.season_name === null
    ? null
    : { slug: row.season_slug, name: row.season_name, archived: row.season_archived === true };
}

/** The pages there are for `total` rows, at least one; and `page` brought into them (the first otherwise). */
function within(total: number, page: number): { page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return { page: page > pages ? 1 : page, pages };
}

interface TestimonialRow {
  id: string;
  name: string;
  quote: Words;
  place: Words | null;
  photo_asset_id: string | null;
  season_slug: string | null;
  season_name: Words | null;
  season_archived: boolean | null;
}

/** One page of the published testimonials, newest first, each with its portrait while it is public. */
export async function readPublicTestimonials(
  client: Queryable,
  asked: number,
): Promise<PublicPage<PublicTestimonial>> {
  const counted = rowsOf<{ total: number }>(
    await client.query(`select count(*)::int as total from testimonial_public`),
  )[0];
  const total = counted?.total ?? 0;
  const { page, pages } = within(total, asked);
  const rows = rowsOf<TestimonialRow>(
    await client.query(
      `select id, name, quote, place, photo_asset_id, season_slug, season_name, season_archived
         from testimonial_public
        order by published_at desc, id
        limit $1 offset $2`,
      [PAGE_SIZE, (page - 1) * PAGE_SIZE],
    ),
  );
  const images = await readPublicImages(
    client,
    rows.flatMap((row) => (row.photo_asset_id === null ? [] : [row.photo_asset_id])),
  );
  const items = rows.map((row) => ({
    id: row.id,
    name: row.name,
    quote: row.quote,
    place: row.place,
    photo:
      row.photo_asset_id === null ? null : (images.get(row.photo_asset_id.toLowerCase()) ?? null),
    season: seasonOf(row),
  }));
  return { items, page, pages, total };
}

interface GalleryRow {
  id: string;
  source: string;
  asset_id: string;
  alt: Words | null;
  caption: Words | null;
  post_caption: string | null;
  permalink: string | null;
  like_count: number | null;
  comment_count: number | null;
  season_slug: string | null;
  season_name: Words | null;
  season_archived: boolean | null;
}

const GALLERY_COLUMNS = `id, source, asset_id, alt, caption, post_caption, permalink, like_count,
  comment_count, season_slug, season_name, season_archived`;

async function galleryItems(client: Queryable, rows: GalleryRow[]): Promise<PublicGalleryItem[]> {
  const images = await readPublicImages(
    client,
    rows.map((row) => row.asset_id),
  );
  return rows.flatMap((row) => {
    const image = images.get(row.asset_id.toLowerCase());
    if (image === undefined) return [];
    return [
      {
        id: row.id,
        source: isSource(row.source) ? row.source : 'upload',
        image,
        alt: row.alt,
        caption: row.caption,
        postCaption: row.post_caption,
        permalink: row.permalink,
        likes: row.like_count,
        comments: row.comment_count,
        season: seasonOf(row),
      },
    ];
  });
}

/** The filter of the gallery (PUB-08): every source, the organisation's own pictures, or one network. */
export const GALLERY_FILTERS = ['all', 'upload', 'instagram', 'facebook'] as const;
export type GalleryFilter = (typeof GALLERY_FILTERS)[number];

/** The filter a `?source=` asks for; anything else is `all`. */
export function filterOf(value: string | null): GalleryFilter {
  return GALLERY_FILTERS.find((filter) => filter === value) ?? 'all';
}

/** One page of the published pictures of a filter, newest first, and how many each source holds. */
export async function readPublicGallery(
  client: Queryable,
  options: { filter: GalleryFilter; page: number },
): Promise<PublicPage<PublicGalleryItem> & { counts: Record<Source, number> }> {
  const counts: Record<Source, number> = { upload: 0, instagram: 0, facebook: 0 };
  for (const row of rowsOf<{ source: string; total: number }>(
    await client.query(
      `select source, count(*)::int as total from gallery_item_public group by source`,
    ),
  )) {
    if (isSource(row.source)) counts[row.source] = row.total;
  }
  const { filter } = options;
  const total =
    filter === 'all' ? counts.upload + counts.instagram + counts.facebook : counts[filter];
  const { page, pages } = within(total, options.page);
  const rows = rowsOf<GalleryRow>(
    await client.query(
      `select ${GALLERY_COLUMNS} from gallery_item_public
        where $1::text = 'all' or source = $1::text
        order by published_at desc, id
        limit $2 offset $3`,
      [filter, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    ),
  );
  return { items: await galleryItems(client, rows), page, pages, total, counts };
}

/** A published picture with the ones before and after it in the gallery's order; `null` for none. */
export interface PublicGalleryView {
  item: PublicGalleryItem;
  previous: string | null;
  next: string | null;
}

/** One published picture by its id in normal form, with its neighbours; `null` when there is none. */
export async function readPublicGalleryItem(
  client: Queryable,
  id: string,
): Promise<PublicGalleryView | null> {
  const rows = rowsOf<GalleryRow & { previous: string | null; next: string | null }>(
    await client.query(
      `select * from (
         select ${GALLERY_COLUMNS},
                lag(id) over (order by published_at desc, id) as previous,
                lead(id) over (order by published_at desc, id) as next
           from gallery_item_public
       ) ordered
       where id = $1`,
      [id],
    ),
  );
  const row = rows[0];
  if (row === undefined) return null;
  const [item] = await galleryItems(client, [row]);
  return item === undefined ? null : { item, previous: row.previous, next: row.next };
}
