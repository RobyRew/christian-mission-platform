/**
 * The upload of pictures to the gallery (docs/slices/P2-09.md; PUB-08): `POST` only, under `content.manage`
 * for the organisation, `multipart/form-data` with the pictures in `file`, up to ten in one post
 * (docs/slices/P4-07.md, choice 8). Each picture is stored and given a gallery item that is not published.
 * One picture leads to that item's page (`?done=gallery.upload`) to write its alternative text; several to
 * the gallery's waiting tab (`?done=gallery.uploadMany`); a refusal back to the gallery with
 * `?error=upload.<code>`. The limits are those of every upload of `app` (src/upload.ts), the post's size
 * twice one picture's, one upload of the limit per picture.
 */
import type { APIRoute } from 'astro';
import { withContext } from '@platform/db/context';
import { addGalleryItem } from '@platform/showcase/gallery';

import { CONTENT } from '../../../components/showcase/load.ts';
import { GALLERY_PATH, galleryItemPath } from '../../../components/showcase/paths.ts';
import { takePictures } from '../../../components/showcase/pictures.ts';
import { withQuery } from '../../../components/staff/paths.ts';
import { seeOther, staffContext } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/gallery/upload';

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The gallery upload was reached without an actor');
  const answer = await takePictures({
    context,
    actor,
    route: ROUTE,
    page: GALLERY_PATH,
    attach: (client, asset) =>
      withContext(client, staffContext(actor, CONTENT), (inner) => addGalleryItem(inner, asset)),
  });
  if (answer instanceof Response) return answer;
  const [first] = answer.made;
  // One stored picture is written on its own page, where its alternative text is asked for; several wait
  // together in the gallery's waiting tab.
  const path =
    answer.made.length === 1 && first !== undefined
      ? withQuery(galleryItemPath(first), context.url, { done: 'gallery.upload' })
      : withQuery(GALLERY_PATH, context.url, { done: 'gallery.uploadMany', view: 'waiting' });
  context.locals.seeOther = path;
  return seeOther(path);
}) satisfies APIRoute;
