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

export const onRequest = sequence(methods, language);
