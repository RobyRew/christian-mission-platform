/**
 * `GET /events.ics` (docs/slices/P2-07.md, choice 8; docs/slices/P1-24.md, section 6; PUB-06): the public calendar as a
 * file, the download and the link the public calendar offers: the public events and the days of the seasons the site
 * shows, in the language of `?lang=` (English without one); with `?event=`, one public event alone, or 404 for an
 * id that is none of them. Public: it holds what the public site shows. A failure is logged by its name and code
 * under the route's pattern and answered 503 when the database did not answer, else 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { isLocale, translate } from '@platform/i18n';
import { withSeasonDates } from '@platform/season/events/dates';

import { failureStatus } from '../components/application/failure.ts';
import { eventsFile } from '../components/events/ics.ts';
import { loadPublicFile } from '../components/events/load.ts';
import { failureFields } from '../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/events.ics' });

/** How long a cache may keep the file: a quarter of the hour after which a calendar is asked to read it again. */
const MAX_AGE = 900;

export const GET = (async ({ locals, url }) => {
  try {
    const { pool } = locals.services();
    const asked = url.searchParams.get('lang');
    const locale = isLocale(asked) ? asked : 'en';
    const { events, dates } = await loadPublicFile(pool, new Date());
    const one = url.searchParams.get('event');
    const entries =
      one === null ? withSeasonDates(events, dates) : events.filter((event) => event.id === one);
    if (one !== null && entries.length === 0) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const file = eventsFile(entries, {
      locale,
      host: new URL(locals.settings.origin).hostname,
      name: translate(locale, 'events.file.public', { organisation: locals.settings.organisation }),
    });
    return new Response(file, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${one === null ? 'events' : 'event'}.ics"`,
        'Cache-Control': `public, max-age=${String(MAX_AGE)}`,
      },
    });
  } catch (error) {
    log.error('public calendar file failed', {
      ...failureFields(error),
      requestId: locals.requestId,
    });
    return new Response(null, {
      status: failureStatus(error),
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}) satisfies APIRoute;
