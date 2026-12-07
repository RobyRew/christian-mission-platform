import type { APIRoute } from 'astro';

import { identityAnswer } from '../../session.ts';

export const prerender = false;

/**
 * Ends the session (docs/slices/P0-02c.md, part 2, decision 22): `POST` only, from a page of this service.
 * The guard's origin check and the helper's own stand before it. The helper drops the session's row,
 * clears the cookie and sends the browser on to the provider's end of session, which returns it to `/`.
 * A sign-out writes no audit entry (decision 31). A failure of the helper's call, such as a session store
 * that cannot be read, is logged by name and code and answered 503 (the lead's ruling 8).
 */
export const POST = ((context) =>
  identityAnswer('sign-out', () =>
    context.locals.services().auth.signOut(context),
  )) satisfies APIRoute;
