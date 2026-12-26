/**
 * The portal's calendar (docs/slices/P2-07.md; POR-05): the events the person may see, read in their own
 * context through `own_events` of 0038_events.sql, which asks the one rule of who sees an event
 * (`event_visible_to`). Raw SQL with bound values only.
 */
import type { Queryable } from '@platform/db/context';

import type { CalendarEvent } from './calendar.ts';
import type { Audience } from './input.ts';

/** An event of the person's calendar. */
export interface OwnEvent extends CalendarEvent {
  visibility: Audience;
  /** The season it belongs to, by its id; null for one of a region or of the organisation. */
  season?: string | null;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The events the context's person may see that touch the span, soonest first. */
export async function readOwnEvents(
  client: Queryable,
  span: { from: Date; to: Date },
): Promise<OwnEvent[]> {
  return rowsOf<OwnEvent>(
    await client.query(
      `select id::text as id, season::text as season, kind, visibility, title, description, place,
              starts_at as "startsAt", ends_at as "endsAt", all_day as "allDay", time_zone as "timeZone", cancelled,
              season_name as "seasonName", region_name as "regionName"
         from own_events($1, $2)`,
      [span.from, span.to],
    ),
  );
}
