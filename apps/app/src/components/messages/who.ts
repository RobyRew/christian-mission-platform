/**
 * Who opens the place Messages (docs/slices/P1-23.md, section 4). Its address is one for everybody, behind the session
 * alone, so the page asks here what the guard of the inbox asks (`INBOX` of src/routes.ts): the person's roles with the
 * second step of this session. Whoever passes it has the inbox; everybody else has "For me".
 */
import type { Actor } from '@platform/core/access/authorize';

import { sees } from '../../panel/nav.ts';
import { portalActor } from '../../portal/actor.ts';

/** The page whose guard decides. */
const INBOX_PAGE = '/admin/inbox';

/**
 * The actor of whoever answers the inbox, put on the request as the guard of a page of the office puts it; `undefined`
 * for everybody else, whose request stays as it was.
 */
export async function inboxActor(locals: App.Locals): Promise<Actor | undefined> {
  const actor = locals.access.actor ?? (await portalActor(locals));
  if (actor?.secondFactor !== true || !sees(actor, INBOX_PAGE, {})) return undefined;
  locals.access = { ...locals.access, actor };
  return actor;
}
