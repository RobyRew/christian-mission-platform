/**
 * The ids of the controls a refusal of the inbox leads to (docs/slices/P1-09.md, rulings 27 and 28): the
 * two of a message's page, and those of a route's form by the field's name in the post.
 */

/** The text of a reply. */
export const REPLY_ID = 'reply-body';
/** The person a message is given to. */
export const ASSIGNEE_ID = 'assign-assignee';
/** What is done with a message: the sheet the bar of a phone opens. */
export const HANDLING_ID = 'handling';

/**
 * The start of the ids of a route's form: `route-<key>`, or `add` for the form of a new one. A key holds no
 * hyphen, so no route's form takes the ids of the other.
 */
export function routePrefix(key: string | undefined): string {
  return key === undefined ? 'add' : `route-${key}`;
}

/** The id of a field's control in a route's form, by its name in the post (`label.ro`). */
export function routeFieldId(key: string | undefined, name: string): string {
  return `${routePrefix(key)}-${name.replace('.', '-')}`;
}
