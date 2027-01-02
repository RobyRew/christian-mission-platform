/**
 * The upload of pictures to the library (docs/slices/P2-09.md, PUB-08; docs/slices/P1-22.md, repair 32): `POST` only,
 * under `content.manage` for the organisation, `multipart/form-data` with the pictures in `file`, up to ten in one post
 * (docs/slices/P4-07.md, choice 8). Each picture is stored and given a gallery item that is not published. The limits
 * are those of every upload of `app` (src/upload.ts), the post's size twice one picture's, one upload of the limit per
 * picture.
 *
 * A form is answered with the way on: one picture leads to its record (`?done=gallery.upload`), where its words are
 * asked for; several to the library (`?done=gallery.uploadMany`); a refusal back to the library with
 * `?error=upload.<code>`. The script of the page sends each picture by itself and asks for JSON
 * (components/showcase/adding.ts): 201 with the address of the picture, or 422 with the code of the refusal, so that
 * each says for itself what became of it.
 */
import type { APIRoute } from 'astro';
import { withContext } from '@platform/db/context';
import { addGalleryItem } from '@platform/showcase/gallery';

import { CONTENT } from '../../../components/showcase/load.ts';
import { picturePath, PICTURES_PATH } from '../../../components/showcase/paths.ts';
import { takePictures } from '../../../components/showcase/pictures.ts';
import { withQuery } from '../../../components/staff/paths.ts';
import { seeOther, staffContext } from '../../../staff.ts';

export const prerender = false;

const ROUTE = '/admin/gallery/upload';

const json = (status: number, body: Readonly<Record<string, string>>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The gallery upload was reached without an actor');
  const byScript = context.request.headers.get('Accept') === 'application/json';
  const answer = await takePictures({
    context,
    actor,
    route: ROUTE,
    page: PICTURES_PATH,
    attach: (client, asset) =>
      withContext(client, staffContext(actor, CONTENT), (inner) => addGalleryItem(inner, asset)),
  });
  if (answer instanceof Response) {
    const back = context.locals.seeOther;
    if (!byScript || back === undefined) return answer;
    // The refusal a form is led back with, by its name.
    delete context.locals.seeOther;
    const code = new URL(back, context.url).searchParams.get('error') ?? '';
    return json(422, { error: code.replace(/^upload\./, '') });
  }
  const [first] = answer.made;
  const path =
    answer.made.length === 1 && first !== undefined
      ? withQuery(picturePath(first), context.url, { done: 'gallery.upload' })
      : withQuery(PICTURES_PATH, context.url, { done: 'gallery.uploadMany' });
  if (byScript) return json(201, { at: path });
  context.locals.seeOther = path;
  return seeOther(path);
}) satisfies APIRoute;
