import { createLogger } from '@platform/core/log';
import { type Kind, type MediaContentType } from '@platform/media/kinds';
import { StoreError } from '@platform/media/errors';
import { publicFileHeaders } from '@platform/media/serve';
import { directoryStore } from '@platform/media/store';
import type { APIRoute } from 'astro';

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

/**
 * Serves a published copy from the public store (docs/slices/P1-04.md, decision 17). It needs no guard and
 * reads no table: the public store holds published copies only, and a withdrawn copy is gone from it. A
 * name out of form is 404 before the store is touched, and so is every name when the site has no public
 * store. `HEAD` reaches this handler too and is answered without the body.
 */
export const GET = (async (context) => {
  const name = context.params['name'];
  const match = name === undefined ? null : PUBLIC_NAME.exec(name);
  const extension = match?.[1];
  if (name === undefined || (extension !== 'avif' && extension !== 'webp' && extension !== 'pdf')) {
    return notFound();
  }
  const { publicDir } = context.locals.settings;
  if (publicDir === undefined) return notFound();

  let file;
  try {
    file = await directoryStore(publicDir).get(name);
  } catch (error) {
    // A store that cannot be read is an error of the server, logged by its code and never by a path.
    if (error instanceof StoreError) log.error('public store failed', { code: error.code });
    throw error;
  }
  if (file === null) return notFound();

  return new Response(file.body, {
    headers: { ...publicFileHeaders(TYPES[extension]), 'Content-Length': String(file.size) },
  });
}) satisfies APIRoute;
