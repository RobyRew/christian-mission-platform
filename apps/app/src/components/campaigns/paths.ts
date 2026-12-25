/**
 * The addresses of the pages of campaigns, announcements and the newsletter (docs/slices/P2-08.md, "Routes and
 * guards"). An id is written as the database gives it; a page keeps `?lang=` through `withQuery` of
 * components/staff/paths.ts.
 */
import { DOOR_PATH } from '../door/paths.ts';

/** The campaigns and the newsletter's notices. */
export const CAMPAIGNS_PATH = '/admin/campaigns';

/** The newsletter's subscribers. */
export const NEWSLETTER_PATH = '/admin/newsletter';

/** The page of an unsubscribe link. */
export const UNSUBSCRIBE_PAGE = '/unsubscribe';

/** Today, at the door, where announcements are read: the button of an announcement's email. */
export const PORTAL_HOME_PATH = DOOR_PATH;

/** One campaign: its words and its audience. */
export function campaignPath(campaign: string): string {
  return `${CAMPAIGNS_PATH}/${encodeURIComponent(campaign)}`;
}

/** One campaign's preview per language, its test and its schedule. */
export function previewPath(campaign: string): string {
  return `${campaignPath(campaign)}/preview`;
}

/** A moment as its field writes it: `2027-06-01T09:00`, in the campaign's time zone. */
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** What a campaign's address asks before it is sent (SendStep.astro): at once when `at` is empty, else at `at`. */
export function askQuery(at: string): Record<string, string> {
  return at === '' ? { ask: 'send' } : { ask: 'schedule', at };
}

/** The moment a campaign's address keeps for its field; empty when it keeps none. */
export function momentOf(url: URL): string {
  const at = url.searchParams.get('at') ?? '';
  return MOMENT.test(at) && !Number.isNaN(Date.parse(`${at}Z`)) ? at : '';
}

/** The question a campaign's address asks, or nothing: `askQuery` read back. */
export function askOf(url: URL): { at: string } | undefined {
  const ask = url.searchParams.get('ask');
  if (ask === 'send') return { at: '' };
  const at = momentOf(url);
  return ask === 'schedule' && at !== '' ? { at } : undefined;
}

/** The announcements of a season. */
export function announcementsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/announcements`;
}
