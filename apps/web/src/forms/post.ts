/**
 * A post of the contact form or of the form to propose a location (docs/slices/P1-09.md, decision 8): the
 * guards in their order, the cheapest first, and what the page draws after each.
 *
 * The middleware has already held the method and the origin (step 1). Here: the body (step 2), the form
 * token (3), the honeypot (4), the fill time (5), the fields (6), the limit per address (7), the bot check
 * (8) and the insert (9). No step before the bot check calls the vendor, and none before the fields reads
 * the database.
 *
 * Nothing the visitor typed, no token and no address is logged: a refusal is logged by its reason, a
 * failure by its name and code (P-185).
 */
import {
  checkLocation,
  checkMessage,
  type ContactKind,
  type FieldError,
  type LocationFields,
  type MessageFields,
} from '@platform/contact/fields';
import { ContactStoreError, readRoutes, submitContact } from '@platform/contact/submit';
import { createLogger, type Logger } from '@platform/core/log';
import type { TokenBucket } from '@platform/core/http/rate-limit';
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';

import { codeOf, failureFields, webDatabase } from '../database.ts';
import type { WebForms, WebSettings } from '../settings.ts';
import { isTestSecret, verifyChallenge } from '@platform/core/http/bot-check';
import { FORM_BUCKET, type LimitContext, takeFor } from './limit.ts';
import { issueToken, readToken } from './token.ts';

/** The most bytes of a body read (step 2); a longer body is answered 413 and not read further. */
export const FORM_BODY_MAX = 131_072;

/** The only content type a form post may have (step 2). */
const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded';

/** The hidden field that holds the form token (step 3). */
export const TOKEN_FIELD = 'form_token';

/** The honeypot: a text field out of view that a person leaves empty (step 4). */
export const HONEYPOT_FIELD = 'website';

/** The field the bot check's widget puts its token in (step 8). */
export const CHALLENGE_FIELD = 'cf-turnstile-response';

/** The fields of each form as it posts them, in the order the form shows them. */
export const FORM_FIELDS: Readonly<Record<ContactKind, readonly string[]>> = {
  message: ['name', 'email', 'route', 'body'],
  // `region` and `reason` are asked no more; a form drawn before still posts them.
  location: [
    'site',
    'siteDetail',
    'country',
    'countryOther',
    'region',
    'place',
    'aim',
    'reason',
    'name',
    'email',
    'phone',
  ],
};

/** The action the widget of each form is drawn with, and the vendor's answer has to name (decision 10). */
export const CHALLENGE_ACTIONS: Readonly<Record<ContactKind, string>> = {
  message: 'contact',
  location: 'location',
};

/**
 * The sentence above the form, as the page draws it:
 * - `unreadable`: the body could not be read, too large or of another type (step 2); nothing typed is drawn
 *   back, so its sentence does not say that it is still there.
 * - `send_again`: the form token could not be read (step 3); what was typed is drawn back.
 * - `fill_time`: sent faster than a person fills it, or from a drawing older than a day (step 5).
 * - `fields`: a field is at fault; each fault is under its field and in the summary (step 6).
 * - `limit`: too many posts from the address (step 7).
 * - `bot_check`: the bot check refused the post (step 8).
 * - `bot_check_unavailable`: the bot check did not answer (step 8).
 * - `store`: the database did not take the message (step 9).
 * - `unavailable`: the deployment has no form settings, so the form is not drawn.
 */
export type FormNotice =
  | 'unreadable'
  | 'send_again'
  | 'fill_time'
  | 'fields'
  | 'limit'
  | 'bot_check'
  | 'bot_check_unavailable'
  | 'store'
  | 'unavailable';

/** What a form page draws, and the status it answers with. */
export interface FormState {
  /** `form`: the form, with `values` and `errors`; `thanks`: the thanks view; `unavailable`: no form. */
  view: 'form' | 'thanks' | 'unavailable';
  /** The status the page sets on its answer. */
  status: number;
  /** A fresh form token for the form drawn, made for this drawing; `undefined` when no form is drawn. */
  token: string | undefined;
  /** What the visitor typed, by the field's name, to draw again; only the fields of the form. */
  values: Readonly<Record<string, string>>;
  /** The faults of the fields, in the order of the form. */
  errors: readonly FieldError[];
  /** The sentence above the form, when there is one. */
  notice: FormNotice | undefined;
  /** For status 429: the whole seconds the page sends as `Retry-After`. */
  retryAfter: number | undefined;
}

