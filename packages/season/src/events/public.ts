/**
 * The public events (docs/slices/P2-07.md; PUB-06), read through the view `event_public` of
 * 0038_events.sql and 0094_calendar_links.sql: public events of no season or of a season the public site
 * shows. `web` reads it as `web_ro`, and `app` for the public calendar file. Raw SQL with bound values only.
 */
import type { Queryable } from '@platform/db/context';

import type { CalendarEvent } from './calendar.ts';

/** A public event, with what a calendar file names of it. */
export interface PublicEvent extends CalendarEvent {
  /** Raised by each change, so that a calendar tells a change from a second copy. */
  version: number;
  updatedAt: Date;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The most public events one reading gives. */
export const PUBLIC_MOST = 500;

/**
 * The public events that end at or after `from` and start before `to` (either left open with null), soonest
 * first.
 */
export async function readPublicEvents(
  client: Queryable,
  span: { from: Date | null; to: Date | null },
): Promise<PublicEvent[]> {
  return rowsOf<PublicEvent>(
    await client.query(
      `select id::text as id, kind, title, description, place, starts_at as "startsAt", ends_at as "endsAt",
              all_day as "allDay", time_zone as "timeZone", cancelled, season_name as "seasonName",
              region_name as "regionName", version, updated_at as "updatedAt"
         from event_public
        where ($1::timestamptz is null or ends_at >= $1::timestamptz)
          and ($2::timestamptz is null or starts_at < $2::timestamptz)
        order by starts_at, id
        limit ${String(PUBLIC_MOST)}`,
      [span.from, span.to],
    ),
  );
}
