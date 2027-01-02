/**
 * A song's recording in the control panel (docs/slices/P2-05.md, choice 5), under `content.manage` for the
 * organisation.
 *
 * `GET` answers the recording of the song of the address from the private store, whole or by the range the
 * browser asks for, so that staff listen to it on the material's page; a resource without one, or a file missing
 * from the store, is 404 without a body.
 *
 * `POST` is its upload: `multipart/form-data` with the file in `file` and the resource's version in
 * `expected`. In this order, as the upload of a PDF: the cap, 413 before a byte is read for a body without
 * `Content-Length` or with one above the cap; the media type, 415; the limit of uploads a person, 429 with
 * `Retry-After`; the form read through the counting reader, 413 past the cap and 400 when it is no multipart
 * form. Then the resource is read at `expected`, the file stored as audio (`acceptUpload` with the kind
 * `audio`, decided from its first bytes) and set as the song's recording by `setAudio`, which deletes the
 * recording it replaced. A file stored for a song it could not then be written to is deleted again. Every
 * other outcome is a redirect to the material's page: `?done=audio`, or `?error=audio.<code>` with `audio_type`,
 * `audio_stale`, `audio_not_found` or `audio_failed`.
 *
 * The functions of `@platform/media` and `setAudio` begin their own transactions, so each runs on a connection
 * outside any transaction. A failure that is no refusal is logged by its name and code under the route's
 * pattern.
 */
import type { APIContext, APIRoute } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { createLogger } from '@platform/core/log';
import { deleteAsset } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import { MAX_AUDIO_BYTES } from '@platform/media/kinds';
import { acceptUpload, cleanName } from '@platform/media/upload';
import { ResourceError } from '@platform/resources/errors';
import { getSong, setAudio } from '@platform/resources/song';
import { getResource } from '@platform/resources/store';

import { bare, fileAnswer } from '../../../../components/portal-resources/serve.ts';
import { outsideTransaction, PERMISSION } from '../../../../components/resource-editor/change.ts';
import { materialsHome } from '../../../../components/resource-editor/reach.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';
import {
  capUpload,
  FORM_OVERHEAD_BYTES,
  mediaTypeOf,
  onConnection,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UploadRefusal,
  uploadVersion,
} from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/resources/[resource]/audio';

/** The largest body of the upload: the largest recording and the form around it. */
const AUDIO_UPLOAD_MAX_BYTES = MAX_AUDIO_BYTES + FORM_OVERHEAD_BYTES;

const log = createLogger({ service: 'app' });

type AudioErrorCode = 'audio_type' | 'audio_stale' | 'audio_not_found' | 'audio_failed';

function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

function codeOf(error: unknown): AudioErrorCode {
  if (error instanceof UploadError) return 'audio_type';
  if (error instanceof ResourceError) {
    if (error.code === 'stale') return 'audio_stale';
    if (error.code === 'not_found') return 'audio_not_found';
    if (error.code === 'invalid') return 'audio_type';
  }
  return 'audio_failed';
}

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('The audio route was reached without an actor');
  const id = normalId(context.params['resource'] ?? '');
  if (id === undefined) return bare(404);
  try {
    const found = await asStaff(
      context.locals.services().pool,
      actor,
      PERMISSION,
      async (client) => {
        const resource = await getResource(client, id);
        if (resource === null) return null;
        return { resource, song: await getSong(client, id) };
      },
    );
    const audio = found?.song?.audio ?? null;
    if (found === null || audio?.state !== 'ready') return bare(404);
    const extension = audio.contentType === 'audio/mp4' ? 'm4a' : 'mp3';
    return await fileAnswer({
      store: appStores().private,
      asset: { id: audio.asset, contentType: audio.contentType },
      name: `${cleanName(found.resource.title.en) ?? 'song'}.${extension}`,
      request: context.request,
      audio: true,
    });
  } catch (error) {
    log.error('resource audio failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}) satisfies APIRoute;

/** Stores the file and sets it as the song's recording; the file is deleted again when that fails. */
async function store(context: APIContext, actor: Actor, id: string, form: FormData): Promise<void> {
  const expected = uploadVersion(form);
  const file = form.get('file');
  if (expected === undefined) throw new ResourceError('stale');
  if (file === null || typeof file === 'string' || file.size === 0) throw new UploadError('type');
  const { pool } = context.locals.services();
  await asStaff(pool, actor, PERMISSION, async (client) => {
    const resource = await getResource(client, id);
    if (resource === null) throw new ResourceError('not_found');
    if (resource.version !== expected) throw new ResourceError('stale');
    if (resource.kind !== 'song') throw new ResourceError('invalid', ['kind']);
  });
  const stores = appStores();
  const stored = await onConnection(pool, (client) =>
    acceptUpload({
      client,
      store: stores.private,
      body: file.stream(),
      kinds: ['audio'],
      name: file.name,
      uploadedBy: actor.person,
    }),
  );
  try {
    await outsideTransaction(pool, actor, (outside) =>
      setAudio({ ...outside, id, expected, asset: stored.id }),
    );
  } catch (error) {
    await onConnection(pool, (client) => deleteAsset({ client, stores, id: stored.id })).catch(
      (deletion: unknown) => {
        log.warn('upload not deleted', {
          route: ROUTE,
          requestId: context.locals.requestId,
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
  if (actor === undefined) throw new Error('The audio route was reached without an actor');
  const id = normalId(context.params['resource'] ?? '');
  if (id === undefined) return bare(404);
  const capped = capUpload(context.request, AUDIO_UPLOAD_MAX_BYTES);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request, actor.person, AUDIO_UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }
  try {
    await store(context, actor, id, form);
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'audio_failed') {
      log.error('resource audio upload failed', {
        route: ROUTE,
        requestId: context.locals.requestId,
        ...failureFields(error),
      });
    }
    return redirect(
      context,
      withQuery(materialsHome(actor).of(id), context.url, { error: `audio.${code}` }),
    );
  }
  return redirect(context, withQuery(materialsHome(actor).of(id), context.url, { done: 'audio' }));
}) satisfies APIRoute;
