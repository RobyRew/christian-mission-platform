/**
 * What every request to this service passes through (docs/slices/P0-02c.md, docs/slices/P0-10.md): a
 * request id, the content policy header, the light or dark its pages are drawn in (docs/slices/P1-23.md,
 * section 6), and the guard of the route it reached. A route that is not in the manifest is refused here, before
 * any of its code runs.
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
import {
  APPEARANCE_COOKIE,
  APPEARANCE_PARAMETER,
  appearanceCookie,
  appearanceOf,
  askedAppearance,
} from '@platform/ui/appearance';
import type { APIContext } from 'astro';
import { defineMiddleware, sequence } from 'astro:middleware';
import type pg from 'pg';

import { savedLocale } from './applicant.ts';
import { withSessionFactor } from './components/portal/load.ts';
import { DOOR_PATH } from './components/door/paths.ts';
import { rolesToOpen } from './components/portal/waiting.ts';
import { ofMoney } from './components/finance/paths.ts';
import { inOffice } from './components/staff/paths.ts';
import { appPool, failureFields } from './database.ts';
import { eventActivation } from './activation.ts';
import { endedAddress, openDoor, putOff, startInstead, wasPutOff } from './door.ts';
import { factorCache, type FactorCache, managementFactors } from './factors.ts';
import { asksOverPage, holdForm } from './held-form.ts';
import {
  type Access,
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
import { idpReceiver } from './receiver.ts';
import { type Params, type RouteEntry, routeOf } from './routes.ts';
import { admits, type AppAuth, createAuth } from './session.ts';
import { passToken } from './pass.ts';
import { type AppSettings, loadSettings } from './settings.ts';
import { EDITOR_PAGE, keepSiteWord } from './site-word.ts';
import { seeOther } from './staff.ts';
import { secondFactorOf, STEP_UP_PATH } from './step-up.ts';
import { leaveRoom } from './upload.ts';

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
let editorPolicyMade: ReturnType<typeof answerPolicy> | undefined;
let canvasPolicyMade: ReturnType<typeof answerPolicy> | undefined;

/**
 * The pages that draw the bot check's widget (docs/slices/P1-19.md, rule 4), whose policy alone names the
 * vendor's origin, when the deployment has its keys.
 */
const BOT_CHECKED: ReadonlySet<string> = new Set(['/apply/[season]', '/applications']);

/**
 * The pages that show a page of the site as visitors see it in a frame (docs/slices/P1-23.md, section 4, Website): the
 * place Website, and the two addresses its forms post to, which draw it again when they refuse one.
 */
const EDITOR: ReadonlySet<string> = new Set([
  '/website',
  '/website/[key]',
  '/admin/pages/[key]',
  '/admin/pages/[key]/opening',
]);

/** The page in that frame, the only one this service lets itself frame (docs/hardening.md, "The page in our own frame"). */
const CANVAS = '/admin/pages/[key]/canvas';

/**
 * The policy an answer leaves with, from the one it came back with, its content type, its status and
 * whether it has a body; `null` leaves the answer's header as it is. The same options for every answer of
 * this process, but the bot check's origin, which the pages of `BOT_CHECKED` name beside them, and the frame of the page
 * editor: a page of `EDITOR` may show one of this service, and the canvas may be shown, when it was drawn. What answers
 * in its place, a refusal or the way to the door, is framed by nobody. The public site's
 * origin is still named in `form-action` (decision 27): a sign-out ended there before it ended at `/`
 * (docs/slices/P1-23.md, section 2).
 */
