/**
 * What every request to the public site passes through (docs/slices/P1-05.md): the methods a visitor may
 * use, and the language of the answer.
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
import { defineMiddleware, sequence } from 'astro:middleware';

import { methodsFor, ROUTES } from './routes.ts';
import { routePath } from './seo.ts';
import { loadSettings } from './settings.ts';

// Read once, when the server takes its first request. A setting at fault fails every request, the health
// probe included, so a deployment with a wrong environment is not put into service.
const settings = loadSettings(process.env);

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
  vary(response, ['Accept-Language', 'Cookie']);
  // The language switch is a link with the parameter: answering it is what sets the cookie.
  if (requested !== undefined) {
    response.headers.append('Set-Cookie', languageCookie(requested, settings.secure));
  }
  return response;
});

/** What the policy of an answer is made from: the same for every answer of this process. */
const POLICY_OPTIONS: PolicyOptions = {
  service: 'web',
  // The donate action is in the frame of every page when the deployment has one, and the preview pages
  // show a frame that has one whatever the deployment has.
  donate: settings.donate !== undefined || settings.preview,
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

// P1-09: the two form pages load the bot check's widget from its origin and show it in a frame
// (docs/slices/P1-09.md, decision 19). Their policy alone names that origin, and only when the forms are
// drawn.
const FORM_PATTERNS: ReadonlySet<string> = new Set(['/contact', '/contact/location']);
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
 * 5). Every read passes; no route of the site takes anything else yet.
 */
const origin = defineMiddleware((context, next) => {
  if (checkOrigin(context.request, settings.origin) === 'pass') return next();
  return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store' } });
});

export const onRequest = sequence(requestIds, policy, methods, origin, language);
