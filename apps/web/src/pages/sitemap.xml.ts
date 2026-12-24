import type { APIRoute } from 'astro';

import { PAGE_PATHS } from '../routes.ts';
import { sitemap } from '../seo.ts';
import { shownPages } from '../shown-pages.ts';

/**
 * Every page of the site with something to show, as its navigation lists them (src/shown-pages.ts), each with
 * its address in the three languages. A page "being written" asks not to be indexed, so it is not listed.
 */
export const GET: APIRoute = async ({ locals }) => {
  const shown = await shownPages(locals.settings);
  const paths = PAGE_PATHS.filter((path) => shown.has(path));
  return new Response(sitemap(locals.settings.origin, paths), {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
};
