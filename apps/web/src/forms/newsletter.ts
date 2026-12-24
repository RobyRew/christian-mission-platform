/**
 * A post of the newsletter box (docs/slices/P1-S3.md, decisions 3 and 5): the guards of the contact form in
 * their order (docs/slices/P1-09.md, decision 8), with the box's own figures, and the one insert of
 * `@platform/contact/newsletter`.
 *
 * Two kinds of post reach `/newsletter`:
 * - the footer's hand-over (`step=hand-over`), which carries the address alone: the body and the field are
 *   checked, and the form is drawn again with the address, a fresh form token, the honeypot, the bot check and
 *   the consent sentence. Nothing is stored and nothing of the limit is spent.
 * - a sending from the form of the page, which passes every guard: body, form token, honeypot, fill time,
 *   field, limit, bot check, insert.
 *
 * Every sending that passes is answered by the same thanks view, whatever the address (decision 6). Nothing the
 * visitor typed and no token is logged: a refusal by its reason, a failure by its name and code (P-185).
 */
import { checkNewsletter, NEWSLETTER_FIELDS, submitNewsletter } from '@platform/contact/newsletter';
import { ContactStoreError } from '@platform/contact/submit';
import { createLogger } from '@platform/core/log';
import type { Queryable } from '@platform/db/context';

import { codeOf, failureFields, webDatabase } from '../database.ts';
import type { WebSettings } from '../settings.ts';
import { verifyChallenge } from '@platform/core/http/bot-check';
import { NEWSLETTER_BUCKET, takeFor } from './limit.ts';
import {
  CHALLENGE_FIELD,
  type FormNotice,
  type FormState,
  HONEYPOT_FIELD,
  type PostContext,
  type PostOptions,
  readFormBody,
  TOKEN_FIELD,
} from './post.ts';
import { issueToken, readToken } from './token.ts';

/** The most bytes of the box's body (decision 5): one address and the guards' fields. */
export const NEWSLETTER_BODY_MAX = 8_192;

/** The hidden field of the footer's form, and its one value. */
export const STEP_FIELD = 'step';
export const HAND_OVER = 'hand-over';

/** The action the widget is drawn with, and the vendor's answer has to name. */
export const NEWSLETTER_ACTION = 'newsletter';

/** The page of the box on the public site. */
export const NEWSLETTER_PATH = '/newsletter';

const defaultLog = createLogger({ service: 'web' });

const NO_VALUES: Readonly<Record<string, string>> = Object.freeze({});

/** The page without the form settings: the sentence that the form is not available. */
function unavailable(status: number): FormState {
  return {
    view: 'unavailable',
    status,
    token: undefined,
    values: NO_VALUES,
    errors: [],
    notice: 'unavailable',
    retryAfter: undefined,
  };
}

const THANKS: FormState = {
  view: 'thanks',
  status: 200,
  token: undefined,
  values: NO_VALUES,
  errors: [],
  notice: undefined,
  retryAfter: undefined,
};

/** What `/newsletter` draws before anything is posted: the form with a fresh token, or the sentence. */
export function freshNewsletter(
  settings: Pick<WebSettings, 'forms'>,
  now: number = Date.now(),
): FormState {
  const forms = settings.forms;
  if (forms === undefined) return unavailable(200);
  return {
    view: 'form',
    status: 200,
    token: issueToken('newsletter', forms.formSecret, now),
    values: NO_VALUES,
    errors: [],
    notice: undefined,
    retryAfter: undefined,
  };
}

/** The box's field as posted: its first value, or empty. */
function postedValues(body: URLSearchParams): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of NEWSLETTER_FIELDS) values[field] = body.get(field) ?? '';
  return values;
}

/** The name and code of a failure of the database. */
function storeFailure(error: unknown): { error: string; code: string | null } {
  if (error instanceof ContactStoreError) return { error: error.name, code: error.code };
  return { error: error instanceof Error ? error.name : typeof error, code: codeOf(error) };
}

/**
 * Runs the guards on a post to `/newsletter` and gives what the page draws. The page calls it when the method
 * is `POST`; the middleware has held the method and the origin before.
 */
