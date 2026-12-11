import type { APIRoute } from 'astro';

import { identityAnswer } from '../../session.ts';
import { withoutForeignReturnTo } from '../../step-up.ts';

export const prerender = false;

/**
 * Starts a sign-in (docs/slices/P0-02c.md, part 2, decision 22): the session helper writes a session that
 * waits for the callback and sends the browser to the identity provider. `?returnTo=` names a path of this
 * service to come back to; the helper keeps only a local one. The middleware took a token of the sign-in
 * bucket before this runs (decision 26). A failure of the helper's call, such as a session store that
 * cannot be written, is logged by name and code and answered 503 (the lead's ruling 8).
 */
export const GET = ((context) => {
  // A `returnTo` that is not a path of this service is dropped before the helper reads it.
  const elsewhere = withoutForeignReturnTo(context.url);
  if (elsewhere !== undefined) return context.redirect(elsewhere, 303);
  return identityAnswer('sign-in', () => context.locals.services().auth.signIn(context));
}) satisfies APIRoute;
