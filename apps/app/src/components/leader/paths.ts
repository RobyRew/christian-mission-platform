/**
 * The addresses of what a leader does for their team, and of a page that moved.
 */

/** The address of the note of a day (docs/slices/P1-22.md, 3.13), where the card of Today and of Team is posted. */
export const DAY_PATH = '/team/day';

/** The page a note was sent from, which its answer leads back to. */
export const DAY_BACKS = ['today', 'team'] as const;
export type DayBack = (typeof DAY_BACKS)[number];

/** The place of the card on either page. */
export const DAY_PLACE = '#team-day';

/** The parameters `names` of an address that leads on, with the values it was asked for with. */
export function keptOf(url: URL, names: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = url.searchParams.get(name);
      return value === null ? [] : [[name, value] as const];
    }),
  );
}

/** The part of a team's health on its page, and what its one form says. */
export const HEALTH_PLACE = '#team-health';
export const HEALTH_OPEN = 'health.open';
