/**
 * `GET /calendar/<id>.ics`: one date of the site as a calendar file, the "Add to my calendar" of its row, in
 * the language of the page it was asked from; or, as `season-<slug>`, the days of a public season still to come in
 * one file, the "Add the dates to my calendar" of Get ready (docs/slices/P1-22.md, 3.14). It reads what the page
 * reads and no more: the public events and the key dates of the public seasons. An id that names no row, and a
 * season with no day to come, is 404; a failed reading, logged by its reader, is 503. Nothing is stored, since the
 * language is the visitor's own.
 */
import type { APIRoute } from 'astro';
import { translator } from '@platform/i18n';

import { agendaItems, calendarSeasons } from '../../calendar.ts';
import { calendarFile, daysFile } from '../../calendar-file.ts';
import { EventReadError, publicEvents } from '../../events.ts';
import { daysAhead } from '../../ready.ts';
import { publicSeasons, SeasonReadError } from '../../season.ts';

export const prerender = false;

/** An id as the agenda writes it: `event-<uuid>` or `date-<slug>-<day>`. */
const ROW_ID = /^(?:event|date)-[A-Za-z0-9-]{1,120}$/;
/** The days of a season: `season-<slug>`. */
const SEASON_ID = /^season-([a-z0-9-]{1,60})$/;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function fileResponse(file: string, id: string): Response {
  return new Response(file, {
    headers: {
      ...NO_STORE,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${id}.ics"`,
    },
  });
}

export const GET: APIRoute = async ({ locals, params }) => {
  const id = params['date'] ?? '';
  const slug = SEASON_ID.exec(id)?.[1];
  if (slug === undefined && !ROW_ID.test(id)) {
    return new Response(null, { status: 404, headers: NO_STORE });
  }
  const { locale, settings } = locals;
  const now = new Date();
  try {
    if (slug !== undefined) {
      const season = (await publicSeasons()).find((one) => one.slug === slug);
      const days =
        season === undefined ? [] : daysAhead(season, { locale, now, t: translator(locale) });
      if (days.length === 0) return new Response(null, { status: 404, headers: NO_STORE });
      return fileResponse(daysFile(days, { host: new URL(settings.appOrigin).hostname, now }), id);
    }
    const [seasons, events] = await Promise.all([
      publicSeasons(),
      publicEvents({ from: null, to: null }),
    ]);
    const item = agendaItems(calendarSeasons(seasons, locale, now), events, {
      locale,
      now,
      t: translator(locale),
    }).find((row) => row.id === id);
    if (item === undefined) return new Response(null, { status: 404, headers: NO_STORE });
    const event = events.find((one) => `event-${one.id}` === id);
    const file = calendarFile(item, {
      host: new URL(settings.appOrigin).hostname,
      now: event?.updatedAt ?? now,
      end: event === undefined || event.allDay ? null : event.endsAt,
    });
    return fileResponse(file, id);
  } catch (failure) {
    if (failure instanceof SeasonReadError || failure instanceof EventReadError) {
      return new Response(null, { status: 503, headers: NO_STORE });
    }
    throw failure;
  }
};
