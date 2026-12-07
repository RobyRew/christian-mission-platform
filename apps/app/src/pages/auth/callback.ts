import type { APIRoute } from 'astro';

import { identityAnswer } from '../../session.ts';

export const prerender = false;

/**
 * Where the provider returns the browser after a sign-in (docs/slices/P0-02c.md, part 2, decision 22).
 * The session helper exchanges the code and gives the session a new id; a failed callback lands on `/`.
 * When the deployment lists the accounts it admits, `app`'s session refuses one it does not list before
 * anything of it is kept, with a page of status 403 (decision 32, src/session.ts). The middleware took a
 * token of the sign-in bucket before this runs (decision 26). A sign-in writes no audit entry
 * (decision 31). A failure of the helper's call, such as a session store that cannot be read, is logged
 * by name and code and answered 503 (the lead's ruling 8).
 */
export const GET = ((context) =>
  identityAnswer('callback', () =>
    context.locals.services().auth.callback(context),
  )) satisfies APIRoute;
