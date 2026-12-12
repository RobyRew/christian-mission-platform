/**
 * The addresses of the inbox (docs/slices/P1-09.md, "Access" and rulings 25 to 28): the list, a message of
 * it, and the routes a visitor chooses among. Each is drawn through `withQuery` of ../staff/paths.ts, which
 * keeps the language the page was opened in.
 */

/** The list of messages and location proposals. */
export const INBOX_PATH = '/admin/inbox';

/** The routes of the contact form. */
export const ROUTES_PATH = `${INBOX_PATH}/routes`;

/** A message, and where each of its forms posts. `id` is an id in the spelling of `normalId`. */
export function messagePath(id: string): string {
  return `${INBOX_PATH}/${id}`;
}
