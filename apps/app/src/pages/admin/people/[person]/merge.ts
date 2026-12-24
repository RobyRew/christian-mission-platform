/**
 * A merge posted from a person's page (docs/slices/P2-01.md, choice 2; ADM-03), `POST` only, behind
 * `applications.decide` for the organisation. The form names the two records (`pair`), and the button pressed
 * `target`, the one that stands, one of them the person of the address, and the box `confirm`. The answer is
 * 303: to the page of the person that stands with `?done=merge`, or back to the page with `?error=<reason>`
 * (`performMerge`, components/people/actions.ts). A form the page does not read keeps the status `readForm`
 * gives it; any other failure is 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { performMerge } from '../../../../components/people/actions.ts';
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
  if (actor === undefined) throw new Error('The merge route was reached without an actor');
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
    const { outcome, back } = await performMerge(locals.services().pool, actor, { person, form });
    const query = 'done' in outcome ? { done: outcome.done } : { error: outcome.refused };
    return seeOther(withQuery(personPath(back), url, query));
  } catch {
    return bare(500);
  }
};
