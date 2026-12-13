/**
 * The upload of a picture to the gallery (docs/slices/P2-09.md; PUB-08): `POST` only, under `content.manage`
 * for the organisation, `multipart/form-data` with the picture in `file`. The picture is stored and given a
 * gallery item that is not published; the answer leads to that item's page (`?done=gallery.upload`) to write
 * its alternative text, or back to the gallery with `?error=upload.<code>`. The limits are those of every
 * upload of `app` (src/upload.ts).
 */
import type { APIRoute } from 'astro';
import { withContext } from '@platform/db/context';
import { addGalleryItem } from '@platform/showcase/gallery';

import { CONTENT } from '../../../components/showcase/load.ts';
import { GALLERY_PATH, galleryItemPath } from '../../../components/showcase/paths.ts';
import { takePicture } from '../../../components/showcase/pictures.ts';
import { withQuery } from '../../../components/staff/paths.ts';
import { seeOther, staffContext } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/gallery/upload';

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The gallery upload was reached without an actor');
  const made: { id?: string } = {};
  const answer = await takePicture({
    context,
    actor,
    route: ROUTE,
    page: GALLERY_PATH,
    done: 'gallery.upload',
    check: () => Promise.resolve(),
    attach: async (client, asset) => {
      made.id = await withContext(client, staffContext(actor, CONTENT), (inner) =>
        addGalleryItem(inner, asset),
      );
    },
  });
  // A stored picture is written on its own page, where its alternative text is asked for.
  if (made.id === undefined) return answer;
  const path = withQuery(galleryItemPath(made.id), context.url, { done: 'gallery.upload' });
  context.locals.seeOther = path;
  return seeOther(path);
}) satisfies APIRoute;
