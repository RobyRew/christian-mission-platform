/**
 * What every request to the public site passes through (docs/slices/P1-05.md): the methods a visitor may
 * use, the language of the answer, and the gate of the preview pages.
 */
import {
  isLocale,
  LANGUAGE_COOKIE,
  LANGUAGE_PARAMETER,
  languageCookieOptions,
  resolveLocale,
} from '@platform/i18n';
import { defineMiddleware, sequence } from 'astro:middleware';

import { loadSettings } from './settings.ts';

// Read once, when the server takes its first request. A setting at fault fails every request, the health
// probe included, so a deployment with a wrong environment is not put into service.
const settings = loadSettings(process.env);

/** A visitor reads (PUB-13). */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);
/**
 * Routes are told apart by the pattern the router matched, not by the address as it was written: the router
 * decodes an address before it matches, so `/%70review/shell` is the preview page too.
 */
/** Routes that take another method: the forms a visitor may send. None exists yet. */
const WRITE_ROUTES: ReadonlySet<string> = new Set();
/** Routes that are not pages: they are answered the same in every language and set no cookie. */
const NOT_PAGES: ReadonlySet<string> = new Set(['/healthz', '/robots.txt', '/sitemap.xml']);
/** The routes of the preview pages start with this. */
const PREVIEW_ROUTES = '/preview/';

const methods = defineMiddleware((context, next) => {
  if (READ_METHODS.has(context.request.method) || WRITE_ROUTES.has(context.routePattern)) {
    return next();
  }
  return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
});

const language = defineMiddleware(async (context, next) => {
  context.locals.settings = settings;
  if (NOT_PAGES.has(context.routePattern)) return next();

  const parameter = context.url.searchParams.get(LANGUAGE_PARAMETER);
  const requested = isLocale(parameter) ? parameter : undefined;
  const locale = resolveLocale({
    parameter,
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  context.locals.locale = locale;
  context.locals.requestedLocale = requested;
  // The language switch is a link with the parameter: answering it is what sets the cookie.
  if (requested !== undefined) {
    context.cookies.set(LANGUAGE_COOKIE, requested, languageCookieOptions(settings.secure));
  }

  const response = await next();
  response.headers.set('Content-Language', locale);
  response.headers.append('Vary', 'Accept-Language, Cookie');
  return response;
});

/**
 * The preview pages exist for the tests and the design review; a deployment answers them only when asked
 * to. Otherwise the address is answered like any address without a page.
 */
const preview = defineMiddleware((context, next) => {
  if (context.routePattern.startsWith(PREVIEW_ROUTES) && !settings.preview) {
    return context.rewrite('/404');
  }
  return next();
});

export const onRequest = sequence(methods, language, preview);
