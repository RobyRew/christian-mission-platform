/**
 * The gallery as staff keep it (docs/slices/P2-09.md; PUB-08): the list, one picture, adding the row of an
 * upload, and saving its words and season. Every function takes a connection inside a transaction its
 * caller opened under a context that holds `content.manage` for the organisation. Publishing, withdrawing
 * and deleting, which move a picture between the stores, are in pictures.ts. Raw SQL with bound values only.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, ShowcaseError } from './errors.ts';
import { type GalleryValues, isSource, type Source, type Words } from './input.ts';
import { rowsOf, type SeasonChoice } from './testimonials.ts';

export interface GalleryItem {
  id: string;
  source: Source;
  asset: {
    id: string;
    state: string;
    visibility: string;
    width: number | null;
    height: number | null;
  };
  alt: Words | null;
  caption: Words | null;
  season: SeasonChoice | null;
  /** Of a synced post: its link, caption and counts as the provider gave them. */
  post: {
    permalink: string | null;
    caption: string | null;
    likes: number | null;
    comments: number | null;
  } | null;
  publishedAt: Date | null;
  version: number;
  createdAt: Date;
}

interface Row {
  id: string;
  source: string;
  asset_id: string;
  asset_state: string;
  asset_visibility: string;
  width: number | null;
  height: number | null;
  alt: Words | null;
  caption: Words | null;
  season_id: string | null;
  season_name: Words | null;
  season_state: string | null;
  social_post_id: string | null;
  permalink: string | null;
  post_caption: string | null;
  like_count: number | null;
  comment_count: number | null;
  published_at: Date | null;
  version: number;
  created_at: Date;
}

const SELECT = `
  select g.id, g.source, g.asset_id, a.state as asset_state, a.visibility as asset_visibility, a.width,
         a.height, g.alt, g.caption, g.season_id, s.name as season_name, s.state as season_state,
         g.social_post_id, p.permalink, p.caption as post_caption, p.like_count, p.comment_count,
         g.published_at, g.version, g.created_at
    from gallery_item g
    join media_asset a on a.id = g.asset_id
    left join season s on s.id = g.season_id
    left join social_post p on p.id = g.social_post_id`;

function itemOf(row: Row): GalleryItem {
  return {
    id: row.id,
    source: isSource(row.source) ? row.source : 'upload',
    asset: {
      id: row.asset_id,
      state: row.asset_state,
      visibility: row.asset_visibility,
      width: row.width,
      height: row.height,
    },
    alt: row.alt,
    caption: row.caption,
    season:
      row.season_id === null
        ? null
        : { id: row.season_id, name: row.season_name ?? {}, state: row.season_state ?? '' },
    post:
      row.social_post_id === null
        ? null
        : {
            permalink: row.permalink,
            caption: row.post_caption,
            likes: row.like_count,
            comments: row.comment_count,
          },
    publishedAt: row.published_at,
    version: row.version,
    createdAt: row.created_at,
  };
}

/** The id in normal form, or `not_found` before any query. */
export function galleryId(value: unknown): string {
  const id = typeof value === 'string' ? normalId(value) : undefined;
  if (id === undefined) throw new ShowcaseError('not_found');
  return id;
}

/** Which pictures a list shows: those waiting (not published), the published, or all. */
export const GALLERY_VIEWS = ['all', 'waiting', 'published'] as const;
export type GalleryView = (typeof GALLERY_VIEWS)[number];

export function isGalleryView(value: unknown): value is GalleryView {
  return typeof value === 'string' && (GALLERY_VIEWS as readonly string[]).includes(value);
}

/**
 * The pictures of a view, newest first: by publication, else by when they were added. One record of the
 * read (class C2: a picture shows people).
 */
export async function listGallery(client: Queryable, view: GalleryView): Promise<GalleryItem[]> {
  const where =
    view === 'waiting'
      ? 'where g.published_at is null'
      : view === 'published'
        ? 'where g.published_at is not null'
        : '';
  const rows = rowsOf<Row>(
    await client.query(
      `${SELECT} ${where} order by coalesce(g.published_at, g.created_at) desc, g.id limit 500`,
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'gallery_item',
    filter: { view },
    rowCount: rows.length,
  });
  return rows.map(itemOf);
}

/** One picture, recorded as read; `not_found` when there is none. */
export async function getGalleryItem(client: Queryable, id: string): Promise<GalleryItem> {
  const row = rowsOf<Row>(await client.query(`${SELECT} where g.id = $1`, [id]))[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  await recordAccess(client, {
    kind: 'read',
    subject: 'gallery_item',
    filter: { id },
    rowCount: 1,
  });
  return itemOf(row);
}

/**
 * The asset of a picture, for its private copy; `null` when there is no such picture. A picture found is
 * recorded as read (class C2: a picture shows people): the panel's image route served it with no record
 * before.
 */
export async function galleryAsset(client: Queryable, id: string): Promise<string | null> {
  const row = rowsOf<{ asset_id: string }>(
    await client.query(`select asset_id from gallery_item where id = $1`, [id]),
  )[0];
  if (row === undefined) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'gallery_item_image',
    filter: { id },
    rowCount: 1,
  });
  return row.asset_id;
}

/** The seasons a picture may name, newest first. */
export async function gallerySeasons(client: Queryable): Promise<SeasonChoice[]> {
  return rowsOf<SeasonChoice>(
    await client.query(`select id, name, state from season order by starts_on desc, id`),
  );
}

/** Adds the row of an uploaded picture, not published, and gives its id. */
export async function addGalleryItem(client: Queryable, asset: string): Promise<string> {
  return refusing(async () => {
    const row = rowsOf<{ id: string }>(
      await client.query(`insert into gallery_item (asset_id) values ($1) returning id`, [asset]),
    )[0];
    if (row === undefined) throw new ShowcaseError('not_found');
    await recordChange(client, {
      action: 'gallery_item.create',
      entity: 'gallery_item',
      entityId: row.id,
      fields: ['asset_id'],
    });
    return row.id;
  });
}

/** Locks the row read at `expected`: `not_found` when there is none, `stale` on another version. */
export async function lockGalleryItem(
  client: Queryable,
  id: string,
  expected: number,
): Promise<{ asset: string; published: boolean; alt: Words | null }> {
  const row = rowsOf<{
    asset_id: string;
    published_at: Date | null;
    version: number;
    alt: Words | null;
  }>(
    await client.query(
      `select asset_id, published_at, version, alt from gallery_item where id = $1 for update`,
      [id],
    ),
  )[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  if (row.version !== expected) throw new ShowcaseError('stale');
  return { asset: row.asset_id, published: row.published_at !== null, alt: row.alt };
}

/** Saves a picture's alternative text, caption and season; a published one keeps an alternative text. */
export async function saveGalleryItem(
  client: Queryable,
  options: { id: string; expected: number; values: GalleryValues },
): Promise<void> {
  const { id, expected, values } = options;
  await refusing(async () => {
    await lockGalleryItem(client, id, expected);
    await client.query(
      `update gallery_item
          set alt = $3::jsonb, caption = $4::jsonb, season_id = $5, version = version + 1
        where id = $1 and version = $2`,
      [
        id,
        expected,
        values.alt === null ? null : JSON.stringify(values.alt),
        values.caption === null ? null : JSON.stringify(values.caption),
        values.season,
      ],
    );
    await recordChange(client, {
      action: 'gallery_item.update',
      entity: 'gallery_item',
      entityId: id,
      fields: ['alt', 'caption', 'season_id'],
    });
  });
}
