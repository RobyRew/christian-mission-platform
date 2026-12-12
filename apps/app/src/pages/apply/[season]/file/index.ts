/**
 * The file of a question (docs/slices/P1-12.md, decision 28 and ruling 48): `POST` only, for a signed-in
 * person. The form is `multipart/form-data` with `token` and `expected` (the application's version) as the
 * step was drawn with them, the question's key in `question`, `action` (`add` or `remove`), and the file in
 * `file`.
 *
 * In this order: the session, its verified address and its person; the season of the address; the cap, 413
 * before a byte is read for a body without `Content-Length` or with one above the larger of the two kinds'
 * limits and 64 KiB; the media type, 415; the limits, 429 with `Retry-After`, of the address (decision 15)
 * and of the person's uploads; the form, read through the counting reader; its token, which is inside the
 * body and can be read only here, before anything else of the form; the question, of the version the step was drawn with (the season's later one
 * for a draft, which the write then moves there), of the type `file` and not sensitive; the store. Each
 * refusal up to the form answers a page with its status and the way back, and so does a form with neither a
 * token nor a question that can be read, which names no place of the step to go back to. Before the store the
 * person's address is brought to the session's (ruling 70).
 *
 * Then the file is stored as a private asset, its type decided from its bytes and its size held to its
 * kind's, and made the answer in one transaction with its `document` row (`setFile`). A file stored for an
 * answer that could not then be written is deleted again; so is the file an answer named before, once nothing
 * names it. A deletion that fails is logged by the asset's id.
 *
 * Every other outcome answers 303 to the step, at the question, with the outcome in the address
 * (`outcomePath`), a refusal with the version the form was posted with (ruling 69): the endpoint draws no
 * step. A write that moved the draft to a later version of the questions
 * says there that they changed, as a save of a step does. An application that review has taken goes to the
 * season's page, which says where it stands. A question that a later version has dropped since the step was
 * drawn leads to the step, which says that its questions changed. An application, a season or a question that
 * is not there is 404. A failure that is no refusal is logged by its name and code under the route's pattern
 * and answers 503.
 *
 * The functions of `@platform/media` begin their own transactions, so each runs on a connection outside any;
 * one connection is held at a time.
 */
import type { APIContext, APIRoute } from 'astro';
import { ApplyError } from '@platform/apply/errors';
import { readFormToken } from '@platform/apply/token';
import { createLogger } from '@platform/core/log';
import { deleteAsset } from '@platform/media/assets';
import { AssetError, UploadError } from '@platform/media/errors';
import { acceptUpload } from '@platform/media/upload';
import { LANGUAGE_COOKIE, type Locale, resolveLocale } from '@platform/i18n';
import type pg from 'pg';

import {
  type ApplicantRequest,
  applicantRequest,
  applyServices,
  asOwn,
} from '../../../../applicant.ts';
import { bringAddress } from '../../../../components/application/address.ts';
import { filePage, type FilePageStatus } from '../../../../components/apply-file/answer.ts';
import {
  type FileOutcome,
  type FileRefused,
  isRefused,
  outcomePath,
  questionKeyOf,
  seasonPath,
  stepPath,
} from '../../../../components/apply-file/notice.ts';
import { type Place, readPlace, setFile } from '../../../../components/apply-file/store.ts';
import { type ApplySeason, seasonBySlug } from '../../../../components/apply/season.ts';
import { failureFields } from '../../../../database.ts';
import { takeApply } from '../../../../limit.ts';
import { seeOther } from '../../../../staff.ts';
import { appStores } from '../../../../stores.ts';
import {
  capUpload,
  mediaTypeOf,
  onConnection,
  readUploadForm,
  takeUpload,
  UPLOAD_MAX_BYTES,
  UploadRefusal,
  uploadVersion,
} from '../../../../upload.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/apply/[season]/file';

const log = createLogger({ service: 'app' });

