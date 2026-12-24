import type { APIRoute } from 'astro';

import { robots } from '../seo.ts';

/**
 * What a search engine may read: everything when the deployment is to be indexed; otherwise nothing, but for the
 * readers of link previews.
 */
export const GET: APIRoute = ({ locals }) =>
  new Response(robots(locals.settings.origin, locals.settings.indexed), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
