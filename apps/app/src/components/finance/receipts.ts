/**
 * The photographs of receipts at the endpoints of the money pages (docs/slices/P3-02.md, FIN-07): a new
 * capture (a photograph and the code's text), whether its reading is still awaited, a photograph added to an expense,
 * and one photograph served to whoever reads it.
 *
 * Receiving, in the order of src/upload.ts: the cap (413 before a byte is read), the media type (415), the
 * person's uploads (429), the form through the counting reader; then the photograph is stored as a private
 * file of the kind its bytes say (an image or a PDF), and the rows are written under `expenses.enter`, with
 * the job that has the reading service read it when one is on: the worker asks it, and no form waits for it. A file stored for a row that could not take it is deleted again. Every outcome but
 * a refused body answers 303: a capture to the form of the new expense it fills (`?capture=`), anything else
 * back to its page, with `?done=receipt.<action>` or `?error=receipt.<code>`.
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { createLogger } from '@platform/core/log';
import { getAsset, type MediaAsset, originalKey } from '@platform/media/assets';
import { UploadError } from '@platform/media/errors';
import { privateFileHeaders } from '@platform/media/serve';
import { acceptUpload } from '@platform/media/upload';
import { FinanceError } from '@platform/season/finance/errors';
import {
  addReceiptPhoto,
  readCodeText,
  readingWaits,
  receiptPhotoFile,
  recordCapture,
} from '@platform/season/finance/receipts';

import { failureFields } from '../../database.ts';
import { asStaff, seeOther } from '../../staff.ts';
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
import { bare, privateImage } from '../showcase/pictures.ts';
import { withQuery } from '../staff/paths.ts';
import { discardAsset } from '../tasks/attachment.ts';
import { readerOn } from './reader.ts';

const log = createLogger({ service: 'app' });

/** The largest body of a receipt: an image's or a PDF's, whichever is larger, and the form. */
export const RECEIPT_UPLOAD_MAX_BYTES = Math.max(UPLOAD_MAX_BYTES, PDF_UPLOAD_MAX_BYTES);

/** Where a capture is for: a season's pot or a team; nothing when the form names neither. */
export type CapturePlace = { season: string | null; team: string | null } | undefined;

/**
 * The form of an upload, or the answer that refuses its body; also read by the expense kept for offline
 * writing (docs/slices/P3-06.md, choice 5).
 */
