/**
 * The addresses of what is sent to many (docs/slices/P1-23.md, section 4): Sent, a view of Messages, a new message and
 * the subscribers are read at their short addresses, and every form is still posted to the address its page had before
 * (docs/slices/P2-08.md, "Routes and guards"), where a refused post draws the same page. An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */
import { DOOR_PATH } from '../door/paths.ts';

/** What was sent and what waits to be, a view of Messages. */
export const SENT_PATH = '/messages/sent';

/** A new message. */
export const NEW_MESSAGE_PATH = '/messages/new';

/** The addresses the site writes to when a season is announced. */
export const SUBSCRIBERS_PATH = '/messages/subscribers';

/** The patterns of the two pages of one message, as the routes and the manifest name them. */
export const SENT_PATTERN = `${SENT_PATH}/[campaign]`;
export const DRAFT_PATTERN = `${NEW_MESSAGE_PATH}/[campaign]`;

/** One message that left, an email or one of the app. */
export function sentPath(message: string): string {
  return `${SENT_PATH}/${encodeURIComponent(message)}`;
}

/** A message that is still being written. */
export function draftPath(campaign: string): string {
  return `${NEW_MESSAGE_PATH}/${encodeURIComponent(campaign)}`;
}

/** Where a new message by email is posted. */
export const CAMPAIGNS_PATH = '/admin/campaigns';

/** Where the forms of the subscribers are posted. */
export const NEWSLETTER_PATH = '/admin/newsletter';

/** Where the forms of one message are posted. */
export function campaignPath(campaign: string): string {
  return `${CAMPAIGNS_PATH}/${encodeURIComponent(campaign)}`;
}

/** Where a message in the app, for a season or some of its teams, is posted and taken away. */
export function announcementsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/announcements`;
}

/** The page of an unsubscribe link. */
export const UNSUBSCRIBE_PAGE = '/unsubscribe';

/** Today, at the door, where a message in the app is read: the button of its email. */
export const PORTAL_HOME_PATH = DOOR_PATH;

/** What the address of a draft asks before it is sent: the question stands over the page (SendSheet.astro). */
export const ASK_SEND = { ask: 'send' } as const;

/** Whether the address asks it. */
export const asksSend = (url: URL): boolean => url.searchParams.get('ask') === ASK_SEND.ask;

/** The parameter that names what a new message starts from: an earlier one, or one of the two starters. */
export const FROM_PARAMETER = 'from';

/** The way a new message begins with: the old address of the announcements leads to one in the app. */
export const HOW_PARAMETER = 'how';

/** The language whose fields a draft opens with, and which of its readers in it the message is shown for. */
export const LANGUAGE_FIELD = 'words';
export const READER_PARAMETER = 'reader';

/** The reader an address names: the first, or as many after them as "Another reader" was pressed. */
export function readerAt(url: URL): number {
  const at = Number(url.searchParams.get(READER_PARAMETER) ?? '0');
  return Number.isInteger(at) && at > 0 ? at : 0;
}
