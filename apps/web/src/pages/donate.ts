import { giveHref } from '@platform/content/components/give.ts';
import { donatePass } from '@platform/core/donate';
import type { APIRoute } from 'astro';

import { countClick } from '../donate.ts';

export const prerender = false;

/** An answer without a body that no cache keeps, so that every click reaches the site. */
function answer(status: number, location?: string): Response {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...(location === undefined ? {} : { Location: location }),
    },
  });
}

/**
 * The donate action (docs/slices/P1-10.md, part 2): 307 to the provider, so that the browser sends there the
 * same post it sent here, with the two fields of the hosted button and no script. The body is not read. The
 * count runs beside the answer, which waits for nothing of it. The middleware has refused a post from
 * another site before this. 404 when the deployment has no donate action.
 */
export const POST = ((context) => {
  if (context.locals.settings.donate === undefined) return answer(404);
  void countClick(context);
  return answer(307, donatePass());
}) satisfies APIRoute;

/** A read of the address, from a reload or a link: to the giving section, which holds the ways to give. */
export const GET = (({ locals }) =>
  locals.settings.donate === undefined ? answer(404) : answer(303, giveHref())) satisfies APIRoute;