export async function handleNewsletterPost(
  context: PostContext,
  options: PostOptions = {},
): Promise<FormState> {
  const { settings, locale, requestId } = context.locals;
  const log = (options.log ?? defaultLog).child({
    form: 'newsletter',
    ...(requestId === undefined ? {} : { requestId }),
  });
  const now = options.now ?? Date.now;
  const forms = settings.forms;
  if (forms === undefined) return unavailable(503);

  const again = (
    status: number,
    notice: FormNotice | undefined,
    values: Readonly<Record<string, string>>,
    extra: { errors?: FormState['errors']; retryAfter?: number } = {},
  ): FormState => ({
    view: 'form',
    status,
    token: issueToken('newsletter', forms.formSecret, now()),
    values,
    errors: extra.errors ?? [],
    notice,
    retryAfter: extra.retryAfter,
  });

  // The body.
  const body = await readFormBody(context.request, NEWSLETTER_BODY_MAX);
  if (body === 'media_type') return again(415, 'unreadable', NO_VALUES);
  if (body === 'too_large') return again(413, 'unreadable', NO_VALUES);
  const values = postedValues(body);

  // The footer's hand-over: the field alone, then the form beside its consent sentence.
  if (body.get(STEP_FIELD) === HAND_OVER) {
    const checked = checkNewsletter(values);
    if ('errors' in checked) return again(422, 'fields', values, { errors: checked.errors });
    return again(200, undefined, { email: checked.fields.email });
  }

  // The form token, of this form and signed under this deployment's secret.
  const token = readToken(body.get(TOKEN_FIELD), 'newsletter', forms.formSecret, now());
  if (token === 'invalid') {
    log.info('newsletter refused', { reason: 'token' });
    return again(400, 'send_again', values);
  }

  // The honeypot: the thanks view, a token of the bucket spent.
  if ((body.get(HONEYPOT_FIELD) ?? '') !== '') {
    takeFor(context, settings.trustedProxies ?? new Set(), options.bucket ?? NEWSLETTER_BUCKET);
    log.info('newsletter refused', { reason: 'honeypot' });
    return THANKS;
  }

  // The fill time, read from the token.
  if (token === 'too_fast' || token === 'expired') {
    log.info('newsletter refused', { reason: token });
    return again(400, 'fill_time', values);
  }

  // The field.
  const checked = checkNewsletter(values);
  if ('errors' in checked) return again(422, 'fields', values, { errors: checked.errors });

  // The limit per network address.
  const taken = takeFor(
    context,
    settings.trustedProxies ?? new Set(),
    options.bucket ?? NEWSLETTER_BUCKET,
  );
  if (!taken.allowed) {
    log.info('newsletter refused', { reason: 'limit' });
    return again(429, 'limit', values, { retryAfter: Math.max(1, taken.retryAfterSeconds) });
  }

  // The bot check, without the visitor's address.
  const challenge = await verifyChallenge(body.get(CHALLENGE_FIELD) ?? '', {
    secret: forms.secret,
    origin: forms.botCheckOrigin,
    action: NEWSLETTER_ACTION,
    hostname: new URL(settings.origin).hostname,
    idempotencyKey: token.submission,
    log,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  if (challenge === 'unavailable') return again(503, 'bot_check_unavailable', values);
  if (challenge === 'fail') {
    log.info('newsletter refused', { reason: 'bot_check' });
    return again(400, 'bot_check', values);
  }

  // The insert: `stored` and `duplicate` both thank.
  let database: Queryable | undefined;
  try {
    database = options.database ?? webDatabase().pool?.();
  } catch (error) {
    log.error('newsletter store failed', { work: 'database', ...failureFields(error) });
    return again(503, 'store', values);
  }
  if (database === undefined) return again(503, 'store', values);
  try {
    await submitNewsletter(database, {
      id: token.submission,
      email: checked.fields.email,
      locale,
    });
  } catch (error) {
    log.error('newsletter store failed', { work: 'submit', ...storeFailure(error) });
    return again(503, 'store', values);
  }
  return THANKS;
}