function policyOf(pattern: string, status: number): ReturnType<typeof answerPolicy> {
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
  if (EDITOR.has(pattern)) {
    editorPolicyMade ??= answerPolicy({ ...options, framesOwn: true });
    return editorPolicyMade;
  }
  if (pattern === CANVAS && status === 200) {
    canvasPolicyMade ??= answerPolicy({ ...options, framedByOwn: true });
    return canvasPolicyMade;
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
 * answer, and `Cache-Control: no-store` on every answer that sets no caching of its own, whatever wrote it
 * (docs/slices/P1-01.md, part 2): nothing of this service is for a search engine, and a redirect, a refusal or a 429
 * of the guard carries no header of a page. A page comes back with the policy the framework wrote for it, its scripts
 * and styles by their hashes, and leaves with that policy completed.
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
  const decided = policyOf(
    context.routePattern,
    response.status,
  )({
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

/**
 * Light, dark or the device's choice (docs/slices/P1-23.md, section 6): read from this device's cookie, and set or
 * taken away by the answer to a link that names it. It stands before the guard, so that the page of a refusal is
 * drawn in it as well; it opens nothing and is no part of any decision. A page or the way to one sets the cookie; a
 * file, a feed or a probe does not, and a post makes no choice.
 */
const appearance = defineMiddleware(async (context, next) => {
  const { method } = context.request;
  const asked =
    method === 'GET' || method === 'HEAD'
      ? askedAppearance(context.url.searchParams.get(APPEARANCE_PARAMETER))
      : undefined;
  context.locals.appearance =
    asked === undefined ? appearanceOf(context.cookies.get(APPEARANCE_COOKIE)?.value) : asked.value;
  const response = await next();
  if (asked === undefined) return response;
  const page = (response.headers.get('Content-Type') ?? '').toLowerCase().startsWith('text/html');
  if (page || (response.status >= 300 && response.status < 400)) {
    response.headers.append('Set-Cookie', appearanceCookie(asked.value, settingsOf().secure));
  }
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
  if (!reads(request) || !asksForPage(request)) return undefined;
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
  const asked = {
    entry,
    method: context.request.method,
    params: context.params,
    url: context.url,
    origin: checkOrigin(context.request, settings.origin),
    loaders,
  };
  let outcome = await guard(asked);
  // A post refused for its old sign-in alone (docs/slices/P1-22.md, 3.1, "The second step"): the reader may act and
  // may read the page, so it is drawn as a read of it, with what was typed and the question of the step over it. The
  // post itself reaches no page.
  let instead: Request | undefined;
  if (
    !outcome.pass &&
    'error' in outcome &&
    outcome.error === 'recent-sign-in' &&
    asksOverPage(context.request, pattern)
  ) {
    const read = await guard({ ...asked, method: 'GET' });
    if (read.pass && read.access.session !== undefined) {
      context.locals.held = await holdForm(context, read.access.session.sub);
      outcome = read;
      instead = new Request(context.url, { headers: readHeaders(context.request) });
    }
  }
  await tellSite(context, entry, loaders);
  const refused = refusedPage(context.request, outcome);
  if (refused !== undefined) {
    context.locals.refused = refused;
    // Who is refused is named in the frame, with the sign-out. An address that names nothing is answered
    // without reading a session, as before.
    const session = refused.error === 'not-found' ? undefined : await loaders.session();
    if (
      refused.error === 'forbidden' &&
      session !== undefined &&
      (inOffice(pattern) || ofMoney(pattern))
    ) {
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
      // A leader without the second step has the page in its place (src/components/finance/SecondStep.astro), whose frame
      // is theirs: it is given the person, and still no actor and no decision.
      const lacksStep = refused.error === 'second-factor' || refused.roleWaits === true;
      if (lacksStep && ofMoney(pattern)) {
        context.locals.access.person = await loaders.person(session.sub).catch(() => undefined);
      }
    }
    // With the query of the address asked for, whose `?lang=` the page is drawn in.
    return next(`${REFUSED_PATH}${context.url.search}`);
  }
  if (!outcome.pass) {
    // A form sent after its session ended (docs/slices/P1-23.md, section 2): a browser is shown the card, with the
    // status of the refusal, in place of its one word. Nothing of the post is read, and it reaches no page.
    if (!('error' in outcome) || outcome.error !== 'unauthenticated') return refusal(outcome);
    if (reads(context.request) || !asksForPage(context.request)) return refusal(outcome);
    context.locals.door = 'ended';
    context.locals.access = NOBODY;
    const card = endedAddress({
      url: context.url,
      entry,
      referrer: context.request.headers.get('referer'),
      origin: settings.origin,
    });
    return next(new Request(new URL(card, context.url), { headers: readHeaders(context.request) }));
  }
  if (reads(context.request)) {
    // The addresses the app started at before it had one (docs/slices/P1-23.md, section 2), past their own guard.
    const start = startInstead(pattern, context.url, outcome.access);
    if (start !== undefined) return seeOther(start);
  }
  let { access } = outcome;
  /** What is drawn in place of the page of the address: a post's own page, or what the door opens. */
  let drawn: Request | string | undefined = instead;
  if (pattern === DOOR_PATH) {
    const door = await openDoor({
      url: context.url,
      loaders,
      waits,
      putOff: (session) => wasPutOff(context.cookies, settings, session),
    });
    switch (door.opens) {
      case 'way':
        return seeOther(door.path);
      case 'later':
        putOff(context.cookies, settings, door.signedInAt);
        return seeOther(door.path);
      case 'card':
        context.locals.door = 'card';
        break;
      case 'step': {
        const { person } = door.access;
        ({ access } = door);
        context.locals.door = 'step';
        await keepLocale(context, () => Promise.resolve(person));
        break;
      }
      case 'page':
        ({ access } = door);
        // Each page is drawn under this address by its own route, with the parameters of the address.
        drawn = `${door.pattern}${context.url.search}`;
        if (door.step !== undefined) context.locals.stepBack = door.step;
        break;
    }
  }
  context.locals.access = access;
  const { actor } = access;
  if (actor !== undefined) await keepLocale(context, () => Promise.resolve(actor.person));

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
  const { session } = access;
  const response = await withSessionFactor(
    () => (session === undefined ? Promise.resolve(false) : loaders.secondFactor(session)),
    () => next(drawn),
  );
  // What `/` draws is one person's or nobody's, by the cookies of the request: no cache keeps it.
  if (pattern === DOOR_PATH) response.headers.set('Cache-Control', 'no-store');
  // The post was refused, whatever its answer draws.
  if (instead !== undefined && response.status === 200) {
    return new Response(response.body, { status: 403, headers: response.headers });
  }
  // A page that changed something on a post leaves where the browser goes next (docs/slices/P1-12.md,
  // decision 14; docs/slices/P1-01.md, ruling 26): its body is dropped and the answer is a 303 there.
  const location = context.locals.seeOther;
  if (location === undefined) return response;
  await response.body?.cancel();
  return seeOther(location);
});

/** What the card of a post without a session is handed. */
const NOBODY: Access = {
  session: undefined,
  person: undefined,
  actor: undefined,
  decision: undefined,
};

/** Whether a request asks for a page, as a browser that opens an address or sends a form does. */
function asksForPage(request: Request): boolean {
  return (request.headers.get('accept') ?? '').toLowerCase().includes('text/html');
}

/** Whether a request only reads. */
function reads(request: Request): boolean {
  return request.method === 'GET' || request.method === 'HEAD';
}

/**
 * Whether the second step holds back a role of staff of the person's that has begun, in no archived season. When it
 * cannot be read, nothing is asked: the page then opens without the question, as for somebody with no such role.
 */
async function waits(person: string): Promise<boolean> {
  try {
    return (await rolesToOpen(servicesOf().pool, person)).length > 0;
  } catch (failure) {
    log.error('waiting roles not read', failureFields(failure));
    return false;
  }
}

/**
 * Keeps the word the public site reads in line with the session (./site-word.ts), on a page whose guard reads one.
 * Nothing is read or written without `SITE_COOKIE_DOMAIN`, and a failure leaves the page as it is: the word opens
 * nothing.
 */
async function tellSite(
  context: Pick<APIContext, 'request' | 'cookies' | 'url' | 'routePattern'>,
  entry: RouteEntry | undefined,
  loaders: Loaders,
): Promise<void> {
  const settings = settingsOf();
  if (settings.siteCookieDomain === undefined || entry?.page !== true) return;
  if (!reads(context.request)) return;
  const kind = entry.methods.GET?.kind;
  if (kind === undefined || kind === 'public' || kind === 'webhook') return;
  try {
    await keepSiteWord({
      cookies: context.cookies,
      settings,
      session: await loaders.session(),
      edits: async () => {
        const asked = { entry: routeOf(EDITOR_PAGE), method: 'GET', params: {} };
        const editor = await guard({ ...asked, url: context.url, origin: 'pass', loaders });
        return editor.pass;
      },
      again: context.routePattern === DOOR_PATH,
    });
  } catch (failure) {
    log.error('site word not kept', failureFields(failure));
  }
}

/** The headers of a post as a read of the same address has them: none that tells of a body. */
function readHeaders(request: Request): Headers {
  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()]) if (name.startsWith('content-')) headers.delete(name);
  headers.delete('transfer-encoding');
  return headers;
}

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

/**
 * Gives back the place a large upload holds in the room of them all (./upload.ts) once its route has answered or
 * failed: here and not in each route, so that no way out of one keeps a place, which would refuse every later upload
 * of that person (docs/hardening.md, review H7, files). It stands around the guard, which alone hands on another
 * request than the one that came, and then only one without a body.
 */
const room = defineMiddleware(async (context, next) => {
  const { request } = context;
  try {
    return await next();
  } finally {
    leaveRoom(request);
  }
});

export const onRequest = sequence(requestIds, policy, appearance, room, guarded);