/** What `handleContactPost` reads of a request: the page's `Astro` object holds all of it. */
export interface PostContext extends LimitContext {
  readonly locals: {
    readonly settings: WebSettings;
    readonly locale: Locale;
    readonly requestId?: string;
  };
}

/** What a caller may put in place of the process's own: the tests do. */
export interface PostOptions {
  /** The connection of the role `web_ro`; the process's pool by default. */
  database?: Queryable;
  /** Passed to the bot check; the global `fetch` by default. */
  fetch?: typeof fetch;
  /** The limit's bucket; the process's one by default. */
  bucket?: TokenBucket;
  /** The clock in milliseconds; `Date.now` by default. */
  now?: () => number;
  /** Where refusals and failures are logged. */
  log?: Logger;
}

/** The log of this module when the caller gives none. */
const defaultLog = createLogger({ service: 'web' });

/** Whether the line about the vendor's test keys was written in this process. */
let testKeysNoted = false;

/** Writes once in the process that the bot check runs on the vendor's test keys (decision 10). */
function noteTestKeys(forms: WebForms, log: Logger): void {
  if (testKeysNoted || !isTestSecret(forms.secret)) return;
  testKeysNoted = true;
  log.warn('bot check on test keys');
}

const NO_VALUES: Readonly<Record<string, string>> = Object.freeze({});

/**
 * What a page draws before anything is posted: the form with a fresh token, or the sentence that the form
 * is not available when the deployment has no form settings. `status` is 200 either way.
 */
export function freshState(
  kind: ContactKind,
  settings: Pick<WebSettings, 'forms'>,
  now: number = Date.now(),
): FormState {
  const forms = settings.forms;
  if (forms === undefined) {
    return {
      view: 'unavailable',
      status: 200,
      token: undefined,
      values: NO_VALUES,
      errors: [],
      notice: 'unavailable',
      retryAfter: undefined,
    };
  }
  noteTestKeys(forms, defaultLog);
  return {
    view: 'form',
    status: 200,
    token: issueToken(kind, forms.formSecret, now),
    values: NO_VALUES,
    errors: [],
    notice: undefined,
    retryAfter: undefined,
  };
}

/** The essence of a content type, in lower case and without its parameters. */
function mediaType(contentType: string | null): string {
  const [essence = ''] = (contentType ?? '').split(';');
  return essence.trim().toLowerCase();
}

/**
 * The body of a form post, read up to `maxBytes`: `media_type` when its content type is not
 * `application/x-www-form-urlencoded` (nothing is read), `too_large` when it holds more than `maxBytes`
 * (a `Content-Length` above it is refused before anything is read, and a body without one is read no
 * further than the chunk that passes the limit).
 */
export async function readFormBody(
  request: Request,
  maxBytes: number,
): Promise<URLSearchParams | 'too_large' | 'media_type'> {
  if (mediaType(request.headers.get('content-type')) !== FORM_MEDIA_TYPE) return 'media_type';
  const declared = request.headers.get('content-length');
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) {
    return 'too_large';
  }
  const stream = request.body;
  if (stream === null) return new URLSearchParams();

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      // The rest is not read: the stream is cancelled, which tells its source to stop.
      await reader.cancel().catch(() => undefined);
      return 'too_large';
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
}

/** The fields of the form of `kind` as posted, each its first value, or empty when not posted. */
function postedValues(body: URLSearchParams, kind: ContactKind): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of FORM_FIELDS[kind]) values[field] = body.get(field) ?? '';
  return values;
}

/** The process's pool of the role `web_ro`, or `undefined` when it reads no database. */
function processDatabase(): Queryable | undefined {
  return webDatabase().pool?.();
}

/**
 * Runs the guards of decision 8 on a post to the form of `kind` and gives what the page draws. The page
 * calls it when the method is `POST`; the middleware has held the method and the origin before.
 */
