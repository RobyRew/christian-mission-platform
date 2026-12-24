/**
 * What every request to this service passes through (docs/slices/P0-02c.md, docs/slices/P0-10.md): a
 * request id, the content policy header, and the guard of the route it reached. A route that is not in the
 * manifest is refused here, before any of its code runs.
 *
 * The settings are read at the first request; the pool, the session helper, the second-factor answers, the
 * receiver of the provider's events and the sign-in bucket are made at the first request that needs them
 * (part 2, decision 25), once per process. The probe of `/healthz` reads the settings and makes nothing
 * else, so it opens no connection.
 */
import { type TokenBucket, tooManyRequests } from '@platform/core/http/rate-limit';
import { answerPolicy, type PolicyOptions } from '@platform/core/http/headers';
import { checkOrigin } from '@platform/core/http/origin-check';
import { requestId } from '@platform/core/http/request-id';
import { IDENTITY_PATHS } from '@platform/core/identity';
import { createLogger } from '@platform/core/log';
import { loadActor } from '@platform/db/actor';
import { isLocale, LANGUAGE_PARAMETER } from '@platform/i18n';
import type { APIContext } from 'astro';
import { defineMiddleware, sequence } from 'astro:middleware';
import type pg from 'pg';

import { savedLocale } from './applicant.ts';
import { withSessionFactor } from './components/portal/load.ts';
import { appPool, failureFields } from './database.ts';
import { eventActivation } from './activation.ts';
import { factorCache, type FactorCache, managementFactors } from './factors.ts';
import {
  guard,
  type Loaders,
  type Outcome,
  refusal,
  type Refusal,
  type Session,
  wouldOpen,
} from './guard.ts';
import {
  inviteBuckets,
  type LinkBuckets,
  linkBuckets,
  signInBucket,
  takeLink,
  takeSignIn,
} from './limit.ts';
import { requestLoaders } from './loaders.ts';
import { toPublicSite } from './pages/index.ts';
import { idpReceiver } from './receiver.ts';
import { type Params, type RouteEntry, routeOf } from './routes.ts';
import { admits, type AppAuth, createAuth } from './session.ts';
import { passToken } from './pass.ts';
import { type AppSettings, loadSettings } from './settings.ts';
import { seeOther } from './staff.ts';
import { secondFactorOf, STEP_UP_PATH } from './step-up.ts';

/** What the routes of this process share, made once at the first request that needs one of them. */
export interface AppServices {
  pool: pg.Pool;
  auth: AppAuth;
  /** The second-factor answers kept per account (decision 21). */
  factors: FactorCache;
  /** The receiver of the provider's webhook (decision 23). */
  receiver: (request: Request) => Promise<Response>;
  /** The bucket of the sign-in and the callback (decision 26). */
  signIns: TokenBucket;
  /**
   * The buckets of the linked addresses (docs/slices/P2-15.md, choice 11), apart from the sign-in's: by
   * address and token, and by address alone.
   */
  links: LinkBuckets;
  /**
   * The buckets of the page of an invitation's link (docs/hardening.md, review H6, P1-S5.5), apart from the
   * links': by address and token, and by address alone. The page takes one more for a wrong typed address.
   */
  invites: LinkBuckets;
  /** Whether the deployment admits an account (decision 32). */
  admits: (sub: string) => boolean;
}

const log = createLogger({ service: 'app' });

let settingsRead: AppSettings | undefined;

/**
 * The settings, read at the first request and kept. A setting at fault fails every request, the health
 * probe included, so a deployment with a wrong environment is not put into service; it is read again at
 * each request until it is right.
 */
function settingsOf(): AppSettings {
  settingsRead ??= loadSettings(process.env);
  return settingsRead;
}

let policyMade: ReturnType<typeof answerPolicy> | undefined;
let formPolicyMade: ReturnType<typeof answerPolicy> | undefined;

/**
 * The pages that draw the bot check's widget (docs/slices/P1-19.md, rule 4), whose policy alone names the
 * vendor's origin, when the deployment has its keys.
 */
const BOT_CHECKED: ReadonlySet<string> = new Set(['/apply/[season]', '/applications']);

