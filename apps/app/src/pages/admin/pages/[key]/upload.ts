/**
 * The upload of a picture into a field of a page's draft (docs/slices/P1-04.md, part 2, decision 23 and
 * ruling 33): `POST` only, under `content.manage` for the organisation. The form is `multipart/form-data`
 * with the file in `file`, the block's key in `block`, the path of the picture field in the block as the
 * editor posts it in `field` (`picture`, `scenes.<i>.picture`, `people.<i>.picture`), the draft's version in
 * `expected`, empty for a page without one, and the mark of the block as it was drawn in `base`.
 *
 * In this order (src/upload.ts): the cap, 413 before a byte is read for a body without `Content-Length` or
 * with one above it; the limit, 429 with `Retry-After` beyond 30 uploads a person in ten minutes; the form
 * read through the counting reader, 413 when the body runs past the cap and 400 when it is no multipart
 * form. Each of these is a plain answer stored by no one. A body of another type is 415.
 *
 * Then the page is read and the field checked, the image stored (`acceptUpload` with `kinds: ['image']`,
 * `uploadedBy` the session's person), and its id written into the field of the draft as a save of that block is
 * (`draftToSave`): a page without a draft gets one, and a block somebody else changed meanwhile is `stale`. An image
 * stored for a field it could not then be written to is deleted again, so that no upload is kept that nothing names (P1-01 ruling 38); a deletion that fails is logged.
 * A file above `MAX_IMAGE_BYTES` within the cap is 413, as the cap would have answered.
 *
 * Every other outcome is a redirect to the editor, which an endpoint cannot draw (P1-01 ruling 36):
 * `?done=upload`, or `?error=upload.<code>` with `type`, `stale`, `no_draft`, `not_found` or `failed`. A
 * failure that is no refusal is logged by its name and code under the route's pattern and answered
 * `failed`. Every redirect keeps `?lang` of the request (P1-01 ruling 44).
 *
 * The functions of `@platform/media` begin their own transactions, so the upload runs on a connection of
 * its own outside any transaction, and each transaction of the draft is one `asStaff`. One connection is
 * held at a time.
 */
import type { APIContext, APIRoute } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { BLOCK_KEY, type PageKey } from '@platform/content/blocks';
import { ContentError } from '@platform/content/errors';
import { currentRevision, getDraft, isPageKey } from '@platform/content/store';
import { deleteAsset } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import type pg from 'pg';

import { baseIn, draftToSave, writeDraft } from '../../../../components/page-editor/actions.ts';
import { baseOf } from '../../../../components/page-editor/base.ts';
import { Clash } from '../../../../components/page-editor/refusal.ts';
import { hasPictureField, withPicture } from '../../../../components/page-editor/upload-picture.ts';
import { editorHref, viewOf } from '../../../../components/page-editor/view.ts';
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
  uploadVersion,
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
  if (error instanceof Clash) return 'stale';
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

/** The picture field a post is for, and the block as its form was drawn. */
interface Field {
  key: PageKey;
  expected: number | null;
  base: string | null;
  block: string;
  field: string;
}

/** Refuses a post whose field could not be written, before anything is stored for it. */
async function checkField(client: pg.PoolClient, asked: Field): Promise<void> {
  const { key, expected, base, block, field } = asked;
  const draft = await getDraft(client, key);
  if (draft === null && expected !== null) throw new PictureRefusal('no_draft');
  if (base === null && draft !== null && draft.version !== expected) {
    throw new PictureRefusal('stale');
  }
  const blocks = (draft ?? (await currentRevision(client, key)))?.blocks ?? [];
  const held = blocks.find((each) => each.key === block);
  if (held === undefined || !hasPictureField(blocks, block, field)) {
    throw new PictureRefusal('not_found');
  }
  if (base !== null && baseOf(held) !== base) throw new PictureRefusal('stale');
}

/**
 * Stores the file and writes it into the field: the field checked first, so that nothing is stored for a post that
 * cannot be written; then the image stored; then, in one transaction, the draft read again and saved with the picture.
 * The image is deleted again when that transaction fails.
 */
async function store(
  context: APIContext,
  actor: Actor,
  key: PageKey,
  form: FormData,
): Promise<void> {
  const expected = textOf(form.get('expected')) === '' ? null : uploadVersion(form);
  const block = textOf(form.get('block'));
  const field = textOf(form.get('field'));
  const file = form.get('file');
  if (expected === undefined) throw new PictureRefusal('stale');
  const asked = { key, expected, base: baseIn(textOf(form.get('base'))), block, field };
  if (!BLOCK_KEY.test(block) || field === '' || field.length > 64) {
    throw new PictureRefusal('not_found');
  }
  if (file === null || typeof file === 'string' || file.size === 0) {
    throw new PictureRefusal('type');
  }

  const { pool } = context.locals.services();
  await asStaff(pool, actor, PERMISSION, (client) => checkField(client, asked));
  const stores = appStores();
  const stored = await onConnection(pool, (client) =>
    acceptImage({ client, stores, file, name: file.name, uploadedBy: actor.person }),
  );
  try {
    await asStaff(pool, actor, PERMISSION, async (client) => {
      // Read again: the whole list of blocks is then written against the version found here.
      const { draft } = await draftToSave(client, { ...asked, personId: actor.person });
      const blocks = withPicture(draft.blocks, block, field, stored.id);
      if (blocks === undefined) throw new PictureRefusal('not_found');
      await writeDraft(client, {
        key,
        blocks,
        expected: draft.version,
        personId: actor.person,
      });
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
    form = await readUploadForm(context.request, actor.person);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }

  const view = viewOf(context.url);
  const block = textOf(form.get('block'));
  /** The editor with the part the picture is for, in the language and the season it was opened in. */
  const back = (more: Readonly<Record<string, string>>): string =>
    editorHref(
      key,
      context.url,
      {
        part: BLOCK_KEY.test(block) ? block : undefined,
        text: view.text,
        season: view.season,
        state: view.state,
      },
      more,
    );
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
    return redirect(context, back({ error: `upload.${code}` }));
  }
  // The part comes back open: the description of its picture is written next.
  return redirect(context, back({ done: 'upload' }));
}) satisfies APIRoute;
