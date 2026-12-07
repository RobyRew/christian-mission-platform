import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * The answer of `/` (docs/slices/P0-02c.md, part 2, decision 22): a 303 to the public site, signed in or
 * not, never kept by a cache. The provider returns the browser here after a sign-out and after a failed
 * callback, so neither lands on a 404.
 */
export function toPublicSite(webOrigin: string): Response {
  return new Response(null, {
    status: 303,
    headers: { location: new URL('/', webOrigin).href, 'cache-control': 'no-store' },
  });
}

/**
 * Gives the router the route. The middleware answers it once its guard passed, through the same function,
 * so this runs only where the middleware does not.
 */
export const GET = ((context) =>
  toPublicSite(context.locals.settings.webOrigin)) satisfies APIRoute;
