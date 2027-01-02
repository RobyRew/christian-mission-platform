/**
 * The addresses of the teams' pages (docs/slices/P2-03.md, "Routes and guards"). An id is written as the
 * database gives it; a page keeps `?lang=` through `withQuery` of components/staff/paths.ts.
 */

/** The places the teams go to, a section of Settings (docs/slices/P1-23.md, section 5). */
export const PLACES_PATH = '/settings/places';
/** Where they are posted, and the address their page had, which leads on. */
export const PLACES_POST = '/admin/locations';

/** A person's own team (docs/slices/P1-23.md, section 4). */
export const PORTAL_TEAM_PATH = '/team';

/** The second-factor page, where a waiting Team Leader role becomes active. */
export const SECOND_FACTOR_PATH = '/account/second-factor';

/**
 * The teams of the season in hand (docs/slices/P1-23.md, section 4); a season that is not the one that stands anyway is
 * said in `?season=`.
 */
export const TEAMS_PATH = '/teams';

/** The list of people, whose rows are moved between the teams as well. */
const PEOPLE = '/people';

/** One of them. */
export function teamAt(team: string): string {
  return `${TEAMS_PATH}/${encodeURIComponent(team)}`;
}

/** Where the posts of a season's teams go, and the address their page had, which leads on. */
export function teamsPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/teams`;
}

/** Where a person's experience is posted, and the address the board had, which leads on. */
export function boardPath(season: string): string {
  return `${teamsPath(season)}/board`;
}

/** Where a move of one or several people is posted, and its Undo. */
export function movePath(season: string): string {
  return `${teamsPath(season)}/move`;
}

/** Where the posts of one team go, and the address its page had, which leads on. */
export function teamPath(season: string, team: string): string {
  return `${teamsPath(season)}/${encodeURIComponent(team)}`;
}

/** What an address of the teams says of one moment, which the way back to them leaves out. */
const LEFT_BEHIND = [
  'moved',
  'undo',
  'tick',
  'person',
  'add',
  'with',
  'item',
  'done',
  'count',
  'opening',
  'back',
] as const;

/**
 * Where a move leads back to: the list of people, the teams or one of them, as the page that sent it was opened, without
 * what an earlier move left in its address. Anything else is the teams: an address in a form is what somebody wrote.
 */
export function backOf(given: string | null, url: URL): URL {
  const home = new URL(TEAMS_PATH, url);
  let back: URL;
  try {
    back = new URL(given ?? TEAMS_PATH, url);
  } catch {
    return home;
  }
  const known =
    back.pathname === PEOPLE ||
    back.pathname === TEAMS_PATH ||
    (back.pathname.startsWith(`${TEAMS_PATH}/`) &&
      /^[0-9a-f-]{36}$/i.test(back.pathname.slice(TEAMS_PATH.length + 1)));
  if (back.origin !== url.origin || !known) return home;
  for (const name of LEFT_BEHIND) back.searchParams.delete(name);
  back.hash = '';
  return back;
}
