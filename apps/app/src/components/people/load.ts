/**
 * What the pages of the people directory and of the churches read (docs/slices/P2-01.md), each in one
 * transaction under the context of its route's permission (`asStaff`): the list under `applications.read`
 * for the organisation, a person's page the same, the churches under `seasons.manage`. What the person may
 * do on a page is asked of the guards of the routes its forms post to (`mayUse`).
 */
import type { Actor } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import { type ChurchRow, listChurches } from '@platform/apply/people/churches';
import {
  listPeople,
  type PeoplePage,
  type PeopleView,
  type PersonPage,
  readPerson,
} from '@platform/apply/people/directory';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { type Authentication, isRecentSignIn } from '../../step-up.ts';
import { mayUse } from '../applications/load.ts';

/** What a person's page offers the reader beside reading. */
export interface PersonRights {
  /** Merge records (`applications.decide` for the organisation). */
  merge: boolean;
  /** Suspend an account (`system.manage`), never the reader's own. */
  suspend: boolean;
  /**
   * Whether the session signed in recently with a second factor, as the route of a suspension asks
   * (`recent`): without it the page draws the way to confirm it, not the form (as the roles screen does).
   */
  recent: boolean;
}

export function personRights(
  actor: Actor,
  person: string,
  session: Authentication,
  now: number,
): PersonRights {
  return {
    merge: mayUse(actor, 'applications.decide', ORGANISATION),
    suspend: actor.person !== person && mayUse(actor, 'system.manage', ORGANISATION),
    recent: isRecentSignIn(session, now),
  };
}

/** One page of the directory. */
export async function loadDirectory(
  pool: pg.Pool,
  actor: Actor,
  view: PeopleView,
): Promise<PeoplePage> {
  return asStaff(pool, actor, 'applications.read', (client) => listPeople(client, view));
}

/** One person's page. */
export async function loadPerson(pool: pg.Pool, actor: Actor, person: string): Promise<PersonPage> {
  return asStaff(pool, actor, 'applications.read', (client) => readPerson(client, person));
}

/** The churches, with a search when one is given. */
export async function loadChurchList(
  pool: pg.Pool,
  actor: Actor,
  search: string,
): Promise<ChurchRow[]> {
  return asStaff(pool, actor, 'seasons.manage', (client) => listChurches(client, search));
}
