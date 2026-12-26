/**
 * `GET /feeds/<token>.ics` (docs/slices/P2-07.md, choice 7; docs/slices/P1-24.md, section 6; POR-05): a person's
 * calendar as a file, for a calendar subscribed to their secret link, in the person's language. Public: the token is
 * the only key, and no session is read; the loader reads under the system context `calendar-feed`.
 *
 * A link that opens nothing answers an empty calendar with the headers of a full one, the same bytes whatever the
 * reason (stopped, never made, of somebody suspended or erased), so that a calendar which still reads it empties
 * itself and nobody learns why. A token that is not one in form is a 404 without a body. A failure is never an empty
 * calendar, which would take every date away: it is logged by its name and code under the route's pattern, never
 * with the token, and answered 503 when the database did not answer, else 500.
 *
 * The answer is stored by no cache and indexed by no engine. It carries no ETag: a second reading tells nothing of
 * the first.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { translate } from '@platform/i18n';
import { withSeasonDates } from '@platform/season/events/dates';
import { feedTokenHash } from '@platform/season/events/feed';

import { failureStatus } from '../../components/application/failure.ts';
import { emptyFile, eventsFile } from '../../components/events/ics.ts';
import { loadFeed } from '../../components/events/load.ts';
import { CALENDAR_PATH } from '../../components/events/paths.ts';
import { failureFields } from '../../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/feeds/[token].ics' });

const PRIVATE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export const GET = (async ({ locals, params }) => {
  try {
    const hash = feedTokenHash(params['token'] ?? '');
    if (hash === undefined) return new Response(null, { status: 404, headers: PRIVATE });
    const { origin, organisation } = locals.settings;
    const host = new URL(origin).hostname;
    const feed = await loadFeed(locals.services().pool, hash);
    const file =
      feed === null
        ? emptyFile({ host, organisation })
        : eventsFile(withSeasonDates(feed.events, feed.dates), {
            locale: feed.locale,
            host,
            name: translate(feed.locale, 'events.file.own', { organisation }),
            page: new URL(CALENDAR_PATH, origin).href,
          });
    return new Response(file, {
      status: 200,
      headers: {
        ...PRIVATE,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="calendar.ics"',
      },
    });
  } catch (error) {
    log.error('feed failed', { ...failureFields(error), requestId: locals.requestId });
    return new Response(null, { status: failureStatus(error), headers: PRIVATE });
  }
}) satisfies APIRoute;
