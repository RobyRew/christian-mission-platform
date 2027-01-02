/**
 * The addresses of the inbox (docs/slices/P1-23.md, section 4; docs/slices/P1-09.md, "Access" and rulings 25 to 28): the
 * list, which is the place Messages itself, a message of it, where its forms post, and the routes a visitor chooses
 * among. Each is drawn through `withQuery` of ../staff/paths.ts, which keeps the language the page was opened in.
 */
import { MESSAGES_PATH } from '../messages/paths.ts';

/** The list of messages and location proposals. */
export const INBOX_PATH = MESSAGES_PATH;

/** Where the inbox stood before, and where its forms post. The menu knows its list by this pattern. */
const POSTS_PATH = '/admin/inbox';
export const INBOX_PLACE = POSTS_PATH;

/** The subjects of the contact form and who gets each, a section of Settings (docs/slices/P1-23.md, section 5). */
export const ROUTES_PATH = '/settings/contact';
/** Where a subject is posted, and the address their page had, which leads on. */
export const ROUTES_POST = `${POSTS_PATH}/routes`;

/** A message. `id` is an id in the spelling of `normalId`. */
export function messagePath(id: string): string {
  return `${INBOX_PATH}/${id}`;
}

/** Where each form of a message posts. */
export function messagePost(id: string): string {
  return `${POSTS_PATH}/${id}`;
}
