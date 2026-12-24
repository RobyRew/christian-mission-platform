import { siteIcon } from '@platform/ui/icons';
import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * The icon of the site in a browser's tab and on a home screen (docs/slices/P1-21.md, "Icons"), drawn from the
 * theme by packages/ui, as the portal's is. A name that is neither of the two is a 404. The drawing changes only
 * with a new build, so a browser keeps it for a day.
 */
export const GET = ((context) => {
  const file = siteIcon(context.params['icon']);
  if (file === undefined) {
    return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'image/png',
      'Content-Length': String(file.length),
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}) satisfies APIRoute;
