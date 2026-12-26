/**
 * The addresses of the checklists' pages (docs/slices/P2-06.md, "Routes and guards"). A season is named by
 * its id, which the guard reads as the target of `checklists.use` or `applications.read`.
 */

/**
 * What to bring and the rules of whoever goes with no season, of the one `?season=` names. Whoever goes has both in My trip
 * (../trip-steps/paths.ts), which is where a link leads, and is led there from here.
 */
export const CHECKLISTS_PATH = '/checklists';

/** What the acknowledgement of the rules posts to; opened, it leads on to the rules. */
export const RULES_PATH = '/checklists/rules';

/**
 * What to bring for a season under an address of its own: what a tick posts to, and My trip as a device keeps it
 * (docs/slices/P3-06.md; docs/slices/P1-22.md, 3.12). Opened by a person it leads on; the list of refused writes still
 * names it, and takes that step more.
 */
export function seasonChecklistPath(season: string): string {
  return `/checklists/${season}`;
}

/** The anchor of an item on the list, which a tick comes back to. */
export function itemAnchor(item: string): string {
  return `item-${item}`;
}

/** The staff view of a season. */
export function staffChecklistsPath(season: string): string {
  return `/admin/seasons/${season}/checklists`;
}
