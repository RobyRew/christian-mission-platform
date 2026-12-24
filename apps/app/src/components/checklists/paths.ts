/**
 * The addresses of the checklists' pages (docs/slices/P2-06.md, "Routes and guards"). A season is named by
 * its id, which the guard reads as the target of `checklists.use` or `applications.read`.
 */

/** Rules and checklists: the person's list, of the season `?season=` names. */
export const CHECKLISTS_PATH = '/checklists';

/** The rules, and the acknowledgement of them. */
export const RULES_PATH = '/checklists/rules';

/**
 * The checklists of a season under an address of their own: what a tick posts to, and the copy a device keeps
 * (docs/slices/P3-06.md). Opened by a person it leads to `CHECKLISTS_PATH`, which is the address to link to: the
 * season's page in the portal and the list of refused writes still name this one, and take that step more.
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
