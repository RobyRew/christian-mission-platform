import type { APIRoute } from 'astro';

import { endPass } from '../../pass.ts';
import { identityAnswer } from '../../session.ts';
import { dropSiteWord } from '../../site-word.ts';

export const prerender = false;

/**
 * Ends the session (docs/slices/P0-02c.md, part 2, decision 22): `POST` only, from a page of this service.
 * The guard's origin check and the helper's own stand before it. The helper drops the session's row,
 * clears the cookie and sends the browser on to the provider's end of session, which returns it to `/`, the card of
 * the door (docs/slices/P1-23.md, section 2). With the session go the word the public site reads (src/site-word.ts)
 * and an applicant's pass this browser holds (src/pass.ts), which `/` would open in place of the card; a sign-out that
 * did not end the session leaves both. A sign-out writes no audit entry (decision 31). A failure of the helper's call,
 * such as a session store that cannot be read, is logged by name and code and answered 503 (the lead's ruling 8).
 */
export const POST = (async (context) => {
  const answer = await identityAnswer('sign-out', () =>
    context.locals.services().auth.signOut(context),
  );
  if (answer.status < 400) {
    const { settings, services } = context.locals;
    dropSiteWord(context.cookies, settings);
    await endPass(context.cookies, settings, () => services().pool);
  }
  return answer;
}) satisfies APIRoute;
