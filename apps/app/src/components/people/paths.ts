/**
 * The addresses of a person of the directory and of the list of churches (docs/slices/P2-01.md, "Routes and
 * guards"). The list of everybody has its own (directory/paths.ts).
 *
 * A person is opened at `/everyone/<person>` (docs/slices/P1-23.md, section 4); what their page posts to keeps the
 * address it had, and the old address of the page leads on to the new one.
 */
/** Under which a person's page has its posts. */
const POSTS = '/admin/people';

/** The churches and the regions, a section of Settings (docs/slices/P1-23.md, section 5). */
export const CHURCHES_PATH = '/settings/churches';
/** Where a church is posted, and the address the list of churches had, which leads on. */
export const CHURCHES_POST = '/admin/churches';

/** The page of the manifest a person of the directory stands at. */
export const PERSON_PLACE = '/everyone/[person]';

/** A person's page. */
export function personPath(person: string): string {
  return `/everyone/${encodeURIComponent(person)}`;
}

/** Where a person's page posts a merge. */
export function mergePath(person: string): string {
  return `${POSTS}/${encodeURIComponent(person)}/merge`;
}

/** Where a person's page posts a suspension or its lifting. */
export function suspensionPath(person: string): string {
  return `${POSTS}/${encodeURIComponent(person)}/suspension`;
}
