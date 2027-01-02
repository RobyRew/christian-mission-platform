/**
 * The addresses of who holds what (docs/slices/P1-02.md, part 2, rulings 15 and 25; docs/slices/P1-23.md, sections 4
 * and 5): Access of the organisation, "Who runs it" of a season, the addresses their acts are posted to, and the step-up
 * that brings a session back with a recent sign-in.
 */
import { STEP_UP_PATH } from '../../step-up.ts';
import { isOwnPath } from '../../staff.ts';
import { withQuery } from '../staff/paths.ts';

/** Access: whoever is always in the office. */
export const ACCESS_PATH = '/settings/access';
/** What each role may do. */
export const ROLE_TABLE_PATH = '/settings/access/roles';
/** Who runs the season in hand. */
export const RUNS_PATH = '/season/roles';
/** The people who can be given access, for the field that completes. */
export const FIND_PATH = '/admin/complete/access';

/** Where the acts on a role of the organisation or of a region are posted. A read leads on to Access. */
export const ROLES_PATH = '/admin/roles';

/** Which screen a request reached: the organisation's, or one season's. */
export type Screen = { kind: 'org' } | { kind: 'season'; season: string };

/** Where the acts on a role of one season are posted. A read leads on to "Who runs it". */
export function seasonRolesPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/roles`;
}

/** The path a screen is read at. */
export function screenPath(screen: Screen): string {
  return screen.kind === 'org' ? ACCESS_PATH : RUNS_PATH;
}

/** The path the acts of a screen are posted to. */
export function postPath(screen: Screen): string {
  return screen.kind === 'org' ? ROLES_PATH : seasonRolesPath(screen.season);
}

/** The parameter that opens the sheet "Give access", and the one that names the role it begins with. */
export const GIVE_PARAMETER = 'give';
export const ROLE_PARAMETER = 'role';
/** The parameter that opens the sheet of one role somebody holds, or of one invitation, by its id. */
export const OPEN_PARAMETER = 'open';

/** The parameter that adds the ended and the revoked assignments to the list (ruling 21). */
export const ALL_PARAMETER = 'all';

/** Whether the screen was opened with the history: `?all=1`. */
export function showsAll(url: URL): boolean {
  return url.searchParams.get(ALL_PARAMETER) === '1';
}

/**
 * The screen's own address as it was opened: its path, its season, its language and `?all=1` when it shows the
 * history, with `parameters` beside them.
 */
export function screenAddress(
  screen: Screen,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(screenPath(screen), url, {
    ...(screen.kind === 'season' ? { season: screen.season } : {}),
    ...(showsAll(url) ? { [ALL_PARAMETER]: '1' } : {}),
    ...parameters,
  });
}

/** Where a form of the screen posts, with what the screen was opened with. */
export function postAddress(screen: Screen, url: URL): string {
  return withQuery(postPath(screen), url, showsAll(url) ? { [ALL_PARAMETER]: '1' } : {});
}

/** What an address of before asked for, that its screen is still opened with. */
const KEPT = ['done', 'id', GIVE_PARAMETER, ROLE_PARAMETER, OPEN_PARAMETER] as const;

/** A read of the address the acts are posted to, led on to the screen with what it asked for. */
export function ledOn(screen: Screen, url: URL): string {
  const asked = KEPT.flatMap((name) => {
    const value = url.searchParams.get(name);
    return value === null ? [] : [[name, value] as const];
  });
  return screenAddress(screen, url, Object.fromEntries(asked));
}

/** The step-up's address, which comes back to `back`, a path of this service (ruling 15). */
export function stepUpAddress(back: string): string {
  if (!isOwnPath(back)) return STEP_UP_PATH;
  return `${STEP_UP_PATH}?returnTo=${encodeURIComponent(back)}`;
}
