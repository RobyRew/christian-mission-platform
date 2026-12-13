/**
 * What the portal's pages read (docs/slices/P2-02.md), each inside the page's transaction: the person's own
 * context for the person's pages (`asOwn` of src/applicant.ts), the context of `exports.people` for the staff
 * page (`asStaff` of src/staff.ts). The rules are packages/apply/src/portal; this module joins them to what a
 * page draws.
 */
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

/** The person's actor, as the jobs and the notices read it: with a second factor, for what it holds. */
async function actorOf(client: pg.PoolClient, person: string): Promise<Actor | undefined> {
  return readActor(client, person, { secondFactor: true });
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

/** What "More" needs beyond the manifest: the actor, and whether the control panel opens to it. */
export interface MorePage {
  actor: Actor | undefined;
  panel: boolean;
}

export async function loadMore(client: pg.PoolClient, person: string): Promise<MorePage> {
  const actor = await actorOf(client, person);
  return { actor, panel: opensPanel(actor) };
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
