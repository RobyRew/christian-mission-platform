/**
 * What a person's page and the page of the churches read (docs/slices/P2-01.md), each in one
 * transaction under the context of its route's permission (`asStaff`): a person's page under `applications.read`
 * for the organisation, the churches under `seasons.manage`. What the person may
 * do on a page is asked of the guards of the routes its forms post to (`mayUse`).
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import { churchCounts, type ChurchRow, listChurches } from '@platform/apply/people/churches';
import { type PersonPage, readPerson } from '@platform/apply/people/directory';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { type Authentication, isRecentSignIn } from '../../step-up.ts';
import { mayUse } from '../applications/load.ts';

/** What a person's page offers the reader beside reading. */
export interface PersonRights {
  /** Merge records (`applications.decide` for the organisation). */
  merge: boolean;
  /** Suspend a person (`system.manage`), never the reader. */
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

/**
 * How many people came from each church (docs/slices/P1-23.md, section 5), for whoever reads the applications of the
 * whole organisation; nothing for anybody else, whose reach would make a smaller number of it.
 */
export async function loadChurchCounts(
  pool: pg.Pool,
  actor: Actor,
): Promise<ReadonlyMap<string, number> | undefined> {
  if (!isPlain(authorize(actor, 'applications.read', ORGANISATION))) return undefined;
  return asStaff(pool, actor, 'applications.read', churchCounts);
}
