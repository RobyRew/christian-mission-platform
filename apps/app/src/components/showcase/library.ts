/**
 * What the library of pictures draws (docs/slices/P2-09.md; docs/slices/P1-22.md, 3.8; docs/slices/P1-23.md, section
 * 4), read for each of its addresses: `/website/pictures`, `/website/pictures/<id>`, and the addresses under
 * `/admin/gallery` their forms post to, where a refused one is drawn again and a question is asked. One reading for a
 * drawing, in one transaction under `content.manage`: the pictures of a view, how many each view has, and for an open
 * one its seasons and where it is used.
 */
import type { Actor } from '@platform/core/access/authorize';
import {
  countGallery,
  galleryId,
  type GalleryItem,
  gallerySeasons,
  type GalleryView,
  getGalleryItem,
  isGalleryView,
  listGallery,
  type PictureUse,
  pictureUses,
} from '@platform/showcase/gallery';
import type { SeasonChoice } from '@platform/showcase/testimonials';

import { asStaff } from '../../staff.ts';
import type { Kept } from '../panel/question.ts';
import type { Values } from '../staff/form.ts';
import { CONTENT } from './load.ts';
import type { NamedWords } from './named.ts';
import { type Refusal, refusalOf } from './refusal.ts';

export interface OpenPicture {
  item: GalleryItem;
  seasons: SeasonChoice[];
  uses: PictureUse[];
}

export interface Library {
  view: GalleryView;
  counts: Record<GalleryView, number>;
  items: GalleryItem[];
  open: OpenPicture | undefined;
}

export type LibraryRead =
  | { library: Library; missing: false; refusal?: undefined }
  | { library?: undefined; missing: boolean; refusal?: Refusal | undefined };

/** What a post of these pages left to draw. */
export interface LibraryPost {
  refusal?: Refusal | undefined;
  /** What was typed in the form of a picture that was refused, or stands behind a question. */
  values?: Values | undefined;
  asked?: 'gallery.unpublish' | 'gallery.delete' | 'pictures.publish' | undefined;
  /** What the words of a picture name, asked about before visitors read them, with the post as its answer sends it again. */
  named?: { words: NamedWords; publishes: boolean; fields: readonly Kept[] } | undefined;
  /** The pictures that are ticked, as the boxes post them. */
  ticked?: readonly string[] | undefined;
  /** The sheet that publishes several was answered without the word of who is seen on them. */
  unasked?: boolean | undefined;
  /** More were ticked than one post takes. */
  tooMany?: boolean | undefined;
}

/** Whether a picture can be ticked to go on the site: an upload that is ready, described in English, and not there. */
export const canPublish = (item: GalleryItem): boolean =>
  item.publishedAt === null && item.asset.state === 'ready' && item.alt?.en !== undefined;

/** The view a picture stands in: the one the address names when it is of it, or what it is. */
function viewOf(item: GalleryItem, asked: GalleryView | undefined): GalleryView {
  if (asked === 'accounts' && item.source !== 'upload') return asked;
  if (item.publishedAt !== null) return 'published';
  return item.source === 'upload' ? 'waiting' : 'accounts';
}

export async function readLibrary(
  locals: App.Locals,
  actor: Actor,
  id: string | undefined,
  { url, page }: { url: URL; page: string },
): Promise<LibraryRead> {
  const named = url.searchParams.get('view');
  const asked = isGalleryView(named) ? named : undefined;
  try {
    const library = await asStaff(locals.services().pool, actor, CONTENT, async (client) => {
      const item = id === undefined ? undefined : await getGalleryItem(client, galleryId(id));
      const view = item === undefined ? (asked ?? 'waiting') : viewOf(item, asked);
      return {
        view,
        counts: await countGallery(client),
        items: await listGallery(client, view),
        open:
          item === undefined
            ? undefined
            : {
                item,
                seasons: await gallerySeasons(client),
                uses: await pictureUses(client, item.asset.id),
              },
      };
    });
    return { library, missing: false };
  } catch (error) {
    const refusal = refusalOf(error, { requestId: locals.requestId, page });
    if (refusal.kind === 'refused' && refusal.code === 'not_found') return { missing: true };
    return { missing: false, refusal };
  }
}

/** The status a drawing answers with. */
export function statusOf(read: LibraryRead, post: LibraryPost = {}): number {
  if (read.missing) return 404;
  return (
    (read.refusal ?? post.refusal)?.status ??
    (post.unasked === true || post.tooMany === true ? 422 : 200)
  );
}