/**
 * The policy an answer leaves with, from the one it came back with, its content type, its status and
 * whether it has a body; `null` leaves the answer's header as it is. The same options for every answer of
 * this process, but the bot check's origin, which the pages of `BOT_CHECKED` name beside them; the public site's origin is named in `form-action`, where the sign-out's redirects end
 * (decision 27).
 */
function policyOf(pattern: string): ReturnType<typeof answerPolicy> {
  const settings = settingsOf();
  const options: PolicyOptions = {
    service: 'app',
    identityOrigin: settings.identityOrigin,
    webOrigin: settings.webOrigin,
    ...(settings.chatOrigin === undefined ? {} : { chatOrigin: settings.chatOrigin }),
  };
  if (settings.botCheck !== undefined && BOT_CHECKED.has(pattern)) {
    formPolicyMade ??= answerPolicy({ ...options, botCheckOrigin: settings.botCheck.origin });
    return formPolicyMade;
  }
  policyMade ??= answerPolicy(options);
  return policyMade;
}

let servicesMade: AppServices | undefined;

/** The services of the process, made at the first call. Making them opens no connection. */
function servicesOf(): AppServices {
  if (servicesMade === undefined) {
    const settings = settingsOf();
    const pool = appPool(settings);
    const auth = createAuth(settings, pool, log);
    const reader = managementFactors(settings.idp.reader);
    const factors = factorCache({ reader });
    const allowed = settings.allowedSubs;
    const admitted = (sub: string): boolean => admits(allowed, sub);
    servicesMade = {
      pool,
      auth,
      factors,
      receiver: idpReceiver({
        signingKey: settings.idp.webhookSigningKey,
        auth,
        factors,
        logger: log,
        // docs/slices/P1-02.md, part 2, ruling 16: a waiting staff role is activated on the provider's event.
        activate: eventActivation({ pool, reader, logger: log, settings }),
        ...(allowed === undefined ? {} : { admits: admitted }),
      }),
      signIns: signInBucket(),
      links: linkBuckets(),
      invites: inviteBuckets(),
      admits: admitted,
    };
  }
  return servicesMade;
}

/** The routes whose every request takes a token of the sign-in bucket before its handler runs. */
const LIMITED: ReadonlySet<string> = new Set([
  IDENTITY_PATHS.signIn,
  STEP_UP_PATH,
  IDENTITY_PATHS.callback,
]);

/**
 * The routes a link of an email or a calendar opens without a session, whose every request takes a token of
 * the links' bucket before its handler runs (docs/slices/P2-15.md, choice 11).
 */
const LINKED: ReadonlySet<string> = new Set(['/feeds/[token].ics', '/unsubscribe']);

/** The page of an invitation's link to a role, whose every request takes a token of its own buckets. */
const INVITATION = '/invite/[token]';

/** The proxy's id of the request when it is in form, a new one otherwise; sent back with the answer. */
const requestIds = defineMiddleware(async (context, next) => {
  const id = requestId(context.request.headers.get('x-request-id'));
  context.locals.requestId = id;
  const response = await next();
  response.headers.set('X-Request-Id', id);
  return response;
});

/**
 * The policy of each answer (docs/slices/P0-10.md, decision 4), `X-Robots-Tag: noindex` on every
 * answer, and `Cache-Control: no-store` on every answer that sets no caching of its own, whatever wrote it (docs/slices/P1-01.md, part 2): nothing of this service is for a search engine,
 * and a redirect, a refusal or a 429 of the guard carries no header of a page. A page comes back with the policy the
 * framework wrote for it, its scripts and styles by their hashes, and leaves with that policy completed.
 * An answer without a policy leaves with the directives that need no page. An answer that is not a page and
 * has a policy of its own, such as a published file, keeps it and leaves with those directives beside it.
 *
 * A 404 or a 500 without a body keeps the header it came back with (docs/slices/P1-04.md, ruling 21): the
 * framework answers such an answer of a page with the site's error page and keeps the first answer's
 * headers over the page's, so a policy set here would replace the error page's completed one. An
 * endpoint's bodyless 404 then leaves with the policy the server sets on every answer (ruling 20).
 */
