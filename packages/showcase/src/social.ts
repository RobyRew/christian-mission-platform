/**
 * The sync of the organisation's own social posts (docs/slices/P2-09.md; PUB-08, A-27, I-07): a reader of a
 * provider gives the posts since the last one kept; each is kept in `social_post`, its picture as a local
 * copy in the private store (an upload, which the image pipeline processes) and an unpublished gallery item
 * of its source, which staff publish as they publish an upload.
 *
 * The reader is a typed function. Until the organisation's token exists (I-07) the worker runs with
 * `noSocialPosts`, which returns nothing: no request leaves the platform.
 */
import { type Context, withContext } from '@platform/db/context';
import { type MediaClient, refuseInTransaction } from '@platform/media/assets';
import { acceptUpload } from '@platform/media/upload';
import type { BlobStore } from '@platform/media/store';

import { rowsOf } from './testimonials.ts';

/** The networks a post comes from. */
export const PROVIDERS = ['instagram', 'facebook'] as const;
export type Provider = (typeof PROVIDERS)[number];

/** One post as a reader gives it, its picture's bytes already fetched by the reader. */
export interface SocialPostInput {
  provider: Provider;
  /** The provider's id of the post: letters, digits and `_ . : -`, at most 100. */
  externalId: string;
  /** The post's own address at the provider (`https://` only), or none. */
  permalink: string | null;
  caption: string | null;
  likeCount: number | null;
  commentCount: number | null;
  postedAt: Date;
  /** The picture, or none for a post without one (which is kept, and not shown). */
  image: Uint8Array | null;
}

/** A reader of the organisation's posts posted after `since` (all it has when `since` is null). */
export type SocialReader = (since: Date | null) => Promise<readonly SocialPostInput[]>;

/** The stand-in reader until a token exists (I-07): it asks nobody and returns nothing. */
export const noSocialPosts: SocialReader = () => Promise.resolve([]);

/** The system context the job runs under, whose policies 0040_showcase.sql names. */
export const SOCIAL_SYNC_CONTEXT: Context = { system: 'social-sync' };

const EXTERNAL_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const CAPTION_MOST = 2200;

/** True for a code point the table's check refuses in a caption: a control character but the line feed. */
function isRefused(code: number): boolean {
  return (code <= 0x1f && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
}

/**
 * A post's caption as the table holds it: control characters but the line feed dropped, at most 2,200 code
 * points (the database's count), trimmed.
 */
function captionOf(caption: string | null): string | null {
  if (caption === null) return null;
  let kept = '';
  let count = 0;
  for (const char of caption) {
    if (isRefused(char.codePointAt(0) ?? 0)) continue;
    if (count === CAPTION_MOST) break;
    kept += char;
    count += 1;
  }
  const trimmed = kept.trim();
  return trimmed === '' ? null : trimmed;
}

function countOf(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647
    ? value
    : null;
}

function linkOf(value: string | null): string | null {
  return value !== null && value.length <= 500 && /^https:\/\/\S+$/.test(value) ? value : null;
}

export interface SyncResult {
  /** Posts read from the reader. */
  read: number;
  /** Posts kept for the first time, and posts whose caption or counts were brought up to date. */
  added: number;
  updated: number;
  /** Pictures kept as local copies, each with its gallery item. */
  pictures: number;
  /** Posts passed over: an id out of form, or a picture the media store refused. */
  skipped: number;
}

/**
 * One run of the sync on `client`, a connection outside any transaction: the reader is asked for what is
 * newer than the newest post kept; each post is written in a transaction of its own under `social-sync`,
 * and its picture, the first time, stored by `acceptUpload` (which opens its own) and given its gallery
 * item. A post already kept gets its caption and counts again. A picture the store refuses is skipped and
 * counted; the next run does not try it again, since the post is then kept.
 */
export async function syncSocialPosts(options: {
  client: MediaClient;
  store: BlobStore;
  reader: SocialReader;
}): Promise<SyncResult> {
  const { client, store, reader } = options;
  await refuseInTransaction(client, '');
  const since = await withContext(client, SOCIAL_SYNC_CONTEXT, async (inner) => {
    const row = rowsOf<{ newest: Date | null }>(
      await inner.query(`select max(posted_at) as newest from social_post`),
    )[0];
    return row?.newest ?? null;
  });
  const posts = await reader(since);
  const result: SyncResult = { read: posts.length, added: 0, updated: 0, pictures: 0, skipped: 0 };
  for (const post of posts) {
    if (!EXTERNAL_ID.test(post.externalId) || Number.isNaN(post.postedAt.getTime())) {
      result.skipped += 1;
      continue;
    }
    const values = [
      post.provider,
      post.externalId,
      linkOf(post.permalink),
      captionOf(post.caption),
      countOf(post.likeCount),
      countOf(post.commentCount),
      post.postedAt,
    ];
    const kept = await withContext(client, SOCIAL_SYNC_CONTEXT, async (inner) => {
      const updated = rowsOf<{ id: string }>(
        await inner.query(
          `update social_post
              set permalink = $3, caption = $4, like_count = $5, comment_count = $6, fetched_at = now()
            where provider = $1 and external_id = $2
           returning id`,
          values.slice(0, 6),
        ),
      )[0];
      if (updated !== undefined) return { id: updated.id, added: false };
      const inserted = rowsOf<{ id: string }>(
        await inner.query(
          `insert into social_post (provider, external_id, permalink, caption, like_count, comment_count,
                                    posted_at)
           values ($1, $2, $3, $4, $5, $6, $7)
           returning id`,
          values,
        ),
      )[0];
      return inserted === undefined ? undefined : { id: inserted.id, added: true };
    });
    if (kept === undefined) continue;
    if (!kept.added) {
      result.updated += 1;
      continue;
    }
    result.added += 1;
    if (post.image === null) continue;
    let asset: string;
    try {
      asset = (await acceptUpload({ client, store, body: post.image, kinds: ['image'] })).id;
    } catch {
      result.skipped += 1;
      continue;
    }
    await withContext(client, SOCIAL_SYNC_CONTEXT, async (inner) => {
      await inner.query(`update social_post set image_asset_id = $2 where id = $1`, [
        kept.id,
        asset,
      ]);
      await inner.query(
        `insert into gallery_item (source, social_post_id, asset_id) values ($1, $2, $3)`,
        [post.provider, kept.id, asset],
      );
    });
    result.pictures += 1;
  }
  return result;
}