/** The notice of each reason a token is not read (decision 16). */
const TOKEN_REFUSED = {
  form: 'token',
  signature: 'token',
  fast: 'fast',
  stale: 'old',
} as const satisfies Record<string, FileRefused>;

function notFound(): Response {
  return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}

/** The answer after a post: 303 to `path`, which the middleware writes from `seeOther`. */
function redirect(context: APIContext, path: string): Response {
  context.locals.seeOther = path;
  return seeOther(path);
}

/** Deletes the files of `assets`; one a row still names is kept, and a deletion that fails is logged. */
async function discard(
  context: APIContext,
  pool: pg.Pool,
  assets: readonly string[],
): Promise<void> {
  for (const asset of assets) {
    try {
      await onConnection(pool, (client) => deleteAsset({ client, stores: appStores(), id: asset }));
    } catch (error) {
      if (error instanceof AssetError && error.code === 'in_use') continue;
      log.warn('apply file not deleted', {
        route: ROUTE,
        requestId: context.locals.requestId,
        asset,
        ...failureFields(error),
      });
    }
  }
}

/** What a post did, and whether it moved the draft to a later version of the questions. */
interface Done {
  outcome: FileOutcome;
  moved: boolean;
}

/**
 * Stores the posted file and makes it the answer; the place is read first, so that nothing is stored for a
 * post that cannot be written.
 */
async function add(
  context: APIContext,
  pool: pg.Pool,
  place: Place,
  form: FormData,
): Promise<Done> {
  const file = form.get('file');
  if (file === null || typeof file === 'string' || file.size === 0) {
    return { outcome: 'empty', moved: false };
  }
  const { question } = await asOwn(pool, place.person, (client) => readPlace(client, place));
  const stored = await onConnection(pool, (client) =>
    acceptUpload({
      client,
      store: appStores().private,
      body: file.stream(),
      kinds: question.kinds,
      // The person's name for it goes into the row that says whose it is (setFile), not beside the asset.
      name: null,
      uploadedBy: place.person,
    }),
  );
  let set: Awaited<ReturnType<typeof setFile>>;
  try {
    set = await asOwn(pool, place.person, (client) => setFile(client, place, stored.id, file.name));
  } catch (error) {
    await discard(context, pool, [stored.id]);
    throw error;
  }
  await discard(context, pool, set.replaced);
  return { outcome: 'added', moved: set.moved };
}

/** Takes the file of a question away: its row and its answer, then the file. */
async function remove(context: APIContext, pool: pg.Pool, place: Place): Promise<Done> {
  const set = await asOwn(pool, place.person, (client) => setFile(client, place, null));
  await discard(context, pool, set.replaced);
  return { outcome: 'removed', moved: set.moved };
}

/** The refusal an error of a call stands for; `undefined` for an error that is no refusal of the step's. */
function refusalOf(error: unknown): FileRefused | undefined {
  if (error instanceof UploadError) return error.code === 'too_large' ? 'size' : 'type';
  if (error instanceof ApplyError) {
    if (error.code === 'stale') return 'stale';
    if (error.code === 'invalid') return 'required';
    if (error.code === 'email-held') return 'held';
  }
  return undefined;
}

/**
 * The answer of a post whose form was read. `unread` is the page of a form that names no question to take its
 * refusal to.
 */
