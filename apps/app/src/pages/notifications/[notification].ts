/**
 * One notification opened (docs/slices/P2-12.md, choice 5), behind the session guard: the list's rows and a
 * push lead here. It is marked read in the person's own context and the browser is sent on, 303, to what it
 * is about (components/notifications/load.ts, `placeOf`), in the language of the address. One that is not
 * the person's, or an id of another form, answers 404; any other failure is logged by its name and code and
 * answered 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { NotifyError } from '@platform/email/notify/errors';

import { asOwn } from '../../applicant.ts';
import { openTarget } from '../../components/notifications/actions.ts';
import { withQuery } from '../../components/staff/paths.ts';
import { failureFields } from '../../database.ts';
import { seeOther } from '../../staff.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/notifications/[notification]' });

/** An answer without a body that no one stores. */
function bare(status: 404 | 500): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const GET = (async ({ locals, params, url }) => {
  const { person } = locals.access;
  if (person === undefined) return bare(404);
  try {
    const { pool } = locals.services();
    const target = await asOwn(pool, person, (client) =>
      openTarget(client, params['notification'] ?? ''),
    );
    // The language goes before the place on the page.
    const [path = target, place] = target.split('#');
    const address = withQuery(path, url);
    return seeOther(place === undefined ? address : `${address}#${place}`);
  } catch (error) {
    if (error instanceof NotifyError && error.code === 'not_found') return bare(404);
    log.error('notification failed', { ...failureFields(error), requestId: locals.requestId });
    return bare(500);
  }
}) satisfies APIRoute;