export async function handleContactPost(
  context: PostContext,
  kind: ContactKind,
  options: PostOptions = {},
): Promise<FormState> {
  const { settings, locale, requestId } = context.locals;
  const log = (options.log ?? defaultLog).child({
    form: kind,
    ...(requestId === undefined ? {} : { requestId }),
  });
  const now = options.now ?? Date.now;
  const forms = settings.forms;

  // Without the form settings no form is drawn, and a post is answered as the donate action is without
  // its setting (P-49): 503 with the sentence that the form is not available.
  if (forms === undefined) {
    return {
      view: 'unavailable',
      status: 503,
      token: undefined,
      values: NO_VALUES,
      errors: [],
      notice: 'unavailable',
      retryAfter: undefined,
    };
  }
  noteTestKeys(forms, log);

  /** The form drawn again with `values`, a fresh token, and the status and sentence given. */
  const again = (
    status: number,
    notice: FormNotice,
    values: Readonly<Record<string, string>>,
    extra: { errors?: readonly FieldError[]; retryAfter?: number } = {},
  ): FormState => ({
    view: 'form',
    status,
    token: issueToken(kind, forms.formSecret, now()),
    values,
    errors: extra.errors ?? [],
    notice,
    retryAfter: extra.retryAfter,
  });

  const thanks: FormState = {
    view: 'thanks',
    status: 200,
    token: undefined,
    values: NO_VALUES,
    errors: [],
    notice: undefined,
    retryAfter: undefined,
  };

  // Step 2: the body.
  const body = await readFormBody(context.request, FORM_BODY_MAX);
  if (body === 'media_type') return again(415, 'unreadable', NO_VALUES);
  if (body === 'too_large') return again(413, 'unreadable', NO_VALUES);
  const values = postedValues(body, kind);

  // Step 3: the form token, of this form and signed under this deployment's secret.
  const token = readToken(body.get(TOKEN_FIELD), kind, forms.formSecret, now());
  if (token === 'invalid') {
    log.info('contact refused', { reason: 'token' });
    return again(400, 'send_again', values);
  }

  // Step 4: the honeypot. The answer is the thanks view, so a bot learns nothing from it; the post is
  // counted against its address all the same.
  if ((body.get(HONEYPOT_FIELD) ?? '') !== '') {
    takeFor(context, settings.trustedProxies ?? new Set(), options.bucket ?? FORM_BUCKET);
    log.info('contact refused', { reason: 'honeypot' });
    return thanks;
  }

  // Step 5: the fill time, read from the token.
  if (token === 'too_fast' || token === 'expired') {
    log.info('contact refused', { reason: token });
    return again(400, 'fill_time', values);
  }
  const submission = token.submission;

  // Step 6: the fields. The routes a message may take are the listed ones, read from the database.
  const database = (() => {
    try {
      return options.database ?? processDatabase();
    } catch (error) {
      log.error('contact store failed', { work: 'database', ...failureFields(error) });
      return undefined;
    }
  })();
  if (database === undefined) return again(503, 'store', values);

  let checked: { fields: MessageFields | LocationFields } | { errors: FieldError[] };
  if (kind === 'message') {
    let routes: string[];
    try {
      routes = (await readRoutes(database)).map((route) => route.key);
    } catch (error) {
      log.error('contact store failed', { work: 'routes', ...storeFailure(error) });
      return again(503, 'store', values);
    }
    checked = checkMessage(values, routes);
  } else {
    checked = checkLocation(values);
  }
  if ('errors' in checked) return again(422, 'fields', values, { errors: checked.errors });

  // Step 7: the limit per address.
  const taken = takeFor(
    context,
    settings.trustedProxies ?? new Set(),
    options.bucket ?? FORM_BUCKET,
  );
  if (!taken.allowed) {
    log.info('contact refused', { reason: 'limit' });
    return again(429, 'limit', values, { retryAfter: Math.max(1, taken.retryAfterSeconds) });
  }

  // Step 8: the bot check.
  const challenge = await verifyChallenge(body.get(CHALLENGE_FIELD) ?? '', {
    secret: forms.secret,
    origin: forms.botCheckOrigin,
    action: CHALLENGE_ACTIONS[kind],
    hostname: new URL(settings.origin).hostname,
    idempotencyKey: submission,
    log,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  if (challenge === 'unavailable') return again(503, 'bot_check_unavailable', values);
  if (challenge === 'fail') {
    log.info('contact refused', { reason: 'bot_check' });
    return again(400, 'bot_check', values);
  }

  // Step 9: the insert. A submission id seen before is a duplicate, which stores nothing and thanks all
  // the same: the visitor's first post was stored.
  try {
    await submitContact(database, { id: submission, kind, locale, fields: checked.fields });
  } catch (error) {
    log.error('contact store failed', { work: 'submit', ...storeFailure(error) });
    return again(503, 'store', values);
  }
  return thanks;
}

/** The name and code of a failure of the database, read from a `ContactStoreError` or any other error. */
function storeFailure(error: unknown): { error: string; code: string | null } {
  if (error instanceof ContactStoreError) return { error: error.name, code: error.code };
  return { error: error instanceof Error ? error.name : typeof error, code: codeOf(error) };
}
