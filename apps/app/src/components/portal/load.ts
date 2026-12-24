/**
 * What the portal's pages read (docs/slices/P2-02.md), each inside the page's transaction: the person's own
 * context for the person's pages (`asOwn` of src/applicant.ts), the context of `exports.people` for the staff
 * page (`asStaff` of src/staff.ts). The rules are packages/apply/src/portal; this module joins them to what a
 * page draws.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

import { type Dashboard, readDashboard } from '@platform/apply/portal/dashboard';
import { type Profile, readProfile } from '@platform/apply/portal/profile';
import {
  listOwnRequests,
  listRequests,
  type OwnRequest,
  type StaffRequest,
} from '@platform/apply/portal/requests';
import type { Actor } from '@platform/core/access/authorize';
import { readActor } from '@platform/db/actor';
import { type PastSeason, readPastSeasons } from '@platform/season/thanks/past';
import type pg from 'pg';

import { opensPanel } from '../../portal/nav.ts';

/** Whether the session of the request has a second factor, as the guard asks it (src/guard.ts, `Loaders`). */
export type SessionFactor = () => Promise<boolean | 'unknown'>;

/**
 * The second factor of the request being answered, set by the middleware around each request's route
 * (`withSessionFactor`). The portal's routes are guarded by the session alone, so the guard hands them no
 * actor; this is how the portal reads the factor the guard would read, without each page passing it.
 */
const requestFactor = new AsyncLocalStorage<SessionFactor>();

/**
 * Runs `work` with `ask` as the request's second factor. `ask` is called at most once, and only when an
 * actor read under it holds a staff role, as the guard asks it (src/guard.ts).
 */
export function withSessionFactor<T>(ask: SessionFactor, work: () => T): T {
  let asked: Promise<boolean | 'unknown'> | undefined;
  return requestFactor.run(() => (asked ??= ask()), work);
}

/**
 * The person's actor, with the second factor the session has (docs/hardening.md, review H4, P2-15.1). It was
 * read as if a second factor were present, whatever the session held, and two reads took that actor: the
 * team's travel on /portal/team (under the Team Leader's `applications.read`) and the teams' money on the
 * dashboard (under `money.view`), both staff permissions. A person whose session has no second factor, or
 * whose factor the provider could not answer, then read what the control panel refuses them. The actor is
 * now read as the guard reads it: as without a second factor, and with one only when it holds a staff role
 * and the session's factor is `true`; outside a request (no factor set) it is read without one.
 */
async function actorOf(client: pg.PoolClient, person: string): Promise<Actor | undefined> {
  const actor = await readActor(client, person, { secondFactor: false });
  if (!actor?.assignments.some((assignment) => assignment.staff)) return actor;
  const ask = requestFactor.getStore();
  const factor = ask === undefined ? false : await ask();
  return factor === true ? { ...actor, secondFactor: true } : actor;
}

/**
 * What the dashboard draws: the seasons of the person's applications, the seasons they took part in that are
 * in thanks or archived with their thank-you (docs/slices/P4-01.md), and whether the panel opens.
 */
export interface HomePage {
  dashboard: Dashboard;
  past: PastSeason[];
  actor: Actor | undefined;
  panel: boolean;
}

export async function loadHome(
  client: pg.PoolClient,
  person: string,
  now: Date,
): Promise<HomePage> {
  const actor = await actorOf(client, person);
  const dashboard = await readDashboard(client, person, now);
  const past = await readPastSeasons(client, person);
  return { dashboard, past, actor, panel: opensPanel(actor) };
}

/** What a page of the portal needs of a person beyond their own data: the actor, and whether the control panel is theirs. */
export interface MorePage {
  actor: Actor | undefined;
  panel: boolean;
}

export async function loadMore(client: pg.PoolClient, person: string): Promise<MorePage> {
  const actor = await actorOf(client, person);
  return { actor, panel: opensPanel(actor) };
}

/**
 * Which of the person's own assignments `ids` are held in a season that is archived, or for a team of one. The
 * archive ends no staff role, so one that never became active still waits for the second sign-in step years later.
 */
export async function archivedAssignments(
  client: pg.PoolClient,
  ids: readonly string[],
): Promise<Set<string>> {
  const { rows } = await client.query<{ id: string }>(
    `select a.id::text as id
       from role_assignment a
       left join team m on m.id = a.team_id
       join season s on s.id = coalesce(a.season_id, m.season_id)
      where a.person_id = ctx_person() and a.id = any ($1::uuid[]) and s.state = 'archived'`,
    [ids],
  );
  return new Set(rows.map((row) => row.id));
}

/** The person's profile, or null for a person the context does not reach. */
export function loadAccount(client: pg.PoolClient, person: string): Promise<Profile | null> {
  return readProfile(client, person);
}

/** The person's own requests about their data. */
export function loadOwnRequests(client: pg.PoolClient, person: string): Promise<OwnRequest[]> {
  return listOwnRequests(client, person);
}

/** Every request the staff context reaches. */
export function loadStaffRequests(client: pg.PoolClient): Promise<StaffRequest[]> {
  return listRequests(client);
}
