import { LANGUAGE_COOKIE, resolveLocale } from '@platform/i18n';
import type { APIRoute } from 'astro';

import { manifestOf } from '../portal/install.ts';

export const prerender = false;

/**
 * The portal's web app manifest (docs/slices/P2-02.md, decision 9; OFF-01): public, since a browser asks
 * for it without the session's cookie; in the language the request asks for, and named after the
 * organisation (`ORG_NAME`).
 */
export const GET = ((context) => {
  const locale = resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
  return new Response(JSON.stringify(manifestOf(context.locals.settings.organisation, locale)), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'no-cache',
      vary: 'accept-language, cookie',
    },
  });
}) satisfies APIRoute;
