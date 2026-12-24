import { createLogger } from '@platform/core/log';
import { type Kind, type MediaContentType } from '@platform/media/kinds';
import { StoreError } from '@platform/media/errors';
import { pictureFileHeaders, publicFileHeaders } from '@platform/media/serve';
import { directoryStore } from '@platform/media/store';
import { PICTURE_NAME } from '@platform/season/pictures/formats';
import type { APIRoute } from 'astro';

import { isShownPicture } from '../../pictures.ts';

export const prerender = false;

/**
 * The name of a published copy: the 32 hexadecimal characters of its content's digest and the extension of
 * its kind. Nothing else is looked for in the store.
 */
const PUBLIC_NAME = /^[0-9a-f]{32}\.(avif|webp|pdf)$/;

/** What each extension of a public name is served as. */
const TYPES: Readonly<
  Record<'avif' | 'webp' | 'pdf', { contentType: MediaContentType; kind: Kind }>
> = {
  avif: { contentType: 'image/avif', kind: 'image' },
  webp: { contentType: 'image/webp', kind: 'image' },
  pdf: { contentType: 'application/pdf', kind: 'pdf' },
};

const log = createLogger({ service: 'web' });

function notFound(): Response {
  return new Response(null, { status: 404 });
}

/** The file `name` of the public store, or null when there is none. */
async function stored(publicDir: string, name: string) {
  try {
    return await directoryStore(publicDir).get(name);
  } catch (error) {
    // A store that cannot be read is an error of the server, logged by its code and never by a path.
    if (error instanceof StoreError) log.error('public store failed', { code: error.code });
    throw error;
  }
}

/** An answer about a drawn picture that no cache may keep: the next moment may answer otherwise. */
function pictureRefused(status: 404 | 503): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * A drawn picture of the season, or the organisation's card (docs/slices/P1-21.md, "Serving a picture"). The view
 * is asked before the store, at every request: a picture withdrawn with its photograph is a 404 from that moment,
 * whether or not the worker has deleted its file yet. A database that does not answer is a 503, which a crawler
 * asks again, where a 404 would say that the picture is gone.
 */
async function drawnPicture(name: string, publicDir: string | undefined): Promise<Response> {
  if (publicDir === undefined) return pictureRefused(404);
  let shown;
  try {
    shown = await isShownPicture(name);
  } catch {
    // The reader has logged its failure by its name and code.
    return pictureRefused(503);
  }
  const file = shown ? await stored(publicDir, name) : null;
  if (file === null) return pictureRefused(404);
  return new Response(file.body, {
    headers: { ...pictureFileHeaders(), 'Content-Length': String(file.size) },
  });
}

/**
 * Serves a published copy from the public store (docs/slices/P1-04.md, decision 17). It needs no guard and
 * reads no table: the public store holds published copies only, and a withdrawn copy is gone from it. A
 * name out of form is 404 before the store is touched, and so is every name when the site has no public
 * store. `HEAD` reaches this handler too and is answered without the body.
 *
 * A `.jpg` is always a drawn picture and never a published copy: it is answered by `drawnPicture`.
 */
export const GET = (async (context) => {
  const name = context.params['name'];
  if (name !== undefined && PICTURE_NAME.test(name)) {
    return drawnPicture(name, context.locals.settings.publicDir);
  }
  const match = name === undefined ? null : PUBLIC_NAME.exec(name);
  const extension = match?.[1];
  if (name === undefined || (extension !== 'avif' && extension !== 'webp' && extension !== 'pdf')) {
    return notFound();
  }
  const { publicDir } = context.locals.settings;
  if (publicDir === undefined) return notFound();

  const file = await stored(publicDir, name);
  if (file === null) return notFound();

  return new Response(file.body, {
    headers: { ...publicFileHeaders(TYPES[extension]), 'Content-Length': String(file.size) },
  });
}) satisfies APIRoute;
