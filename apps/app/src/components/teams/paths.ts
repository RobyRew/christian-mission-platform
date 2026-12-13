/**
 * The addresses of the teams' pages (docs/slices/P2-03.md, "Routes and guards"). An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** The catalogue of locations. */
export const LOCATIONS_PATH = '/admin/locations';

/** A member's own teams, drawn in the frame of App.astro until the portal's shell takes it in. */
export const PORTAL_TEAM_PATH = '/portal/team';

/** The second-factor page, where a waiting Team Leader role becomes active. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

/** The teams of a season, with its views and the publication. */
export function teamsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/teams`;
}

/** The assignment board of a season. */
export function boardPath(season: string): string {
  return `${teamsPath(season)}/board`;
}

/** One team of a season. */
export function teamPath(season: string, team: string): string {
  return `${teamsPath(season)}/${encodeURIComponent(team)}`;
}
