/**
 * The two things every picture route of testimonials and the gallery does (docs/slices/P2-09.md): answer a
 * private picture after its route's check, and take an uploaded one.
 *
 * An upload follows src/upload.ts in its order: the cap (413 before a byte is read), the media type (415),
 * the limit of 30 uploads a person in ten minutes (429), the form read through the counting reader (413,
 * 400); then the picture is stored (`acceptImage`) and handed to `attach`, which names it in a row. A picture
 * `attach` refuses is deleted again, so that no upload is kept that nothing names. Every other outcome is a
 * redirect to the page (`?done=<done>`, or `?error=upload.<code>`), which an endpoint cannot draw.
 *
 * The gallery takes several pictures in one post (docs/slices/P4-07.md, choice 8): `takePictures`, up to
 * `MOST_PICTURES`, the post no larger than one picture may be, one upload of the limit per picture.
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { deleteAsset, type MediaAsset, variantKey } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import type { MediaClient } from '@platform/media/assets';
import { privateFileHeaders } from '@platform/media/serve';
import { isShowcaseError } from '@platform/showcase/errors';

import { failureFields } from '../../database.ts';
import { seeOther } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import {
  acceptImage,
  capUpload,
  mediaTypeOf,
  onConnection,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UPLOAD_BUCKET,
  UPLOAD_MAX_BYTES,
  UploadRefusal,
} from '../../upload.ts';
import { withQuery } from '../staff/paths.ts';

const log = createLogger({ service: 'app' });

/** The widest copy a page shows of a private picture: the panel's and the portal's frames are small. */
const SHOWN_WIDTH = 960;

/** An answer without a body that no one stores. */
export function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * One WebP copy of a private image: the widest up to 960, else the narrowest; 404 for no image, no copy yet
 * or a copy missing from the store. Read after the caller's transaction ended.
 */
export async function privateImage(asset: MediaAsset | null): Promise<Response> {
  if (asset?.kind !== 'image') return bare(404);
  const webp = asset.variants
    .filter((variant) => variant.format === 'webp')
    .sort((one, other) => one.width - other.width);
  const variant = webp.filter((each) => each.width <= SHOWN_WIDTH).at(-1) ?? webp[0];
  if (variant === undefined) return bare(404);
  const file = await appStores().private.get(variantKey(asset.id, variant.width, variant.format));
  if (file === null) return bare(404);
  return new Response(file.body, {
    status: 200,
    headers: {
      ...privateFileHeaders(asset, { format: variant.format, width: variant.width }),
      'Content-Length': String(file.size),
    },
  });
}

/** The code of `?error=upload.<code>` for an error of a call; `failed` for one that is no refusal. */
function codeOf(error: unknown): string {
  if (error instanceof UploadError) return 'type';
  if (isShowcaseError(error)) {
    if (error.code === 'invalid') return 'consent';
    if (['stale', 'not_found', 'published'].includes(error.code)) return error.code;
  }
  return 'failed';
}

function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

/**
 * Takes an uploaded picture for the page at `page`: `check` reads the form before anything is stored (it
 * throws a refusal to stop there), the picture is stored, and `attach` names it. `route` is the route's
 * pattern, the only name a log line carries.
 */
export async function takePicture(options: {
  context: APIContext;
  actor: Actor;
  route: string;
  page: string;
  done: string;
  check: (form: FormData) => Promise<void>;
  attach: (client: MediaClient, asset: string, form: FormData) => Promise<void>;
}): Promise<Response> {
  const { context, actor, route, page } = options;
  const capped = capUpload(context.request);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request, actor.person);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }

  const { pool } = context.locals.services();
  const { requestId } = context.locals;
  try {
    await options.check(form);
    const file = form.get('file');
    if (file === null || typeof file === 'string' || file.size === 0) throw new UploadError('type');
    const stores = appStores();
    const stored = await onConnection(pool, (client) =>
      acceptImage({ client, stores, file, name: file.name, uploadedBy: actor.person }),
    );
    try {
      await onConnection(pool, (client) => options.attach(client, stored.id, form));
    } catch (error) {
      await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
        (deletion: unknown) => {
          log.warn('upload not deleted', {
            route,
            requestId,
            asset: stored.id,
            ...failureFields(deletion),
          });
        },
      );
      throw error;
    }
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'failed')
      log.error('showcase upload failed', { route, requestId, ...failureFields(error) });
    return redirect(context, withQuery(page, context.url, { error: `upload.${code}` }));
  }
  return redirect(context, withQuery(page, context.url, { done: options.done }));
}

/** The most pictures one post of the gallery takes (docs/slices/P4-07.md, choice 8). */
export const MOST_PICTURES = 10;

/**
 * The largest body of a post of several pictures: that of one picture, all of them together (docs/hardening.md,
 * review H7, files: it was twice as much, which is more than the room for every large body at once). The page's
 * script sends each picture in a post of its own, so the several share it only where no script runs.
 */
export const PICTURES_MAX_BYTES = UPLOAD_MAX_BYTES;

/** The pictures of a post, in its order: every `file` part that holds bytes. */
export function picturesOf(form: FormData): File[] {
  return form
    .getAll('file')
    .filter((part): part is File => typeof part !== 'string' && part.size > 0);
}

/**
 * Takes the pictures of a post of the gallery, in their order: each stored, then named by `attach`, which
 * gives the id of what it made. Gives the redirect to `page` with `?error=upload.<code>` (or a plain refusal)
 * when the post is refused, else the ids made. A picture refused stops the post there: those before it stay,
 * each named by its own row, and the answer says what stopped it.
 */
export async function takePictures(options: {
  context: APIContext;
  actor: Actor;
  route: string;
  page: string;
  attach: (client: MediaClient, asset: string) => Promise<string>;
}): Promise<{ made: string[] } | Response> {
  const { context, actor, route, page } = options;
  const capped = capUpload(context.request, PICTURES_MAX_BYTES);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request, actor.person, PICTURES_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }
  const files = picturesOf(form);
  if (files.length === 0) {
    return redirect(context, withQuery(page, context.url, { error: 'upload.type' }));
  }
  if (files.length > MOST_PICTURES) {
    return redirect(context, withQuery(page, context.url, { error: 'upload.many' }));
  }
  // The first picture took its token above; each further picture takes one more.
  if (files.length > 1) {
    const taken = UPLOAD_BUCKET.take(actor.person, files.length - 1);
    if (!taken.allowed) return plainRefusal(429, taken.retryAfterSeconds);
  }

  const { pool } = context.locals.services();
  const { requestId } = context.locals;
  const made: string[] = [];
  const stores = appStores();
  try {
    for (const file of files) {
      const stored = await onConnection(pool, (client) =>
        acceptImage({ client, stores, file, name: file.name, uploadedBy: actor.person }),
      );
      try {
        made.push(await onConnection(pool, (client) => options.attach(client, stored.id)));
      } catch (error) {
        await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
          (deletion: unknown) => {
            log.warn('upload not deleted', {
              route,
              requestId,
              asset: stored.id,
              ...failureFields(deletion),
            });
          },
        );
        throw error;
      }
    }
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'failed')
      log.error('showcase upload failed', { route, requestId, ...failureFields(error) });
    return redirect(context, withQuery(page, context.url, { error: `upload.${code}` }));
  }
  return { made };
}