export async function uploadForm(
  context: Pick<APIContext, 'request'>,
  person: string,
): Promise<FormData | Response> {
  const capped = capUpload(context.request, RECEIPT_UPLOAD_MAX_BYTES);
  if (capped !== null) return capped;
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return plainRefusal(415);
  const limited = takeUpload(person);
  if (limited !== null) return limited;
  try {
    return await readUploadForm(context.request, person, RECEIPT_UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return plainRefusal(error.status);
    throw error;
  }
}

/** The 303 to `path` with `parameters`, the page's `?lang=` kept. */
function answerTo(context: APIContext, path: string, parameters: Record<string, string>): Response {
  const target = withQuery(path, context.url, parameters);
  context.locals.seeOther = target;
  return seeOther(target);
}

/**
 * The photograph of a form, or nothing when no file was chosen. A form may ask for it twice under one name, by
 * the camera and by the files of the device (components/finance/PhotoPick.astro): the first that holds one.
 */
export function photoOf(form: FormData): File | undefined {
  for (const file of form.getAll('photo')) {
    if (typeof file !== 'string' && file.size > 0) return file;
  }
  return undefined;
}

/** Stores the photograph as a private file of the person; the error code of the answer when it is refused. */
export async function store(
  context: Pick<APIContext, 'locals'>,
  photo: File,
  person: string,
  route: string,
): Promise<{ id: string; contentType: string } | { refused: 'type' | 'failed' } | Response> {
  try {
    const accepted = await onConnection(context.locals.services().pool, (client) =>
      acceptUpload({
        client,
        store: appStores().private,
        body: photo.stream(),
        kinds: ['image', 'pdf'],
        name: null,
        uploadedBy: person,
      }),
    );
    return { id: accepted.id, contentType: accepted.contentType };
  } catch (error) {
    if (error instanceof UploadError) {
      return error.code === 'too_large' ? plainRefusal(413) : { refused: 'type' };
    }
    log.error('receipt upload failed', {
      route,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return { refused: 'failed' };
  }
}

/** The code of `?error=receipt.<code>` for a refusal of the rules. */
function refusalCodeOf(error: unknown): string | undefined {
  return error instanceof FinanceError ? error.code : undefined;
}

/**
 * Receives a capture of `actor`: the photograph in `photo`, the code's text in `code`, the place `place`
 * reads from the form. Leads to `next` with `?capture=<id>`, or back to `back` with
 * `?error=receipt.<code>`; both keep the parameters `keep` names (the season the panel's page shows).
 */
export async function receiveCapture(
  context: APIContext,
  options: {
    route: string;
    actor: Actor;
    place: (form: FormData) => CapturePlace;
    back: string;
    next: string;
    keep?: Readonly<Record<string, string>> | undefined;
  },
): Promise<Response> {
  const { actor, route } = options;
  const form = await uploadForm(context, actor.person);
  if (form instanceof Response) return form;
  const where = { route, requestId: context.locals.requestId };
  const keep = options.keep ?? {};
  const back = (code: string): Response =>
    answerTo(context, options.back, { ...keep, error: `receipt.${code}` });

  let code: string | null;
  try {
    code = readCodeText(form.get('code'));
  } catch {
    return back('code');
  }
  const place = options.place(form);
  if (place === undefined) return back('place');
  const photo = photoOf(form);
  if (photo === undefined && code === null) return back('empty');

  let stored: { id: string; contentType: string } | undefined;
  if (photo !== undefined) {
    const result = await store(context, photo, actor.person, route);
    if (result instanceof Response) return result;
    if ('refused' in result) return back(result.refused);
    stored = result;
  }
  const { pool } = context.locals.services();
  let capture: string;
  try {
    capture = await asStaff(pool, actor, 'expenses.enter', (client) =>
      recordCapture(client, {
        season: place.season,
        team: place.team,
        asset: stored?.id ?? null,
        code,
        // An image is all the reading service reads; a PDF leaves the fields to the person.
        read: stored?.contentType.startsWith('image/') === true && readerOn(),
      }),
    );
  } catch (error) {
    await discardAsset(pool, stored?.id, where);
    const refused = refusalCodeOf(error);
    if (refused !== undefined) return back(refused);
    log.error('receipt capture failed', { ...where, ...failureFields(error) });
    return back('failed');
  }
  return answerTo(context, options.next, { ...keep, capture });
}

/**
 * Receives a photograph of `actor` for the expense `expense`, which its author is still revising; leads back
 * to `back` with `?done=receipt.add` or `?error=receipt.<code>`.
 */
export async function receiveReceiptPhoto(
  context: APIContext,
  options: { route: string; actor: Actor; expense: string; back: string },
): Promise<Response> {
  const { actor, route } = options;
  const form = await uploadForm(context, actor.person);
  if (form instanceof Response) return form;
  const where = { route, requestId: context.locals.requestId };
  const back = (parameters: Record<string, string>): Response =>
    answerTo(context, options.back, parameters);
  const photo = photoOf(form);
  if (photo === undefined) return back({ error: 'receipt.empty' });
  const result = await store(context, photo, actor.person, route);
  if (result instanceof Response) return result;
  if ('refused' in result) return back({ error: `receipt.${result.refused}` });
  const { pool } = context.locals.services();
  try {
    await asStaff(pool, actor, 'expenses.enter', (client) =>
      addReceiptPhoto(client, { expense: options.expense, asset: result.id }),
    );
  } catch (error) {
    await discardAsset(pool, result.id, where);
    const refused = refusalCodeOf(error);
    if (refused !== undefined) return back({ error: `receipt.${refused}` });
    log.error('receipt upload failed', { ...where, ...failureFields(error) });
    return back({ error: 'receipt.failed' });
  }
  return back({ done: 'receipt.add' });
}

/**
 * One photograph the reader reads under `money.view`, of the team `team` when the address names one: an
 * image as its WebP copy, which carries no metadata of the phone (the slice's choice 5), a PDF as itself.
 * 404 for one out of reach, of another team, or an image whose copy is not made yet.
 */
export async function serveReceipt(
  context: APIContext,
  options: { route: string; actor: Actor; receipt: string; team?: string | undefined },
): Promise<Response> {
  const { pool } = context.locals.services();
  try {
    const asset = await asStaff(
      pool,
      options.actor,
      'money.view',
      async (client): Promise<MediaAsset | null> => {
        const file = await receiptPhotoFile(client, options.receipt);
        if (file === null || (options.team !== undefined && file.team !== options.team))
          return null;
        return getAsset(client, file.asset);
      },
    );
    if (asset === null) return bare(404);
    if (asset.kind === 'image') return await privateImage(asset);
    if (asset.kind !== 'pdf') return bare(404);
    const file = await appStores().private.get(originalKey(asset.id));
    if (file === null) return bare(404);
    return new Response(file.body, {
      status: 200,
      headers: { ...privateFileHeaders(asset), 'Content-Length': String(file.size) },
    });
  } catch (error) {
    log.error('receipt failed', {
      route: options.route,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}

/**
 * Whether the reading of the person's own capture is still awaited, for the form that waits beside it
 * (components/finance/ReceiptRead.astro): `{"waiting":true}` or `{"waiting":false}`, and nothing of what was
 * read. 404 for a capture out of reach, of another team, or already entered.
 */
export async function serveReading(
  context: APIContext,
  options: { route: string; actor: Actor; capture: string; team?: string | undefined },
): Promise<Response> {
  try {
    const waiting = await asStaff(
      context.locals.services().pool,
      options.actor,
      'expenses.enter',
      (client) => readingWaits(client, options.capture, options.team),
    );
    return Response.json({ waiting }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (refusalCodeOf(error) !== undefined) return bare(404);
    log.error('receipt reading failed', {
      route: options.route,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return bare(500);
  }
}
