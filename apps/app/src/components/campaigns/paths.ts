/**
 * The addresses of the pages of campaigns, announcements and the newsletter (docs/slices/P2-08.md, "Routes and
 * guards"). An id is written as the database gives it; a page keeps `?lang=` through `withQuery` of
 * components/staff/paths.ts.
 */

/** The campaigns and the newsletter's notices. */
export const CAMPAIGNS_PATH = '/admin/campaigns';

/** The newsletter's subscribers. */
export const NEWSLETTER_PATH = '/admin/newsletter';

/** The page of an unsubscribe link. */
export const UNSUBSCRIBE_PAGE = '/unsubscribe';

/** The portal's home, where announcements are read: the button of an announcement's email. */
export const PORTAL_HOME_PATH = '/home';

/** One campaign: its words and its audience. */
export function campaignPath(campaign: string): string {
  return `${CAMPAIGNS_PATH}/${encodeURIComponent(campaign)}`;
}

/** One campaign's preview per language, its test and its schedule. */
export function previewPath(campaign: string): string {
  return `${campaignPath(campaign)}/preview`;
}

/** The announcements of a season. */
export function announcementsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/announcements`;
}
