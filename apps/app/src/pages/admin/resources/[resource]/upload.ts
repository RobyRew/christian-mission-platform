/**
 * The upload of a PDF as a resource's item in one language (docs/slices/P1-08.md, decision 20 and ruling
 * 22): `POST` only, under `content.manage` for the organisation. The form is `multipart/form-data` with the
 * file in `file`, the language in `locale` and the resource's version in `expected`.
 *
 * In this order (src/upload.ts): the cap, 413 before a byte is read for a body without `Content-Length` or
 * with one above `PDF_UPLOAD_MAX_BYTES`; the media type, 415; the limit, 429 with `Retry-After` beyond 30
 * uploads a person in ten minutes; the form read through the counting reader, 413 when the body runs past
 * the cap and 400 when it is no multipart form. Each of these is a plain answer stored by no one.
 *
 * Then the resource is read at `expected`, the PDF stored (`acceptPdf`, `uploadedBy` the session's person),
 * and set as the item of its language by `setItem`, which replaces what that language held and, on a
 * published resource, makes the PDF public first. A PDF stored for an item it could not then be written to
 * is deleted again, so that no upload is kept that nothing names (P1-01 ruling 38); a deletion that fails
 * is logged. A file above `MAX_PDF_BYTES` within the cap is 413, as the cap would have answered.
 *
 * Every other outcome is a redirect to the resource's page, which an endpoint cannot draw (P1-01 ruling 36):
 * `?done=upload`, or `?error=upload.<code>` with `type`, `stale`, `not_found` or `failed`; a language out of
 * the three is `not_found`. A failure that is no refusal is logged by its name and code under the route's
 * pattern and answered `failed`. Every redirect keeps `?lang` of the request.
 *
 * The functions of `@platform/media` and `setItem` begin their own transactions, so each runs on a connection
 * outside any transaction; the first read is one `asStaff`. One connection is held at a time.
 */
import type { APIContext, APIRoute } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { deleteAsset } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import { ResourceError } from '@platform/resources/errors';
import { isResourceLocale } from '@platform/resources/input';
import { setItem } from '@platform/resources/publish';
import { getResource } from '@platform/resources/store';

import { changeFiles, PERMISSION } from '../../../../components/resource-editor/change.ts';
import { resourcePath } from '../../../../components/resource-editor/paths.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';
import {
  acceptPdf,
  capUpload,
  mediaTypeOf,
  onConnection,
  PDF_UPLOAD_MAX_BYTES,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UploadRefusal,
  uploadVersion,
} from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/resources/[resource]/upload';

const log = createLogger({ service: 'app' });

/** What the page is told on a refusal (`?error=upload.<code>`). */
type UploadErrorCode = 'type' | 'stale' | 'not_found' | 'failed';

/** The answer after a post (ruling 22): 303 to `path`, which the middleware writes from `seeOther`. */
function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

/** The code the page is told for an error of a call; `failed` for one that is no refusal. */
function codeOf(error: unknown): UploadErrorCode {
  if (error instanceof UploadError) return 'type';
  if (error instanceof ResourceError && (error.code === 'stale' || error.code === 'not_found')) {
    return error.code;
  }
  return 'failed';
}

/**
 * Stores the file and sets it as the item of its language: the resource read at `expected` first, so that
 * nothing is stored for a post that cannot be written; then the PDF stored; then `setItem` against
 * `expected`. The PDF is deleted again when that fails; `deleteAsset` keeps one a row names after all.
 */
async function store(context: APIContext, actor: Actor, id: string, form: FormData): Promise<void> {
  const expected = uploadVersion(form);
  const locale = form.get('locale');
  const file = form.get('file');
  if (!isResourceLocale(locale)) throw new ResourceError('not_found');
  if (expected === undefined) throw new ResourceError('stale');
  if (file === null || typeof file === 'string' || file.size === 0) throw new UploadError('type');

  const { requestId } = context.locals;
  const { pool } = context.locals.services();
  await asStaff(pool, actor, PERMISSION, async (client) => {
    const resource = await getResource(client, id);
    if (resource === null) throw new ResourceError('not_found');
    if (resource.version !== expected) throw new ResourceError('stale');
  });
  const stores = appStores();
  const stored = await onConnection(pool, (client) =>
    acceptPdf({ client, stores, file, name: file.name, uploadedBy: actor.person }),
  );
  try {
    await changeFiles(pool, { actor, resource: id, requestId }, (outside) =>
      setItem({ ...outside, id, expected, locale, value: { asset: stored.id } }),
    );
  } catch (error) {
    await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
      (deletion: unknown) => {
        log.warn('upload not deleted', {
          route: ROUTE,
          requestId,
          asset: stored.id,
          ...failureFields(deletion),
        });
      },
    );
    throw error;
  }
}

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The upload route was reached without an actor');
  // The guard passes any id, as its target is the organisation; one out of form is 404 here, as the
  // resource's page answers it.
  const id = normalId(context.params['resource'] ?? '');
  if (id === undefined) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const capped = capUpload(context.request, PDF_UPLOAD_MAX_BYTES);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request, PDF_UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }

  try {
    await store(context, actor, id, form);
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'failed') {
      log.error('resource upload failed', {
        route: ROUTE,
        requestId: context.locals.requestId,
        ...failureFields(error),
      });
    }
    return redirect(context, withQuery(resourcePath(id), context.url, { error: `upload.${code}` }));
  }
  return redirect(context, withQuery(resourcePath(id), context.url, { done: 'upload' }));
}) satisfies APIRoute;
