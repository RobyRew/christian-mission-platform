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

/** A season's slug as the season table checks it; anything else in `?season=` is read as every season. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The season a `?season=` asks for, or null for every one. */
export function seasonAsked(value: string | null): string | null {
  return value !== null && value.length <= 60 && SLUG.test(value) ? value : null;
}

/** Which of the pictures are read: those of a source, and of a season when one is named. */
export interface GalleryChoice {
  filter: GalleryFilter;
  /** The season's slug; null or left out for every season. */
  season?: string | null;
}

/** The rows of a choice, `$1` the source and `$2` the season. */
const CHOSEN = `($1::text = 'all' or source = $1::text) and ($2::text is null or season_slug = $2::text)`;

/** A season the gallery has pictures of. */
export interface GallerySeason extends PublicSeasonName {
  pictures: number;
}

/**
 * One page of the published pictures of a choice, newest first; how many each source holds, and the seasons
 * that have pictures, the one published last first. A season no picture carries is read as every season.
 */
export async function readPublicGallery(
  client: Queryable,
  options: GalleryChoice & { page: number },
): Promise<
  PublicPage<PublicGalleryItem> & {
    counts: Record<Source, number>;
    seasons: GallerySeason[];
    season: string | null;
  }
> {
  const counts: Record<Source, number> = { upload: 0, instagram: 0, facebook: 0 };
  for (const row of rowsOf<{ source: string; total: number }>(
    await client.query(
      `select source, count(*)::int as total from gallery_item_public group by source`,
    ),
  )) {
    if (isSource(row.source)) counts[row.source] = row.total;
  }
  const seasons = rowsOf<{ slug: string; name: Words; archived: boolean; pictures: number }>(
    await client.query(
      `select season_slug as slug, season_name as name, season_archived as archived,
              count(*)::int as pictures
         from gallery_item_public
        where season_slug is not null
        group by season_slug, season_name, season_archived
        order by max(published_at) desc, season_slug`,
    ),
  );
  const { filter } = options;
  const season = seasons.find((one) => one.slug === options.season)?.slug ?? null;
  const counted = rowsOf<{ total: number }>(
    await client.query(`select count(*)::int as total from gallery_item_public where ${CHOSEN}`, [
      filter,
      season,
    ]),
  )[0];
  const total = counted?.total ?? 0;
  const { page, pages } = within(total, options.page);
  const rows = rowsOf<GalleryRow>(
    await client.query(
      `select ${GALLERY_COLUMNS} from gallery_item_public
        where ${CHOSEN}
        order by published_at desc, id
        limit $3 offset $4`,
      [filter, season, PAGE_SIZE, (page - 1) * PAGE_SIZE],
    ),
  );
  return { items: await galleryItems(client, rows), page, pages, total, counts, seasons, season };
}

/**
 * A published picture with the ones before and after it in the order of the choice it was opened from, and the
 * page of that choice it stands on.
 */
export interface PublicGalleryView {
  item: PublicGalleryItem;
  previous: string | null;
  next: string | null;
  page: number;
  /** Whether the picture is of the choice asked for; when it is not, its place is among all of them. */
  chosen: boolean;
}

/**
 * One published picture by its id in normal form, with its neighbours; `null` when there is none. A choice the
 * picture is not of, as an edited address can name, is read as every picture.
 */
export async function readPublicGalleryItem(
  client: Queryable,
  id: string,
  choice: GalleryChoice = { filter: 'all' },
): Promise<PublicGalleryView | null> {
  const place = async (asked: GalleryChoice) =>
    rowsOf<GalleryRow & { previous: string | null; next: string | null; place: number }>(
      await client.query(
        `select * from (
           select ${GALLERY_COLUMNS},
                  lag(id) over ordered as previous,
                  lead(id) over ordered as next,
                  (row_number() over ordered)::int as place
             from gallery_item_public
            where ${CHOSEN}
           window ordered as (order by published_at desc, id)
         ) placed
         where id = $3`,
        [asked.filter, asked.season ?? null, id],
      ),
    )[0];
  const every = choice.filter === 'all' && (choice.season ?? null) === null;
  const among = every ? undefined : await place(choice);
  const row = among ?? (await place({ filter: 'all' }));
  if (row === undefined) return null;
  const [item] = await galleryItems(client, [row]);
  if (item === undefined) return null;
  return {
    item,
    previous: row.previous,
    next: row.next,
    page: Math.ceil(row.place / PAGE_SIZE),
    chosen: every || among !== undefined,
  };
}
