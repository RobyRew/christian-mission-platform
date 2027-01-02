/**
 * What every request to the public site passes through (docs/slices/P1-05.md): the methods a visitor may
 * use, the redirect of an old address (docs/slices/P1-15.md, decision 12), the language of the answer, the light or
 * dark it is drawn in (docs/slices/P1-23.md, section 6), and whether somebody is signed in to the app (section 2).
 */
import {
  isLocale,
  LANGUAGE_COOKIE,
  LANGUAGE_PARAMETER,
  languageCookie,
  resolveLocale,
} from '@platform/i18n';
import { answerPolicy, type PolicyOptions } from '@platform/core/http/headers';
import { checkOrigin } from '@platform/core/http/origin-check';
import { requestId } from '@platform/core/http/request-id';
import {
  isRedirectTarget,
  REDIRECT_QUERY_KEYS,
  redirectSource,
  redirectTargetPath,
} from '@platform/core/redirects';
import {
  APPEARANCE_COOKIE,
  APPEARANCE_PARAMETER,
  appearanceCookie,
  appearanceOf,
  askedAppearance,
} from '@platform/ui/appearance';
import { defineMiddleware, sequence } from 'astro:middleware';

import { MOVED_PATHS, redirectTo, targetNow } from './moved.ts';
import { countVisit } from './page-visits.ts';
import { redirectMap } from './redirects.ts';
import { methodsFor, PAGE_PATHS, ROUTES } from './routes.ts';
import { routePath } from './seo.ts';
import { loadSettings } from './settings.ts';
import { SIGNED_IN_COOKIE, signedInOf } from './signed-in.ts';

// Read once, when the server takes its first request. A setting at fault fails every request, the health
// probe included, so a deployment with a wrong environment is not put into service.
const settings = loadSettings(process.env);

/**
 * Whether a gift can be made: the pages then carry the donate action and the site a visitor came from, and the
 * preview pages show a frame that has one whatever the deployment has. The link to the page Donate stands without it.
 */
const drawsDonate = settings.donate !== undefined || settings.preview;

/**
 * The headers of a request a page is made from. With the donate action `Referer` is one: the form's address
 * names the other site a visitor came from, so a shared cache must not give one visitor's page to another
 * (docs/slices/P1-10.md, ruling 9).
 */
const PAGE_VARY: readonly string[] = [
  'Accept-Language',
  'Cookie',
  ...(drawsDonate ? ['Referer'] : []),
];

/** A method passes when the list of routes names it for the route the request reached (src/routes.ts). */
const methods = defineMiddleware((context, next) => {
  const allowed: readonly string[] = methodsFor(ROUTES, context.routePattern);
  if (allowed.includes(context.request.method)) return next();
  return new Response(null, { status: 405, headers: { Allow: allowed.join(', ') } });
});

/**
 * Whether an answer is a page: markup from a route of the site. A route the framework adds to a build begins
 * with an underscore (`/_image`, `/_server-islands/[name]`), which no page file can. Its answers are files
 * and refusals, and the image route writes whatever content type its address asks for, markup included.
 */
