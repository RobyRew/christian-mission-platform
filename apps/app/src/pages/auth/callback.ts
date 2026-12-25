import type { APIRoute } from 'astro';

import { identityAnswer } from '../../session.ts';
import { dropSiteWord } from '../../site-word.ts';

export const prerender = false;

/**
 * Where the provider returns the browser after a sign-in (docs/slices/P0-02c.md, part 2, decision 22).
 * The session helper exchanges the code and gives the session a new id; a failed callback lands on `/auth/failed`.
 * When the deployment lists the accounts it admits, `app`'s session refuses one it does not list before
 * anything of it is kept, with a page of status 403 (decision 32, src/session.ts). The middleware took a
 * token of the sign-in bucket before this runs (decision 26). A sign-in writes no audit entry
 * (decision 31). A failure of the helper's call, such as a session store that cannot be read, is logged
 * by name and code and answered 503 (the lead's ruling 8).
 *
 * The word the public site reads (src/site-word.ts) is of the session before this one, which may have been another
 * account's: it is taken away here, and the first page of the new session writes its own.
 */
export const GET = (async (context) => {
  const answer = await identityAnswer('callback', () =>
    context.locals.services().auth.callback(context),
  );
  if (answer.status < 500) dropSiteWord(context.cookies, context.locals.settings);
  return answer;
}) satisfies APIRoute;