const policy = defineMiddleware(async (context, next) => {
  const response = await next();
  const decided = policyOf(context.routePattern)({
    policy: response.headers.get('Content-Security-Policy'),
    contentType: response.headers.get('Content-Type'),
    status: response.status,
    bodyless: response.body === null,
  });
  if (decided !== null) response.headers.set('Content-Security-Policy', decided);
  response.headers.set('X-Robots-Tag', 'noindex');
  // Nothing of this service is for a shared cache (docs/slices/P1-02.md, part 2, ruling 42): an answer that
  // says nothing of caching, such as a redirect, a 429 or the session helper's 302 to the provider with
  // the pending session's cookies, leaves marked not to be stored. An answer that set its own keeps it.
  if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
  return response;
});

/** A refusal a browser's read is shown a page for (docs/slices/P1-12.md, ruling 51). */
export interface Refused {
  status: 403 | 404 | 503;
  error: Extract<
    Refusal,
    'not-found' | 'forbidden' | 'second-factor' | 'recent-sign-in' | 'identity-provider-unavailable'
  >;
  /** With `forbidden` on a page of the panel: a staff role of the reader that waits would open it. */
  roleWaits?: true;
}

/** The page that draws a refusal (src/pages/refused.astro). */
const REFUSED_PATH = '/refused';

/**
 * The refusal a page is drawn for: of a read by a browser, which asks for HTML, and of a kind that has words
 * of its own. Every other answer stays the one word.
 */
function refusedPage(request: Request, outcome: Outcome): Refused | undefined {
  if (outcome.pass || 'redirect' in outcome) return undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') return undefined;
  if (!(request.headers.get('accept') ?? '').toLowerCase().includes('text/html')) return undefined;
  const { status, error } = outcome;
  switch (error) {
    case 'not-found':
      return status === 404 ? { status, error } : undefined;
    case 'forbidden':
    case 'second-factor':
    case 'recent-sign-in':
      return status === 403 ? { status, error } : undefined;
    case 'identity-provider-unavailable':
      return status === 503 ? { status, error } : undefined;
    default:
      return undefined;
  }
}

/**
 * Whether the page of the panel the reader was refused would open with their staff roles that wait for the
 * second factor (docs/slices/P1-02.md, decisions 6 and 7), so that the page says so and leads to the step. A
 * role that has not begun, or that does not open this page, promises nothing: after the step the reader would
 * be refused the same. Read under their own context, after the guard's decision, which it does not change;
 * when it cannot be read, the refusal is the one of someone with nothing waiting.
 */
async function roleWaits(
  session: Session,
  loaders: Loaders,
  entry: RouteEntry | undefined,
  params: Params,
): Promise<boolean> {
  try {
    const person = await loaders.person(session.sub);
    if (person === undefined) return false;
    const after = await loadActor(servicesOf().pool, person, { secondFactor: true, waiting: true });
    return after !== undefined && wouldOpen(entry, params, after);
  } catch (failure) {
    log.error('waiting roles not read', failureFields(failure));
    return false;
  }
}

/**
 * Leaves the language the person saved in `locals.savedLocale`, for a page of the panel and for the page of a
 * refusal, when the address names none. A person who cannot be read leaves none: the page is then drawn in the
 * browser's language, and the guard's decision stays as it was.
 */
async function keepLocale(
  context: Pick<APIContext, 'locals' | 'url'>,
  person: () => Promise<string | undefined>,
): Promise<void> {
  if (isLocale(context.url.searchParams.get(LANGUAGE_PARAMETER))) return;
  try {
    const id = await person();
    const saved = id === undefined ? undefined : await savedLocale(servicesOf().pool, id);
    if (saved !== undefined) context.locals.savedLocale = saved;
  } catch (failure) {
    log.error('saved language not read', failureFields(failure));
  }
}

