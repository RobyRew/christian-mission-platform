import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * The receiver of the identity provider's webhook (docs/slices/P0-02c.md, part 2, decision 23). Its guard
 * reads no session: the receiver checks the sender's signature itself. It is made once per process, so
 * the delivery ids it has handled are kept between requests.
 */
export const POST = ((context) =>
  context.locals.services().receiver(context.request)) satisfies APIRoute;
