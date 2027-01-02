/**
 * The feature of a season (docs/slices/P1-01.md, decision 10; part 2, the route table), `POST` only, behind
 * `seasons.manage` for the organisation: it changes what the home page shows of every season. The question of
 * the season's settings (components/season-editor/WebsiteAsk.astro) posts `season` (the season of the address, else
 * 400), `featured` (`true` or `false`, else 400), the version it was drawn with (`expected`), the season it said
 * gives way on the home page (`instead`, empty for none; another one by then is `stale`) and its answer
 * (`confirm=yes`), read by `readForm` within its limit. A post without that answer changes nothing and goes back to the
 * section of the website in the season's settings, where the question waits (docs/slices/P1-22.md, 3.1).
 *
 * `setFeatured` runs in one transaction under the context of the permission (`asStaff`). The answer is
 * 303 to that section: `?done=feature` after the change, `?error=feature.<code>` when the store refused it
 * (`invalid` for a season outside a public state, `stale`, `not_found`, `not_allowed`), so that the page
 * says why in its status line (ruling 26). Any other failure is logged by its name and code and answered
 * 500 without a body.
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';
import { setFeatured } from '@platform/season/change';
import { SeasonError } from '@platform/season/errors';
import { seasonRefusal } from '@platform/season/store';

import { answerOf } from '../../../../components/panel/question.ts';
import { versionOf } from '../../../../components/staff/form.ts';
import { WEBSITE_PATH } from '../../../../components/season-editor/paths.ts';
import { withQuery } from '../../../../components/staff/paths.ts';
import { refusalOf } from '../../../../components/season-editor/refusal.ts';
import { asStaff, FormRefusal, readForm, seeOther } from '../../../../staff.ts';

export const prerender = false;

/** An answer without a body that no one stores. */
function bare(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const POST: APIRoute = async ({ params, request, url, locals }) => {
  const { actor } = locals.access;
  if (actor === undefined) throw new Error('The feature route was reached without an actor');
  const id = normalId(params['season'] ?? '');
  if (id === undefined) return bare(404);

  /** The section of the website in the settings of this season. */
  const section = (said: Readonly<Record<string, string>>): string =>
    withQuery(WEBSITE_PATH, url, { season: id, ...said });

  let form: URLSearchParams;
  try {
    form = await readForm(request);
  } catch (error) {
    if (error instanceof FormRefusal) return bare(error.status);
    throw error;
  }
  const named = normalId(form.get('season') ?? '');
  const featured = form.get('featured');
  if (named !== id || (featured !== 'true' && featured !== 'false')) return bare(400);
  if (answerOf(form) !== 'yes') return seeOther(section({}));

  try {
    const { pool } = locals.services();
    await asStaff(pool, actor, 'seasons.manage', (client) =>
      setFeatured(client, {
        season: id,
        featured: featured === 'true',
        expected: versionOf(form) ?? 0,
        instead: normalId(form.get('instead') ?? '') ?? null,
      }),
    );
    return seeOther(section({ done: 'feature' }));
  } catch (error) {
    const refused = error instanceof SeasonError ? error : seasonRefusal(error);
    if (refused !== null && refused.code !== 'in_transaction') {
      return seeOther(section({ error: `feature.${refused.code}` }));
    }
    refusalOf(error, { requestId: locals.requestId, page: 'season.feature' });
    return bare(500);
  }
};
