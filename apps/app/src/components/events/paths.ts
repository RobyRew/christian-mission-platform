/**
 * The addresses of the events' pages and files (docs/slices/P2-07.md, "Routes and guards"). An id is written
 * as the database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** The events in the control panel. */
export const EVENTS_PATH = '/admin/events';

/** A new event. */
export const NEW_EVENT_PATH = '/admin/events/new';

/** One event. */
export function eventPath(event: string): string {
  return `${EVENTS_PATH}/${encodeURIComponent(event)}`;
}

/** The portal's calendar. */
export const CALENDAR_PATH = '/calendar';

/** The person's feed link. */
export const FEED_PATH = '/calendar/feed';

/** The public events as a calendar file. */
export const PUBLIC_FILE_PATH = '/events.ics';

/** One public event as a calendar file, in the language of the page. */
export function publicEventFilePath(event: string, locale: string): string {
  const query = new URLSearchParams({ event, lang: locale });
  return `${PUBLIC_FILE_PATH}?${query.toString()}`;
}

/** A person's feed, at its token. */
export function feedFilePath(token: string): string {
  return `/feeds/${encodeURIComponent(token)}.ics`;
}
