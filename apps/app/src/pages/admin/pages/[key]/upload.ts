/**
 * The upload of a picture into a field of a page's draft (docs/slices/P1-04.md, part 2, decision 23 and
 * ruling 33): `POST` only, under `content.manage` for the organisation. The form is `multipart/form-data`
 * with the file in `file`, the block's key in `block`, the path of the picture field in the block as the
 * editor posts it in `field` (`picture`, `scenes.<i>.picture`, `people.<i>.picture`), and the draft's
 * version in `expected`.
 *
 * In this order (src/upload.ts): the cap, 413 before a byte is read for a body without `Content-Length` or
 * with one above it; the limit, 429 with `Retry-After` beyond 30 uploads a person in ten minutes; the form
 * read through the counting reader, 413 when the body runs past the cap and 400 when it is no multipart
 * form. Each of these is a plain answer stored by no one. A body of another type is 415.
 *
 * Then the draft is read at `expected` and the field checked, the image stored (`acceptUpload` with
 * `kinds: ['image']`, `uploadedBy` the session's person), and its id written into the field by
 * `saveDraft` against `expected`. An image stored for a field it could not then be written to is deleted
 * again, so that no upload is kept that nothing names (P1-01 ruling 38); a deletion that fails is logged.
 * A file above `MAX_IMAGE_BYTES` within the cap is 413, as the cap would have answered.
 *
 * Every other outcome is a redirect to the editor, which an endpoint cannot draw (P1-01 ruling 36):
 * `?done=upload`, or `?error=upload.<code>` with `type`, `stale`, `no_draft`, `not_found` or `failed`. A
 * failure that is no refusal is logged by its name and code under the route's pattern and answered
 * `failed`. Every redirect keeps `?lang` of the request (`withQuery`, P1-01 ruling 44).
 *
 * The functions of `@platform/media` begin their own transactions, so the upload runs on a connection of
 * its own outside any transaction, and each transaction of the draft is one `asStaff`. One connection is
 * held at a time.
 */
import type { APIContext, APIRoute } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { type Block, BLOCK_KEY, type PageKey } from '@platform/content/blocks';
import { ContentError } from '@platform/content/errors';
import { getDraft, isPageKey, saveDraft } from '@platform/content/store';
import { deleteAsset } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import type pg from 'pg';

import { pagePath } from '../../../../components/page-editor/paths.ts';
import { hasPictureField, withPicture } from '../../../../components/page-editor/upload-picture.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { failureFields } from '../../../../database.ts';
import { asStaff, seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';
import {
  acceptImage,
  capUpload,
  mediaTypeOf,
  onConnection,
  plainRefusal,
  readUploadForm,
  takeUpload,
  UploadRefusal,
} from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/pages/[key]/upload';

/** The permission this route's guard passed, which every transaction of it acts with. */
const PERMISSION = 'content.manage';

const log = createLogger({ service: 'app' });

/** What the editor is told on a refusal (`?error=upload.<code>`). */
type UploadErrorCode = 'type' | 'stale' | 'no_draft' | 'not_found' | 'failed';

/** A refusal of this route, by the code the editor is told. */
class PictureRefusal extends Error {
  readonly code: UploadErrorCode;

  constructor(code: UploadErrorCode) {
    super(`The upload was refused: ${code}`);
    this.name = 'PictureRefusal';
    this.code = code;
  }
}

/** The version a form carries in `expected`, or `undefined` when it is no whole number from 1. */
function versionOf(value: FormDataEntryValue | null): number | undefined {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined;
  const version = Number(value);
  return version <= 2_147_483_647 ? version : undefined;
}

/** A text field of the form, or an empty text for a field missing or sent as a file. */
function textOf(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value : '';
}

/** The answer after a post (ruling 32): 303 to `path`, which the middleware writes from `seeOther`. */
function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

/** The code the editor is told for an error of a call; `failed` for one that is no refusal. */
function codeOf(error: unknown): UploadErrorCode {
  if (error instanceof PictureRefusal) return error.code;
  if (error instanceof UploadError) return 'type';
  if (error instanceof ContentError) {
    switch (error.code) {
      case 'stale':
      case 'no_draft':
      case 'not_found':
        return error.code;
      default:
        return 'failed';
    }
  }
  return 'failed';
}

/** The blocks of the draft of `key` read at `expected`, with the picture field checked. */
async function draftAt(
  client: pg.PoolClient,
  key: PageKey,
  expected: number,
  block: string,
  field: string,
): Promise<Block[]> {
  const draft = await getDraft(client, key);
  if (draft === null) throw new PictureRefusal('no_draft');
  if (draft.version !== expected) throw new PictureRefusal('stale');
  if (!hasPictureField(draft.blocks, block, field)) throw new PictureRefusal('not_found');
  return draft.blocks;
}

/**
 * Stores the file and writes it into the field: the draft read at `expected` and the field checked first,
 * so that nothing is stored for a post that cannot be written; then the image stored; then, in one
 * transaction, the draft read again and saved with the picture against `expected`. The image is deleted
 * again when that transaction fails.
 */
async function store(
  context: APIContext,
  actor: Actor,
  key: PageKey,
  form: FormData,
): Promise<void> {
  const expected = versionOf(form.get('expected'));
  const block = textOf(form.get('block'));
  const field = textOf(form.get('field'));
  const file = form.get('file');
  if (expected === undefined) throw new PictureRefusal('stale');
  if (!BLOCK_KEY.test(block) || field === '' || field.length > 64) {
    throw new PictureRefusal('not_found');
  }
  if (file === null || typeof file === 'string' || file.size === 0) {
    throw new PictureRefusal('type');
  }

  const { pool } = context.locals.services();
  await asStaff(pool, actor, PERMISSION, (client) => draftAt(client, key, expected, block, field));
  const stores = appStores();
  const stored = await onConnection(pool, (client) =>
    acceptImage({ client, stores, file, name: file.name, uploadedBy: actor.person }),
  );
  try {
    await asStaff(pool, actor, PERMISSION, async (client) => {
      // Read again at `expected`: `saveDraft` then writes the whole list of blocks against that version.
      const read = await draftAt(client, key, expected, block, field);
      const blocks = withPicture(read, block, field, stored.id);
      if (blocks === undefined) throw new PictureRefusal('not_found');
      await saveDraft(client, { key, blocks, expected, personId: actor.person });
    });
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
  if (actor === undefined) throw new Error('The upload route was reached without an actor');
  // The guard passes any key, as its target is the organisation; a key that names no page is 404 here,
  // as the editor's address answers it.
  const key = context.params['key'];
  if (!isPageKey(key)) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const capped = capUpload(context.request);
  if (capped !== null) return capped;
  const limited = takeUpload(actor.person);
  if (limited !== null) return limited;
  let form: FormData;
  try {
    form = await readUploadForm(context.request);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }

  try {
    await store(context, actor, key, form);
  } catch (error) {
    if (error instanceof UploadError && error.code === 'too_large') return plainRefusal(413);
    const code = codeOf(error);
    if (code === 'failed' && !(error instanceof PictureRefusal)) {
      log.error('page upload failed', {
        route: ROUTE,
        requestId: context.locals.requestId,
        ...failureFields(error),
      });
    }
    return redirect(context, withQuery(pagePath(key), context.url, { error: `upload.${code}` }));
  }
  return redirect(context, withQuery(pagePath(key), context.url, { done: 'upload' }));
}) satisfies APIRoute;
