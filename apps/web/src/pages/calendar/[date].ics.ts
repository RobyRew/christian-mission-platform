/**
 * `GET /calendar/<id>.ics`: one row of `/calendar` as a calendar file, the "Add to calendar" of the row, in
 * the language of the page it was asked from. It reads what the page reads and no more: the public events and
 * the key dates of the public seasons. An id that names no row is 404; a failed reading, logged by its
 * reader, is 503. Nothing is stored, since the language is the visitor's own.
 */
import type { APIRoute } from 'astro';
import { translator } from '@platform/i18n';

import { agendaItems, calendarSeasons } from '../../calendar.ts';
import { calendarFile } from '../../calendar-file.ts';
import { EventReadError, publicEvents } from '../../events.ts';
import { publicSeasons, SeasonReadError } from '../../season.ts';

export const prerender = false;

/** An id as the agenda writes it: `event-<uuid>` or `date-<slug>-<day>`. */
const ROW_ID = /^(?:event|date)-[A-Za-z0-9-]{1,120}$/;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

export const GET: APIRoute = async ({ locals, params }) => {
  const id = params['date'] ?? '';
  if (!ROW_ID.test(id)) return new Response(null, { status: 404, headers: NO_STORE });
  const { locale, settings } = locals;
  const now = new Date();
  try {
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
    return new Response(file, {
      headers: {
        ...NO_STORE,
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${id}.ics"`,
      },
    });
  } catch (failure) {
    if (failure instanceof SeasonReadError || failure instanceof EventReadError) {
      return new Response(null, { status: 503, headers: NO_STORE });
    }
    throw failure;
  }
};
