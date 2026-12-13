import type { APIRoute } from 'astro';

import { isPictureName, pictureOf } from '../../portal/install.ts';

export const prerender = false;

/**
 * The icons and the splash pictures of the installed portal (docs/slices/P2-02.md, decision 9), drawn from
 * the theme by src/portal/install.ts. A name that is not one of them is a 404. The pictures change only
 * with a new build, so a browser keeps one for a day.
 */
export const GET = ((context) => {
  const name = context.params['icon'];
  const file = isPictureName(name) ? pictureOf(name) : undefined;
  if (file === undefined) {
    return new Response('Not found', {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return new Response(new Uint8Array(file), {
    headers: {
      'content-type': 'image/png',
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    },
  });
}) satisfies APIRoute;