async function answerForm(
  context: APIContext,
  a: {
    pool: pg.Pool;
    season: ApplySeason;
    request: ApplicantRequest;
    person: string;
    secret: Uint8Array;
    form: FormData;
    unread: () => Response;
  },
): Promise<Response> {
  const { form, season } = a;
  const key = questionKeyOf(form.get('question'));
  const expected = uploadVersion(form);
  const refuse = (outcome: FileRefused): Response => {
    if (key === undefined) return a.unread();
    // A form of another account, or one whose application changed, is drawn again as the step is now.
    const now = outcome === 'token' || outcome === 'stale';
    return redirect(
      context,
      outcomePath(season.slug, context.url, key, outcome, now ? {} : { expected }),
    );
  };

  const posted = form.get('token');
  const read = readFormToken(a.secret, typeof posted === 'string' ? posted : '', Date.now());
  if (!read.ok) return refuse(TOKEN_REFUSED[read.reason]);
  const { application, season: named, step } = read.claim;
  if (application === undefined || named !== season.slug || step !== 'season') {
    return refuse('token');
  }
  if (key === undefined) return notFound();
  const action = form.get('action');
  if (action !== 'add' && action !== 'remove') return refuse('token');
  if (expected === undefined) return refuse('stale');

  const place: Place = {
    person: a.person,
    season: season.id,
    application,
    expected,
    question: key,
  };
  try {
    await bringAddress(a.pool, a.request);
    const done =
      action === 'add'
        ? await add(context, a.pool, place, form)
        : await remove(context, a.pool, place);
    if (isRefused(done.outcome)) return refuse(done.outcome);
    return redirect(
      context,
      outcomePath(season.slug, context.url, key, done.outcome, { changed: done.moved }),
    );
  } catch (error) {
    const refused = refusalOf(error);
    if (refused !== undefined) return refuse(refused);
    if (error instanceof ApplyError && error.code === 'not-found') return notFound();
    if (error instanceof ApplyError && error.code === 'form-changed') {
      return redirect(context, stepPath(season.slug, context.url));
    }
    if (error instanceof ApplyError && error.code === 'not-editable') {
      return redirect(context, seasonPath(season.slug, context.url));
    }
    throw error;
  }
}

/** The guards in their order, then the answer of the form. */
async function answer(context: APIContext, request: ApplicantRequest): Promise<Response> {
  const { settings } = context.locals;
  const services = applyServices(settings, request.session.sub);
  const { pool } = context.locals.services();
  const season = await seasonBySlug(pool, context.params['season']);
  if (season === null) return notFound();
  const page = (status: FilePageStatus, retryAfter?: number): Response =>
    filePage(settings, request.locale, status, stepPath(season.slug, context.url), retryAfter);
  if (services === undefined) return page(503);
  // Without a verified address, or before the first step made the person, there is no application to put a
  // file in: the season's page says what to do (ruling 40).
  const { person } = request;
  if (request.email === undefined || person === undefined) {
    return redirect(context, seasonPath(season.slug, context.url));
  }

  if (capUpload(context.request, UPLOAD_MAX_BYTES) !== null) return page(413);
  if (mediaTypeOf(context.request) !== 'multipart/form-data') return page(415);
  const taken = takeApply(context, settings.trustedProxies);
  if (!taken.allowed) return page(429, taken.retryAfterSeconds);
  const limited = takeUpload(person);
  if (limited !== null) return page(429, Number(limited.headers.get('Retry-After') ?? '1'));
  let form: FormData;
  try {
    form = await readUploadForm(context.request, UPLOAD_MAX_BYTES);
  } catch (error) {
    if (error instanceof UploadRefusal) return page(error.status);
    throw error;
  }
  return answerForm(context, {
    pool,
    season,
    request,
    person,
    secret: services.secrets.form,
    form,
    unread: () => page(400),
  });
}

/** The language of an answer before the person's own could be read. */
function browserLocale(context: APIContext): Locale {
  return resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
}

export const POST = (async (context) => {
  let locale: Locale | undefined;
  try {
    const request = await applicantRequest({
      locals: context.locals,
      url: context.url,
      cookies: context.cookies,
      request: context.request,
      response: { headers: new Headers() },
    });
    ({ locale } = request);
    return await answer(context, request);
  } catch (error) {
    log.error('apply file failed', {
      route: ROUTE,
      requestId: context.locals.requestId,
      ...failureFields(error),
    });
    return filePage(
      context.locals.settings,
      locale ?? browserLocale(context),
      503,
      stepPath(encodeURIComponent(context.params['season'] ?? ''), context.url),
    );
  }
}) satisfies APIRoute;
