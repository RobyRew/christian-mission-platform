/**
 * The language of the person, chosen in the menu of the panel's picture (docs/slices/P1-22.md, section 2), `POST`
 * only, for whoever the panel opens to. The form names the language (`locale`, one of the three, else 400) and the
 * page it was opened on (`next`, a page of the panel, else Today). The language is saved in the person's own
 * context, as the account's page saves it, and the answer is 303 to that page, which is drawn in it from then on.
 */
import { isPortalError } from '@platform/apply/portal/errors';
import type { APIRoute } from 'astro';

import { asOwn } from '../../../applicant.ts';
import { saveLanguage } from '../../../components/portal/actions.ts';
import { failure, formRefusalOf } from '../../../components/staff/refusal.ts';
import { backInPanel } from '../../../panel/language.ts';
import { readForm, seeOther } from '../../../staff.ts';

export const prerender = false;

/** An answer without a body that no one stores. */
function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ request, locals }) => {
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The language route was reached without an actor');
  try {
    const form = await readForm(request);
    const { pool } = locals.services();
    await asOwn(pool, actor.person, (client) => saveLanguage(client, actor.person, form));
    return seeOther(backInPanel(form.get('next')));
  } catch (error) {
    if (isPortalError(error)) return bare(400);
    const refused = formRefusalOf(error);
    if (refused !== undefined) return bare(refused.status);
    return bare(
      failure(error, 'language not saved', {
        requestId: locals.requestId,
        page: 'panel.language',
      }).status,
    );
  }
};
