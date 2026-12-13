/**
 * The addresses of the checklists' pages (docs/slices/P2-06.md, "Routes and guards"). A season is named by
 * its id, which the guard reads as the target of `checklists.use` or `applications.read`.
 */

/** Rules and checklists: the person's list. */
export const CHECKLISTS_PATH = '/checklists';

/** The rules, and the acknowledgement of them. */
export const RULES_PATH = '/checklists/rules';

/** The checklists of a season, for the person. */
export function seasonChecklistPath(season: string): string {
  return `/checklists/${season}`;
}

/** The anchor of an item on its season's page, which a tick comes back to. */
export function itemAnchor(item: string): string {
  return `item-${item}`;
}

/** The staff view of a season. */
export function staffChecklistsPath(season: string): string {
  return `/admin/seasons/${season}/checklists`;
}
