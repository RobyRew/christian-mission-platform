/**
 * `GET /apply/[season]/dates.ics` (docs/slices/P1-12.md, part 3, ruling 49): the season's dates as a calendar
 * file, in the applicant's language, for a person with an application in that season, whatever its status.
 * Any other request of a session is 404 without a body, with nothing said of why: no such season, no
 * application, a season with no date set. A session without a verified address is sent to the season's page,
 * which says what to do, as the view of a file sends it (ruling 40).
 *
 * The application is opened through `openApplication`, which records the reading. The deployment without the
 * settings of applying answers 503, as every route of this part (ruling 53). A failure is logged by its name
 * and code under the route's pattern and answered 503 when the database did not answer, else 500.
 */
import type { APIRoute } from 'astro';
import { openApplication } from '@platform/apply/application';
import { createLogger } from '@platform/core/log';

import { applicantRequest, applyServices, asOwn } from '../../../applicant.ts';
import { calendarFileName, seasonCalendar } from '../../../components/application/calendar.ts';
import { failureStatus } from '../../../components/application/failure.ts';
import { seasonPath } from '../../../components/application/paths.ts';
import { seasonBySlug } from '../../../components/apply/season.ts';
import { withQuery } from '../../../components/staff/paths.ts';
import { failureFields } from '../../../database.ts';
import { seeOther } from '../../../staff.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/apply/[season]/dates.ics' });

/** An answer without a body that no one stores. */
function bare(status: 404 | 500 | 503): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async (context) => {
  const { locals, url, cookies, request, params } = context;
  // An endpoint has no answer of its own to mark: the headers the page functions set are kept here.
  const headers = new Headers();
  try {
    const { pool } = locals.services();
    const { session, person, email, locale } = await applicantRequest({
      locals,
      url,
      cookies,
      request,
      response: { headers },
    });
    if (applyServices(locals.settings, session.sub) === undefined) return bare(503);
    const season = await seasonBySlug(pool, params['season']);
    if (season === null) return bare(404);
    if (email === undefined) return seeOther(withQuery(seasonPath(season.slug), url));
    if (person === undefined) return bare(404);
    const own = await asOwn(pool, person, (client) =>
      openApplication(client, { person, season: season.id }),
    );
    if (own === null) return bare(404);
    const file = seasonCalendar(season, locale, new URL(locals.settings.origin).hostname);
    if (file === undefined) return bare(404);
    headers.set('Content-Type', 'text/calendar; charset=utf-8');
    headers.set('Content-Disposition', `attachment; filename="${calendarFileName(season)}"`);
    return new Response(file, { status: 200, headers });
  } catch (error) {
    log.error('calendar file failed', { ...failureFields(error), requestId: locals.requestId });
    return bare(failureStatus(error));
  }
}) satisfies APIRoute;
