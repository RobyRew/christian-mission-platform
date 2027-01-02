/**
 * A suspension, or its lifting, posted from a person's page (docs/slices/P2-01.md, choice 3; ADM-03), `POST`
 * only, behind `system.manage` for the organisation and a recent sign-in. The form names `suspend` (`yes` or
 * `no`) and the box `confirm`. After a suspension the account's sessions are dropped, and none of its devices comes
 * back without the password once it is lifted (`endSessions` of src/session.ts). The answer is 303 back to the page
 * with `?done=suspend`, `?done=suspendPerson` (a person without an account), `?done=reinstate` or `?error=<reason>`
 * (`performSuspension`, components/people/actions.ts); a form the page does not read keeps the status
 * `readForm` gives it; any other failure is 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { performSuspension } from '../../../../components/people/actions.ts';
import { personPath } from '../../../../components/people/paths.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { FormRefusal, readForm, seeOther } from '../../../../staff.ts';

export const prerender = false;

/** An answer without a body that no one stores. */
function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ params, request, url, locals }) => {
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The suspension route was reached without an actor');
  const person = normalId(params['person'] ?? '');
  if (person === undefined) return bare(404);
  let form: URLSearchParams;
  try {
    form = await readForm(request);
  } catch (error) {
    if (error instanceof FormRefusal) return bare(error.status);
    throw error;
  }
  try {
    const services = locals.services();
    const outcome = await performSuspension(services.pool, actor, {
      person,
      form,
      revoke: (sub) => services.auth.endSessions(sub),
    });
    const query = 'done' in outcome ? { done: outcome.done } : { error: outcome.refused };
    return seeOther(withQuery(personPath(person), url, query));
  } catch {
    return bare(500);
  }
};
