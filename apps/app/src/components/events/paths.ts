/**
 * The addresses of the events' pages and files (docs/slices/P2-07.md, "Routes and guards"). An id is written
 * as the database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** Where the office's calendar posts what is done on it; a read leads on to `CALENDAR_PATH`. */
export const EVENTS_PATH = '/admin/events';

/** Where a new event is posted. */
export const NEW_EVENT_PATH = '/admin/events/new';

/** Where what is done with one event is posted. */
export function eventPath(event: string): string {
  return `${EVENTS_PATH}/${encodeURIComponent(event)}`;
}

/** The calendar: the season's for the office, a person's own for everybody else. */
export const CALENDAR_PATH = '/calendar';

/** The programme of a day of a leader's own team. */
export const TEAM_DAY_PATH = '/calendar/programme';

/** "Add to my calendar": the person's calendar links. */
export const FEED_PATH = '/calendar/feed';

/** A person's feed, at its token. */
export function feedFilePath(token: string): string {
  return `/feeds/${encodeURIComponent(token)}.ics`;
}