const guarded = defineMiddleware(async (context, next) => {
  const settings = settingsOf();
  context.locals.settings = settings;
  context.locals.services = servicesOf;
  // A route is named by the pattern the router matched, not by the address as written: the router
  // decodes an address before it matches it.
  const pattern = context.routePattern;
  const entry = routeOf(pattern);
  if (pattern === INVITATION) {
    // Counted by address and token, and by address (docs/hardening.md, review H6, P1-S5.5), read or post,
    // before the guard: a request past the limit reads no session, and one the guard sends to the sign-in
    // counts as well.
    const taken = takeLink(
      context,
      settings.trustedProxies,
      servicesOf().invites,
      context.params['token'] ?? '',
    );
    if (!taken.allowed) return tooManyRequests(taken.retryAfterSeconds);
  }
  // Made only for a route that reads a session: a `public` or `webhook` route, and the probe, read none.
  const loaders = lazyLoaders(context.request, () => passToken(context.cookies, settings));
  const outcome = await guard({
    entry,
    method: context.request.method,
    params: context.params,
    url: context.url,
    origin: checkOrigin(context.request, settings.origin),
    loaders,
  });
  const refused = refusedPage(context.request, outcome);
  if (refused !== undefined) {
    context.locals.refused = refused;
    // Who is refused is named in the frame, with the sign-out. An address that names nothing is answered
    // without reading a session, as before.
    const session = refused.error === 'not-found' ? undefined : await loaders.session();
    if (refused.error === 'forbidden' && session !== undefined && /^\/admin(\/|$)/.test(pattern)) {
      if (await roleWaits(session, loaders, entry, context.params)) refused.roleWaits = true;
    }
    context.locals.access = {
      session,
      person: undefined,
      actor: undefined,
      decision: undefined,
    };
    if (session !== undefined) {
      await keepLocale(context, () => loaders.person(session.sub));
    }
    // With the query of the address asked for, whose `?lang=` the page is drawn in.
    return next(`${REFUSED_PATH}${context.url.search}`);
  }
  if (!outcome.pass) return refusal(outcome);
  context.locals.access = outcome.access;
  const { actor } = outcome.access;
  if (actor !== undefined) await keepLocale(context, () => Promise.resolve(actor.person));

  // `/` is answered here, once its guard passed, and not by a page (decision 22, 02 §3).
  if (pattern === '/') return toPublicSite(settings.webOrigin);
  if (LIMITED.has(pattern)) {
    const taken = takeSignIn(context, settings.trustedProxies, servicesOf().signIns);
    if (!taken.allowed) return tooManyRequests(taken.retryAfterSeconds);
  }
  if (LINKED.has(pattern)) {
    // Counted per address and token (docs/hardening.md, review H4, P2-15.2), and per address for every token
    // together (review H4, second round): the feed's token is in its path, the unsubscribe's in `?t=`.
    const token =
      pattern === '/unsubscribe'
        ? (context.url.searchParams.get('t') ?? '')
        : (context.params['token'] ?? '');
    const taken = takeLink(context, settings.trustedProxies, servicesOf().links, token);
    if (!taken.allowed) return tooManyRequests(taken.retryAfterSeconds);
  }
  // The route reads the session's second factor as the guard asks it (docs/hardening.md, review H4,
  // P2-15.1): the portal's routes, guarded by the session alone, draw a staff role's rows only with it.
  const { session } = outcome.access;
  const response = await withSessionFactor(
    () => (session === undefined ? Promise.resolve(false) : loaders.secondFactor(session)),
    () => next(),
  );
  // A page that changed something on a post leaves where the browser goes next (docs/slices/P1-12.md,
  // decision 14; docs/slices/P1-01.md, ruling 26): its body is dropped and the answer is a 303 there.
  const location = context.locals.seeOther;
  if (location === undefined) return response;
  await response.body?.cancel();
  return seeOther(location);
});

/**
 * The loaders of a request, made with the services of the process at the first loader the guard calls:
 * a request the guard reads no session for makes no service.
 */
function lazyLoaders(
  request: Request,
  pass: () => string | undefined,
): ReturnType<typeof requestLoaders> {
  let loaders: ReturnType<typeof requestLoaders> | undefined;
  const made = (): ReturnType<typeof requestLoaders> => {
    if (loaders === undefined) {
      const { auth, pool, factors, admits } = servicesOf();
      loaders = requestLoaders({
        request,
        auth,
        pool,
        factors,
        admits,
        log,
        passToken: pass,
      });
    }
    return loaders;
  };
  return {
    session: () => made().session(),
    person: (sub) => made().person(sub),
    pass: () => made().pass(),
    actor: (person) => made().actor(person),
    // A session made by the step-up was authenticated with a second factor, which counts while that
    // authentication is recent (docs/slices/P1-02.md, part 2, rulings 14 and 31); after it, and for any
    // other session, the factor list is asked.
    secondFactor: (session) =>
      secondFactorOf(session, Date.now(), () => made().secondFactor(session)),
  };
}

export const onRequest = sequence(requestIds, policy, guarded);
