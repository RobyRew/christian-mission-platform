/**
 * The person's actor for the portal's navigation (docs/portal.md, §3). Fourteen pages gave the layout none, so
 * the tab bar went from five tabs to three from one page to the next and the ones left moved under the thumb.
 * The layout now asks here (`loadMore` of components/portal/load.ts), with the second factor the session has, once per
 * request, its promise kept in `locals.portalActor`. The places are chosen by ./person.ts; this actor says what the
 * session opens: the Receipt button, the control panel and "Also here".
 *
 * It changes what is drawn, not what may be opened: each route keeps its guard. A person whose roles could
 * not be read is drawn the navigation of a session alone, as before.
 */
import type { Actor } from '@platform/core/access/authorize';

import { asOwn } from '../applicant.ts';
import { loadMore } from '../components/portal/load.ts';
import { failure } from '../components/staff/refusal.ts';

export function portalActor(locals: App.Locals): Promise<Actor | undefined> {
  return (locals.portalActor ??= read(locals));
}

async function read(locals: App.Locals): Promise<Actor | undefined> {
  const { person } = locals.access;
  if (person === undefined) return undefined;
  try {
    const { pool } = locals.services();
    return (await asOwn(pool, person, (client) => loadMore(client, person))).actor;
  } catch (error) {
    failure(error, 'portal navigation failed', {
      requestId: locals.requestId,
      page: 'portal.navigation',
    });
    return undefined;
  }
}
