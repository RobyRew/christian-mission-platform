/**
 * The pictures as staff keep them (docs/slices/P2-09.md; PUB-08; docs/slices/P1-23.md, step E4), one library for the
 * site and the seasons: the list, one picture and where it is used, adding the row of an upload, and saving its words,
 * its season and the consent of who is seen on it. Every function takes a connection inside a transaction its
 * caller opened under a context that holds `content.manage` for the organisation. Publishing, withdrawing
 * and deleting, which move a picture between the stores, are in pictures.ts. Raw SQL with bound values only.
 */
import { normalId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, ShowcaseError } from './errors.ts';
import { type GalleryValues, isSource, LANGUAGES, type Source, type Words } from './input.ts';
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
  /** When somebody of the staff said that whoever can be recognised agreed; `null` when nobody did. */
  consentAt: Date | null;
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
  consent_recorded_at: Date | null;
  published_at: Date | null;
  version: number;
  created_at: Date;
}

const SELECT = `
  select g.id, g.source, g.asset_id, a.state as asset_state, a.visibility as asset_visibility, a.width,
         a.height, g.alt, g.caption, g.season_id, s.name as season_name, s.state as season_state,
         g.social_post_id, p.permalink, p.caption as post_caption, p.like_count, p.comment_count,
         g.consent_recorded_at, g.published_at, g.version, g.created_at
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
    consentAt: row.consent_recorded_at,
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

/**
 * Which pictures a list shows: the uploads that are not on the site, what is on the site, and those of the
 * organisation's own accounts, which the job `social-sync` adds and which are mostly left there.
 */
export const GALLERY_VIEWS = ['waiting', 'published', 'accounts'] as const;
export type GalleryView = (typeof GALLERY_VIEWS)[number];

export function isGalleryView(value: unknown): value is GalleryView {
  return typeof value === 'string' && (GALLERY_VIEWS as readonly string[]).includes(value);
}

/** What each view asks of a row `g`. */
const IN_VIEW: Readonly<Record<GalleryView, string>> = {
  waiting: `g.published_at is null and g.source = 'upload'`,
  published: 'g.published_at is not null',
  accounts: `g.source <> 'upload'`,
};

/** How many pictures each view has. */
export async function countGallery(client: Queryable): Promise<Record<GalleryView, number>> {
  const row = rowsOf<Record<GalleryView, number>>(
    await client.query(
      `select ${GALLERY_VIEWS.map(
        (view) => `count(*) filter (where ${IN_VIEW[view]})::integer as ${view}`,
      ).join(', ')}
         from gallery_item g`,
    ),
  )[0];
  return row ?? { waiting: 0, published: 0, accounts: 0 };
}

/**
 * The pictures of a view, newest first: by publication, else by when they were added. One record of the
 * read (class C2: a picture shows people).
 */
export async function listGallery(client: Queryable, view: GalleryView): Promise<GalleryItem[]> {
  const rows = rowsOf<Row>(
    await client.query(
      `${SELECT} where ${IN_VIEW[view]}
        order by coalesce(g.published_at, g.created_at) desc, g.id limit 500`,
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

/** One place a picture stands in: a page of the site, the page of a season, or the pictures a season gives to share. */
export type PictureUse =
  { kind: 'page'; page: string } | { kind: 'hero' | 'season'; season: string; name: Words };

/** Where a picture is used (`picture_uses` of 0108), the pages first. */
export async function pictureUses(client: Queryable, asset: string): Promise<PictureUse[]> {
  const rows = rowsOf<{
    kind: string;
    page: string | null;
    season: string | null;
    name: Words | null;
  }>(
    await client.query(
      `select kind, page, season, name from picture_uses(array[$1]::uuid[])
        order by kind = 'page' desc, page, name ->> 'en' desc, kind`,
      [asset],
    ),
  );
  return rows.flatMap(({ kind, page, season, name }): PictureUse[] => {
    if (kind === 'page' && page !== null) return [{ kind, page }];
    if ((kind === 'hero' || kind === 'season') && season !== null) {
      return [{ kind, season, name: name ?? {} }];
    }
    return [];
  });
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

interface LockedItem {
  asset: string;
  published: boolean;
  alt: Words | null;
  caption: Words | null;
  season: string | null;
  consented: boolean;
}

/** Locks the row read at `expected`: `not_found` when there is none, `stale` on another version. */
export async function lockGalleryItem(
  client: Queryable,
  id: string,
  expected: number,
): Promise<LockedItem> {
  const row = rowsOf<{
    asset_id: string;
    published_at: Date | null;
    version: number;
    alt: Words | null;
    caption: Words | null;
    season_id: string | null;
    consent_recorded_at: Date | null;
  }>(
    await client.query(
      `select asset_id, published_at, version, alt, caption, season_id, consent_recorded_at
         from gallery_item where id = $1 for update`,
      [id],
    ),
  )[0];
  if (row === undefined) throw new ShowcaseError('not_found');
  if (row.version !== expected) throw new ShowcaseError('stale');
  return {
    asset: row.asset_id,
    published: row.published_at !== null,
    alt: row.alt,
    caption: row.caption,
    season: row.season_id,
    consented: row.consent_recorded_at !== null,
  };
}

const sameWords = (one: Words | null, other: Words | null): boolean =>
  LANGUAGES.every((language) => one?.[language] === other?.[language]);

/** What is changed of a picture; a part left out stays as it is. */
export interface GalleryChange extends Partial<GalleryValues> {
  /** Whether whoever can be recognised agreed. The database writes when it was said, and by whom. */
  consent?: boolean | undefined;
}

/**
 * Saves a picture's alternative text, caption, season and consent, and gives the version it has then: a published one
 * keeps an alternative text and its consent. What is the same already writes nothing, so that publishing a picture
 * that was not touched records the publication alone.
 */
export async function saveGalleryItem(
  client: Queryable,
  options: { id: string; expected: number; values: GalleryChange },
): Promise<number> {
  const { id, expected, values } = options;
  return refusing(async () => {
    const row = await lockGalleryItem(client, id, expected);
    const alt = values.alt === undefined ? row.alt : values.alt;
    const caption = values.caption === undefined ? row.caption : values.caption;
    const season = values.season === undefined ? row.season : values.season;
    const consent = values.consent ?? row.consented;
    const changed = [
      ...(sameWords(alt, row.alt) ? [] : ['alt']),
      ...(sameWords(caption, row.caption) ? [] : ['caption']),
      ...(season === row.season ? [] : ['season_id']),
      ...(consent === row.consented ? [] : ['consent_recorded_at']),
    ];
    if (changed.length === 0) return expected;
    await client.query(
      `update gallery_item
          set alt = $3::jsonb, caption = $4::jsonb, season_id = $5,
              consent_recorded_at = case when $6 then coalesce(consent_recorded_at, clock_timestamp()) end,
              version = version + 1
        where id = $1 and version = $2`,
      [
        id,
        expected,
        alt === null ? null : JSON.stringify(alt),
        caption === null ? null : JSON.stringify(caption),
        season,
        consent,
      ],
    );
    await recordChange(client, {
      action: 'gallery_item.update',
      entity: 'gallery_item',
      entityId: id,
      fields: changed,
    });
    return expected + 1;
  });
}
