/**
 * The addresses of the roles screen (docs/slices/P1-02.md, part 2, rulings 15 and 25): the organisation's
 * screen, a season's, and the step-up that brings a session back to the screen with a recent sign-in.
 */
import { STEP_UP_PATH } from '../../step-up.ts';
import { isOwnPath } from '../../staff.ts';
import { withQuery } from '../staff/paths.ts';

/** The roles screen of the organisation and its regions. */
export const ROLES_PATH = '/admin/roles';

/** Which screen a request reached: the organisation's, or one season's. */
export type Screen = { kind: 'org' } | { kind: 'season'; season: string };

/** The roles screen of one season. */
export function seasonRolesPath(season: string): string {
  return `/admin/seasons/${encodeURIComponent(season)}/roles`;
}

/** The path of a screen. */
export function screenPath(screen: Screen): string {
  return screen.kind === 'org' ? ROLES_PATH : seasonRolesPath(screen.season);
}

/** The parameter that adds the ended and the revoked assignments to the list (ruling 21). */
export const ALL_PARAMETER = 'all';

/** Whether the screen was opened with the history: `?all=1`. */
export function showsAll(url: URL): boolean {
  return url.searchParams.get(ALL_PARAMETER) === '1';
}

/**
 * The screen's own address as it was opened: its path, its language and `?all=1` when it shows the
 * history, with `parameters` beside them.
 */
export function screenAddress(
  screen: Screen,
  url: URL,
  parameters: Readonly<Record<string, string>> = {},
): string {
  return withQuery(screenPath(screen), url, {
    ...(showsAll(url) ? { [ALL_PARAMETER]: '1' } : {}),
    ...parameters,
  });
}

/** The step-up's address, which comes back to `back`, a path of this service (ruling 15). */
export function stepUpAddress(back: string): string {
  if (!isOwnPath(back)) return STEP_UP_PATH;
  return `${STEP_UP_PATH}?returnTo=${encodeURIComponent(back)}`;
}
