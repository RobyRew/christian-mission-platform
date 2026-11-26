import type { APIRoute } from 'astro';

import { PAGE_PATHS } from '../routes.ts';
import { sitemap } from '../seo.ts';

/** Every page the site has, each with its address in the three languages. */
export const GET: APIRoute = ({ locals }) =>
  new Response(sitemap(locals.settings.origin, PAGE_PATHS), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
