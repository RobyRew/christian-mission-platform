/**
 * The addresses of the pages of travel, contributions and the T-shirt order (docs/slices/P2-04.md, "Routes
 * and guards"). A page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** Who arrives and who leaves in a season, by day and hour: a view of People. */
export const ARRIVALS_PATH = '/people/arrivals';

/** The contributions of a season's accepted people, in the control panel. */
export const CONTRIBUTIONS_PATH = '/admin/contributions';

/** A person's own trips, in the portal. */
export const TRAVEL_PATH = '/travel';

/** The travel form of the person's season whose slug is `slug`. */
export function travelFormPath(slug: string): string {
  return `${TRAVEL_PATH}/${encodeURIComponent(slug)}`;
}

/** The T-shirt order of a season. */
export function tshirtsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/tshirts`;
}

/** The file of a season's T-shirt order. */
export function tshirtsFilePath(season: string): string {
  return `${tshirtsPath(season)}/file`;
}
