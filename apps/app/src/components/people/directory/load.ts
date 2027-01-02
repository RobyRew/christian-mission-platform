/**
 * What the list of All people is drawn from (docs/slices/P1-23.md, section 7), read once for its page and for the posts
 * of its ticked rows, which draw it again: a piece of the list under `applications.read` for the organisation, and the
 * last teams of its people under `teams.read`, for whoever holds that too. Without it no team is drawn and no word of
 * one (docs/slices/P1-24.md, 2.3).
 *
 * The season people are new in, come in and wait for an answer in is the one that stands (panel/season.ts), whichever
 * the frame is on, and none once its last day is over: they came then.
 */
import {
  EVERYONE_SEARCH_LONGEST,
  type EveryonePage,
  readEveryone,
} from '@platform/apply/people/everyone';
import type { Entry } from '@platform/apply/people/invite';
import type { Actor } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import { type LastTeam, lastTeams } from '@platform/season/teams/last';

import { placeOf } from '../../../panel/nav.ts';
import { type FrameSeason, panelFrame, standing } from '../../../panel/season.ts';
import { asStaff } from '../../../staff.ts';
import { mayUse } from '../../applications/load.ts';
import { readAdded } from '../../roles/load.ts';
import { openFind } from './find.ts';
import { type Asked, askedOf, entryOf, EVERYONE_PATH } from './paths.ts';

/** What the ticked rows can have done, each by the guard of its own post. */
export interface EveryoneRights {
  invite: boolean;
  write: boolean;
  export: boolean;
  /** Reads who is in which team. */
  teams: boolean;
  /** Is told who holds a role, as the lists of the roles tell it. */
  roles: boolean;
}

export function everyoneRights(actor: Actor): EveryoneRights {
  const writes = mayUse(actor, 'campaigns.send', ORGANISATION);
  return {
    invite: writes,
    write: writes,
    export: mayUse(actor, 'exports.people', ORGANISATION),
    teams: mayUse(actor, 'teams.read', ORGANISATION),
    roles: mayUse(actor, 'roles.assign', ORGANISATION),
  };
}

/**
 * Whether the actor reads everybody: what the posts of the ticked rows ask beside their own guard, since each draws the
 * list again. A role that writes or exports for the organisation and reads nobody is answered 403 there.
 */
export function readsEveryone(actor: Actor): boolean {
  return mayUse(actor, 'applications.read', ORGANISATION);
}

/** Whether a season takes applications today, as `season_accepts_applications` (0021_application.sql) says it. */
export function takesApplications({ state, days, today }: FrameSeason): boolean {
  const { registration_opens_on: opens, registration_closes_on: closes } = days;
  return (
    state === 'registration_open' &&
    opens !== null &&
    closes !== null &&
    opens <= today &&
    today <= closes
  );
}

/** The season an invitation is to: the one in the frame, else the one that stands, else the next one that is open. */
export function seasonToInvite(
  seasons: readonly FrameSeason[],
  framed: FrameSeason | undefined,
): FrameSeason | undefined {
  const open = seasons.filter(takesApplications);
  const stands = standing(open);
  return open.find(({ id }) => id === framed?.id) ?? stands;
}

/** The seasons of the marks, the latest of them last. */
export const YEARS_DRAWN = 4;

export function seasonsDrawn(seasons: readonly FrameSeason[]): FrameSeason[] {
  const first = ({ days }: FrameSeason): string => days.starts_on ?? '';
  return seasons
    .filter((season) => season.state !== 'draft' && season.days.starts_on !== null)
    .sort((one, other) => (first(one) < first(other) ? -1 : 1))
    .slice(-YEARS_DRAWN);
}

/** The season that stands, until its last day is over. */
export function seasonNow(seasons: readonly FrameSeason[]): FrameSeason | undefined {
  const season = standing(seasons.filter(({ state }) => state !== 'draft'));
  if (season === undefined || season.state === 'archived') return undefined;
  return season.days.ends_on !== null && season.days.ends_on < season.today ? undefined : season;
}

/** The list as it is drawn. */
export interface EveryoneScreen {
  asked: Asked;
  /** The words of the search, opened; empty without one. */
  search: string;
  page: EveryonePage;
  /** By person; null for a reader who may not know. */
  teams: ReadonlyMap<string, LastTeam> | null;
  /** The names of the roles a System Admin added, by their key. */
  roles: ReadonlyMap<string, string>;
  /** The season that stands. */
  now: FrameSeason | undefined;
  /** Every season the reader knows. */
  seasons: readonly FrameSeason[];
  /** The season an invitation is to; none while no season takes applications. */
  invites: FrameSeason | undefined;
  rights: EveryoneRights;
  actor: string;
}

export async function readScreen(a: {
  locals: App.Locals;
  actor: Actor;
  url: URL;
}): Promise<EveryoneScreen> {
  const { locals, actor, url } = a;
  const { pool } = locals.services();
  const { seasons, season } = await panelFrame(
    locals,
    actor,
    placeOf(EVERYONE_PATH, EVERYONE_PATH, {}),
    url,
  );
  const rights = everyoneRights(actor);
  const { view, find } = askedOf(url);
  const opened = openFind(locals.settings.sessionSecret, actor.person, find);
  const search = opened !== undefined && opened.length <= EVERYONE_SEARCH_LONGEST ? opened : '';
  const now = seasonNow(seasons);
  const { page, added } = await asStaff(pool, actor, 'applications.read', async (client) => ({
    page: await readEveryone(client, { season: now?.id ?? null, view, search }),
    added: await readAdded(client),
  }));
  const people = page.rows.flatMap((row) => (row.kind === 'person' ? [row.id] : []));
  const teams = rights.teams
    ? await asStaff(pool, actor, 'teams.read', (client) => lastTeams(client, people))
    : null;
  return {
    asked: {
      view: { ...view, page: Math.min(view.page, page.pages) },
      find: search === '' ? undefined : find,
    },
    search,
    page,
    teams: teams && new Map(teams.map((team) => [team.person, team])),
    roles: new Map([...added].map(([key, { name }]) => [key, name])),
    now,
    seasons,
    invites: rights.invite ? seasonToInvite(seasons, season) : undefined,
    rights,
    actor: actor.person,
  };
}

/** The rows an address says are ticked, among those that are drawn. */
export function tickedOf(screen: EveryoneScreen, items: Iterable<string>): Entry[] {
  const drawn = new Set(screen.page.rows.map(({ kind, id }) => `${kind} ${id}`));
  const ticked = new Map<string, Entry>();
  for (const item of items) {
    const entry = entryOf(item);
    const key = entry === undefined ? '' : `${entry.kind} ${entry.id}`;
    if (entry !== undefined && drawn.has(key)) ticked.set(key, entry);
  }
  return [...ticked.values()];
}
