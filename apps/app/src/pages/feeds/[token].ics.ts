/**
 * `GET /feeds/<token>.ics` (docs/slices/P2-07.md, choice 7; POR-05): a person's events as a calendar file,
 * for a calendar subscribed to their secret link, in the person's language. Public: the token is the only key,
 * and no session is read; the loader reads under the system context `calendar-feed`. A token that is not one
 * in form, unknown or revoked, or a suspended person's, is a 404 without a body, with nothing said of why.
 * The answer is stored by no cache and indexed by no engine. A failure is logged by its name and code under
 * the route's pattern, never with the token, and answered 503 when the database did not answer, else 500.
 */
import type { APIRoute } from 'astro';
import { createLogger } from '@platform/core/log';
import { translate } from '@platform/i18n';
import { feedTokenHash } from '@platform/season/events/feed';

import { failureStatus } from '../../components/application/failure.ts';
import { eventsFile } from '../../components/events/ics.ts';
import { loadFeed } from '../../components/events/load.ts';
import { failureFields } from '../../database.ts';

export const prerender = false;

const log = createLogger({ service: 'app' }).child({ route: '/feeds/[token].ics' });

const PRIVATE = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export const GET = (async ({ locals, params }) => {
  try {
    const hash = feedTokenHash(params['token'] ?? '');
    if (hash === undefined) return new Response(null, { status: 404, headers: PRIVATE });
    const feed = await loadFeed(locals.services().pool, hash);
    if (feed === null) return new Response(null, { status: 404, headers: PRIVATE });
    const file = eventsFile(feed.events, {
      locale: feed.locale,
      host: new URL(locals.settings.origin).hostname,
      name: translate(feed.locale, 'events.file.own', {
        organisation: locals.settings.organisation,
      }),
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