function isPage(routePattern: string, response: Response): boolean {
  return (
    !routePattern.startsWith('/_') &&
    (response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')
  );
}

/** Adds names to the `Vary` header of an answer, each once. */
function vary(response: Response, names: readonly string[]): void {
  const present = (response.headers.get('vary') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  const known = new Set(present.map((name) => name.toLowerCase()));
  const added = names.filter((name) => !known.has(name.toLowerCase()));
  response.headers.set('Vary', [...present, ...added].join(', '));
}

const language = defineMiddleware(async (context, next) => {
  context.locals.settings = settings;
  context.locals.path = routePath(context.routePattern, context.params);
  const parameter = context.url.searchParams.get(LANGUAGE_PARAMETER);
  const requested = isLocale(parameter) ? parameter : undefined;
  const locale = resolveLocale({
    parameter,
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  context.locals.locale = locale;
  context.locals.requestedLocale = requested;

  const response = await next();
  // Only a page has a language. A probe, the robots file, the sitemap or an image is the same for every
  // visitor and sets no cookie.
  if (!isPage(context.routePattern, response)) return response;
  response.headers.set('Content-Language', locale);
  vary(response, PAGE_VARY);
  // The language switch is a link with the parameter: answering it is what sets the cookie.
  if (requested !== undefined) {
    response.headers.append('Set-Cookie', languageCookie(requested, settings.secure));
  }
  return response;
});

/**
 * Light, dark or the device's choice (docs/slices/P1-23.md, section 6): read from this device's cookie, and set or
 * taken away by the answer to a link that names it, as the language is. The same address drawn for another choice is
 * another page, which the `Vary` of the language says already, as the choice is a cookie. An answer that is no page
 * has no colours, and sets none.
 */
const appearance = defineMiddleware(async (context, next) => {
  const asked = askedAppearance(context.url.searchParams.get(APPEARANCE_PARAMETER));
  context.locals.appearance =
    asked === undefined ? appearanceOf(context.cookies.get(APPEARANCE_COOKIE)?.value) : asked.value;
  const response = await next();
  if (asked !== undefined && isPage(context.routePattern, response)) {
    response.headers.append('Set-Cookie', appearanceCookie(asked.value, settings.secure));
  }
  return response;
});

/**
 * Whether somebody is signed in to the app, by the one word it left for the site (src/signed-in.ts). The site asks
 * nobody whether the word is true, as it changes two links of the frame alone.
 *
 * A page drawn for such a word is another page than a visitor's. The `Vary` of the language says so to a cache that
 * reads it, as the word is a cookie. A cache that passes `Vary` over is told by `private` to keep no such page, so a
 * visitor is never handed one with "Open the app"; a page that says something of its own about caches keeps that.
 */
const signedIn = defineMiddleware(async (context, next) => {
  const word = signedInOf(context.cookies.get(SIGNED_IN_COOKIE)?.value);
  context.locals.signedIn = word;
  const response = await next();
  if (
    word !== undefined &&
    isPage(context.routePattern, response) &&
    !response.headers.has('Cache-Control')
  ) {
    response.headers.set('Cache-Control', 'private');
  }
  return response;
});

/** What the policy of an answer is made from: the same for every answer of this process. */
const POLICY_OPTIONS: PolicyOptions = {
  service: 'web',
  donate: drawsDonate,
  // The statistics script reports to the host it was loaded from.
  ...(settings.analytics === undefined
    ? {}
    : { statisticsOrigin: new URL(settings.analytics.script).origin }),
};

/**
 * The policy an answer leaves with, from the one it came back with, its content type, its status and
 * whether it has a body; `null` leaves the answer's header as it is.
 */
const policyOf = answerPolicy(POLICY_OPTIONS);

// P1-09: the pages that draw a form load the bot check's widget from its origin and show it in a frame
// (docs/slices/P1-09.md, decision 19; About us holds the forms since docs/slices/P1-22.md, 3.14). Their policy
// alone names that origin, and only when the forms are drawn.
const FORM_PATTERNS: ReadonlySet<string> = new Set([
  '/about',
  '/contact',
  '/contact/location',
  '/newsletter',
]);
const formsPolicyOf =
  settings.forms === undefined
    ? policyOf
    : answerPolicy({ ...POLICY_OPTIONS, botCheckOrigin: settings.forms.botCheckOrigin });

/** The proxy's id of the request when it is in form, a new one otherwise; sent back with the answer. */
const requestIds = defineMiddleware(async (context, next) => {
  const id = requestId(context.request.headers.get('x-request-id'));
  context.locals.requestId = id;
  const response = await next();
  response.headers.set('X-Request-Id', id);
  return response;
});

/**
 * The policy of each answer (docs/slices/P0-10.md, decision 4). A page comes back with the policy the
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
  const decided = (FORM_PATTERNS.has(context.routePattern) ? formsPolicyOf : policyOf)({
    policy: response.headers.get('Content-Security-Policy'),
    contentType: response.headers.get('Content-Type'),
    status: response.status,
    bodyless: response.body === null,
  });
  if (decided !== null) response.headers.set('Content-Security-Policy', decided);
  return response;
});

/**
 * A request that changes something has to come from a page of this site (docs/slices/P0-10.md, decision
 * 5): the two forms and the donate action are posted. Every read passes.
 */
const origin = defineMiddleware((context, next) => {
  if (checkOrigin(context.request, settings.origin) === 'pass') return next();
  return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
});

/** The pattern the router gives a request it found no route for: the not-found page's. */
const NOT_FOUND_PATTERN = '/404';

/**
 * The home, the pages of the site (src/routes.ts) and the addresses of the pages that became a part of another
 * (src/moved.ts): the paths a target may name, and the sources the step passes over whatever the map holds
 * (docs/slices/P1-15.md, ruling 9 of "After the review: part 1"). As a source, `/` is the home without a kept query.
 * The site's own page wins, and a spelling of it the router does not match (`/About`) answers the not-found page
 * rather than the map.
 */
const SITE_PATHS: ReadonlySet<string> = new Set(['/', ...PAGE_PATHS, ...MOVED_PATHS]);

/**
 * Whether a request may be an old address: a read the router found no route for, or the home with one of
 * the old site's short forms in its query. Every other request, a page of the site above all, is never
 * redirected, whatever the map holds.
 */
function mayRedirect(method: string, routePattern: string, search: URLSearchParams): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (routePattern === NOT_FOUND_PATTERN) return true;
  return routePattern === '/' && REDIRECT_QUERY_KEYS.some((key) => search.has(key));
}

/**
 * An old address found in the stored map is answered with a permanent redirect to its target on the
 * site's public origin (docs/slices/P1-15.md, decision 12). A reduced source that is the home without a
 * query or a page of the site is passed over before the map is read (ruling 9). The target comes from the
 * map, never from the request, and is checked again here: one that is not a path of the site in form, or whose path is
 * neither the home nor a page, is passed over and the address is answered as unknown. A target whose page became
 * a part of another is answered with the address of that part, so that nobody is led on twice (`targetNow`). The
 * answer has no body, sets no cookie and has no language, as the language step after this one is not reached. A miss,
 * or a map that could not be read, goes on unchanged.
 */
const redirects = defineMiddleware(async (context, next) => {
  const { searchParams } = context.url;
  if (!mayRedirect(context.request.method, context.routePattern, searchParams)) return next();
  const source = redirectSource(context.url.pathname, searchParams);
  if (source === null || SITE_PATHS.has(source)) return next();
  const target = (await redirectMap()).get(source);
  if (!isRedirectTarget(target) || !SITE_PATHS.has(redirectTargetPath(target))) return next();
  return redirectTo(settings.origin, targetNow(target));
});

/**
 * The visit of a page is counted once the page is answered, and nobody waits for it (docs/slices/P1-22.md, repair 40;
 * src/page-visits.ts).
 */
const visits = defineMiddleware(async (context, next) => {
  const response = await next();
  void countVisit(context, response);
  return response;
});

export const onRequest = sequence(
  requestIds,
  visits,
  policy,
  methods,
  origin,
  redirects,
  language,
  appearance,
  signedIn,
);
