/**
 * What a person's own settings read (docs/slices/P1-23.md, section 5.1; docs/portal.md, §3), as the pages they were read
 * it: who the person is and their language, what they are told, their calendar links, their requests about their data
 * and the files made for them, all in one transaction in the person's own context; and who stands in for them, in the read of its own page
 * (components/delegations/delegations.ts), which only whoever may open that page is given.
 */
import type { OwnRequest } from '@platform/apply/portal/requests';
import type { Profile } from '@platform/apply/portal/profile';
import type { Actor } from '@platform/core/access/authorize';
import { type RoleKey, ROLES } from '@platform/core/access/catalogue';
import type { DelegationView } from '@platform/db/delegations';
import type { ExportRow } from '@platform/db/lifecycle/export';
import type { MessageKey } from '@platform/i18n';
import { type FeedLink, readFeedLinks } from '@platform/season/events/feed';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { sees, STAND_IN } from '../../panel/nav.ts';
import { opensPanel } from '../../portal/nav.ts';
import type { PortalPerson } from '../../portal/person.ts';
import { loadDelegations } from '../delegations/delegations.ts';
import { loadOwnExports } from '../lifecycle/load.ts';
import { loadSettings, type SettingsPage } from '../notifications/load.ts';
import { loadNotices, type NoticesPage } from '../notifications/notices.ts';
import { loadAccount, loadOwnRequests } from '../portal/load.ts';
import { UTC } from '../roles/dates.ts';
import { zoneOf } from '../roles/load.ts';

export interface You {
  /** Nothing while no person is linked to the account. */
  profile: Profile | null;
  settings: SettingsPage;
  notices: NoticesPage;
  /** Their calendar links that live (docs/slices/P1-24.md, section 6). */
  calendars: FeedLink[];
  requests: OwnRequest[];
  exports: ExportRow[];
}

export const NOBODY: You = {
  profile: null,
  settings: { kinds: [], devices: [] },
  notices: { kinds: [], seasons: [] },
  calendars: [],
  requests: [],
  exports: [],
};

export function loadYou(pool: pg.Pool, person: string): Promise<You> {
  return asOwn(pool, person, async (client) => ({
    profile: await loadAccount(client, person),
    settings: await loadSettings(client, person),
    notices: await loadNotices(client, person),
    calendars: await readFeedLinks(client),
    requests: await loadOwnRequests(client, person),
    exports: await loadOwnExports(client, person),
  }));
}

/** Whether the person works in the office with the second step, as the frame asks it (src/shell/frame.ts). */
export function inOffice(actor: Actor | undefined): actor is Actor {
  return actor?.secondFactor === true && opensPanel(actor);
}

/** Whether the person may let somebody stand in for them, which the guard of that page says. */
export function mayBeStoodInFor(actor: Actor | undefined): actor is Actor {
  return actor !== undefined && opensPanel(actor) && sees(actor, STAND_IN, {});
}

/** Whether a delegation stands now or is still to come. */
function lasts(view: DelegationView, now: number): boolean {
  return view.revokedAt === null && (view.endsAt === null || view.endsAt.getTime() > now);
}

/** Somebody who stands in for the person, and the zone the days of it are written in. */
export interface StandIn {
  view: DelegationView;
  zone: string;
}

/** Those who stand in for the person now or soon, the first to begin first. */
export async function standIns(
  pool: pg.Pool,
  actor: Actor,
  now: Date = new Date(),
): Promise<StandIn[]> {
  const { by, places } = await loadDelegations(pool, actor);
  return by
    .filter((view) => lasts(view, now.getTime()))
    .sort((one, other) => one.startsAt.getTime() - other.startsAt.getTime())
    .map((view) => ({
      view,
      zone: view.scope.type === 'season' ? zoneOf(view.scope, places.zones) : UTC,
    }));
}

/**
 * What the person is here, by the first of their roles; never which team or place it is held in. A role made in the role
 * editor goes before one the platform gives by itself, as under the name in the side bar (`personLine` of
 * src/shell/frame.ts).
 */
export function roleOf(
  t: (key: MessageKey) => string,
  who: Pick<PortalPerson, 'roles' | 'madeRole'> | undefined,
): string | undefined {
  const held = who?.roles?.assignments.filter((each) => each.delegated === undefined) ?? [];
  const [role] = (Object.keys(ROLES) as RoleKey[]).filter((key) =>
    held.some((each) => each.role === key),
  );
  const made = role === undefined || ROLES[role].automatic ? who?.madeRole : undefined;
  return made ?? (role === undefined ? undefined : t(`roles.role.${role}`));
}

/** Whether the person has a part in a season beside a role of the office; whoever has no role yet applies for one. */
export function goesSomewhere(roles: Actor | undefined): boolean {
  const held = roles?.assignments ?? [];
  return held.length === 0 || held.some((each) => !each.staff || each.scope.type === 'team');
}
