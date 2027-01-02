/**
 * The file of a task (docs/slices/P3-05.md, choice 8), shared by the portal's and the control panel's
 * endpoints: serving it to whoever reads the task, and receiving a new one from whoever manages it.
 *
 * Serving: a PDF as it was uploaded, a picture as its largest WebP copy, which carries nothing the phone wrote into
 * it, as the files of an application are served (docs/hardening.md, review H7, files: the original was served, with
 * the place and the hour it was taken). A picture whose copies are still being made is 409, one that failed 404.
 *
 * Receiving, in this order: the cap (413 before a byte is read, for a body above the larger of the image's and
 * the PDF's limits and 64 KiB), the media type (415), the person's uploads (429), the form through the counting
 * reader; then the file is stored as a private asset of the kind its bytes say (an image or a PDF), and made
 * the task's under the context the endpoint gives. A file stored for a task that could not take it is deleted
 * again, and so is the file the task named before. Every outcome but a refused body answers 303 to the page
 * the endpoint names, with `?done=task.attach` or `?error=upload.<code>`.
 */
import type { APIContext } from 'astro';
import { createLogger } from '@platform/core/log';
import { deleteAsset, type MediaAsset, originalKey, variantKey } from '@platform/media/assets';
import { AssetError, UploadError } from '@platform/media/errors';
import { privateFileHeaders } from '@platform/media/serve';
import { acceptUpload, cleanName } from '@platform/media/upload';
import { TaskError } from '@platform/season/tasks/errors';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { seeOther } from '../../staff.ts';
import { appStores } from '../../stores.ts';
import {
  capUpload,
  mediaTypeOf,
  onConnection,
  PDF_UPLOAD_MAX_BYTES,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UPLOAD_MAX_BYTES,
  UploadRefusal,
} from '../../upload.ts';
import { withQuery } from '../staff/paths.ts';

const log = createLogger({ service: 'app' });

/** The largest body of a task's file: an image's or a PDF's, whichever is larger, and the form. */
export const TASK_UPLOAD_MAX_BYTES = Math.max(UPLOAD_MAX_BYTES, PDF_UPLOAD_MAX_BYTES);

function bare(status: 404 | 409 | 503): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

/** Deletes the files no task names any more; one something else still names is kept, a failure is logged. */
export async function discardAsset(
  pool: pg.Pool,
  asset: string | readonly string[] | null | undefined,
  where: { route: string; requestId: string },
): Promise<void> {
  if (asset === null || asset === undefined) return;
  if (typeof asset !== 'string') {
    for (const each of asset) await discardAsset(pool, each, where);
    return;
  }
  try {
    await onConnection(pool, (client) => deleteAsset({ client, stores: appStores(), id: asset }));
  } catch (error) {
    if (error instanceof AssetError && error.code === 'in_use') return;
    log.warn('task file not deleted', { ...where, asset, ...failureFields(error) });
  }
}

/**
 * The file `read` finds for the reader, as an attachment stored by no one; 404 when there is none, or no copy of a
 * picture, and 409 for a picture whose copies are not made yet.
 */
export async function serveAttachment(
  read: () => Promise<MediaAsset | null>,
  where: { route: string; requestId: string },
): Promise<Response> {
  try {
    const asset = await read();
    if (asset === null) return bare(404);
    let copy: { format: 'webp'; width: number } | undefined;
    if (asset.kind !== 'pdf') {
      if (asset.state === 'pending') return bare(409);
      const widths = asset.variants.filter(({ format }) => format === 'webp');
      if (asset.state !== 'ready' || widths.length === 0) return bare(404);
      copy = { format: 'webp', width: Math.max(...widths.map(({ width }) => width)) };
    }
    const key =
      copy === undefined ? originalKey(asset.id) : variantKey(asset.id, copy.width, 'webp');
    const file = await appStores().private.get(key);
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: {
        ...privateFileHeaders(asset, copy),
        'Content-Length': String(file.size),
      },
    });
  } catch (error) {
    if (error instanceof TaskError && error.code === 'not_found') return bare(404);
    log.error('task file failed', { ...where, ...failureFields(error) });
    return bare(503);
  }
}

/**
 * Receives a task's new file from `person` and gives it to the task through `attach`, which runs under the
 * endpoint's context and gives the file the task named before. `back` is the page the answer leads to.
 */
export async function receiveAttachment(
  context: APIContext,
  options: {
    route: string;
    person: string;
    back: string;
    attach: (asset: string, name: string | null) => Promise<string | null>;
  },
): Promise<Response> {
  const capped = capUpload(context.request, TASK_UPLOAD_MAX_BYTES);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(options.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request, options.person, TASK_UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }
  const where = { route: options.route, requestId: context.locals.requestId };
  const answer = (parameters: Record<string, string>): Response => {
    const path = withQuery(options.back, context.url, parameters);
    context.locals.seeOther = path;
    return seeOther(path);
  };

  const file = form.get('file');
  if (file === null || typeof file === 'string' || file.size === 0) {
    return answer({ error: 'upload.empty' });
  }
  const { pool } = context.locals.services();
  let stored: string;
  try {
    const accepted = await onConnection(pool, (client) =>
      acceptUpload({
        client,
        store: appStores().private,
        body: file.stream(),
        kinds: ['image', 'pdf'],
        name: null,
        uploadedBy: options.person,
      }),
    );
    stored = accepted.id;
  } catch (error) {
    if (error instanceof UploadError) {
      return error.code === 'too_large' ? plainRefusal(413) : answer({ error: 'upload.type' });
    }
    log.error('task upload failed', { ...where, ...failureFields(error) });
    return answer({ error: 'upload.failed' });
  }
  let before: string | null;
  try {
    before = await options.attach(stored, cleanName(file.name));
  } catch (error) {
    await discardAsset(pool, stored, where);
    if (error instanceof TaskError) return answer({ error: 'upload.not_found' });
    log.error('task upload failed', { ...where, ...failureFields(error) });
    return answer({ error: 'upload.failed' });
  }
  await discardAsset(pool, before, where);
  return answer({ done: 'task.attach' });
}
