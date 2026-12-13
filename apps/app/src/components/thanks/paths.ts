/** The addresses of the thanks and the past seasons (docs/slices/P4-01.md, "Routes and guards"). */

/** The past seasons of the portal: those in thanks or archived the person took part in. */
export const PAST_SEASONS_PATH = '/portal/seasons';

/** One past season of the portal, by the season's id. */
export function pastSeasonPath(season: string): string {
  return `${PAST_SEASONS_PATH}/${season}`;
}

/**
 * The Chat tab of the portal (docs/slices/P2-14.md), where the chat service shows a season's stored
 * conversations: linked, never read here.
 */
export const CHAT_PATH = '/chat';

/** The thank-you tab of a season in the control panel. */
export function thanksPath(season: string): string {
  return `/admin/seasons/${season}/thanks`;
}

/** The state tab of a season, where it is archived. */
export function statePath(season: string): string {
  return `/admin/seasons/${season}/state`;
}

/** The roles tab of a season, where the people who hold Alumni are listed. */
export function rolesPath(season: string): string {
  return `/admin/seasons/${season}/roles`;
}
