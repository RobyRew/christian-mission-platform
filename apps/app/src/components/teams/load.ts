/**
 * What the teams' pages read (docs/slices/P2-03.md), each in one transaction under the context of the
 * permission its route was guarded by: `teams.read` for the views of a season and a team, `teams.manage`
 * for the board and the locations, the person's own context for their team page. The rules are
 * `@platform/season/teams/*`; nothing here decides access beyond saying whether the reader may also change
 * what they read, which only decides whether a form is drawn: the post is guarded on its own.
 */
import { type Actor, authorize, contextsFor, isPlain } from '@platform/core/access/authorize';
import { type Board, type BoardTeam, readBoard } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import { listLocations, type Location } from '@platform/season/teams/locations';
import { readOpening, type TeamOpening } from '@platform/season/teams/opening';
import { type OwnTeam, readOwnTeams } from '@platform/season/teams/portal';
import { readTeamTravel, type TravelDetails } from '@platform/apply/trip/travel';
import { withContext } from '@platform/db/context';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

/** Whether the actor holds `teams.manage` plainly for the season. */
export function managesSeason(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'teams.manage', { season }));
}

export interface TeamsPage {
  board: Board;
  /** Whether the teams are a secret still, and how many have opened theirs. */
  opening: TeamOpening;
  locations: Location[];
  manage: boolean;
}

/** The teams of a season, its people and its opening, under `teams.read`. */
export async function loadTeamsPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<TeamsPage> {
  return asStaff(pool, actor, 'teams.read', async (client) => ({
    board: await readBoard(client, season),
    opening: await readOpening(client, season),
    locations: await listLocations(client),
    manage: managesSeason(actor, season),
  }));
}

/** The assignment board of a season, under `teams.manage`. */
export async function loadBoard(pool: pg.Pool, actor: Actor, season: string): Promise<Board> {
  return asStaff(pool, actor, 'teams.manage', (client) => readBoard(client, season));
}

export interface TeamPage {
  board: Board;
  team: BoardTeam;
  locations: Location[];
  manage: boolean;
}

/** One team of a season with its people, under `teams.read`; `not_found` for a team of no such season. */
export async function loadTeamPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
  team: string,
): Promise<TeamPage> {
  return asStaff(pool, actor, 'teams.read', async (client) => {
    const board = await readBoard(client, season);
    const found = board.teams.find((each) => each.id === team);
    if (found === undefined) throw new TeamError('not_found');
    return {
      board,
      team: found,
      locations: await listLocations(client),
      manage: managesSeason(actor, season),
    };
  });
}

/** The catalogue of locations, under `teams.manage` where the actor holds it. */
export async function loadLocations(pool: pg.Pool, actor: Actor): Promise<Location[]> {
  return asStaff(pool, actor, 'teams.manage', (client) => listLocations(client));
}

/** The person's own teams that are open to them, in their own context. */
export async function loadOwnTeams(pool: pg.Pool, person: string): Promise<OwnTeam[]> {
  return asOwn(pool, person, (client) => readOwnTeams(client, person));
}

/**
 * Whether the actor reads the travel of a team's members (docs/slices/P2-15.md, choices 3 and 4): they hold
 * `applications.read` for the team plainly or under `assignments_published` alone, which the database finds
 * true itself (policy `travel_details_team`).
 */
export function readsTeamTravel(
  actor: Actor | undefined,
  team: { season: string; team: string },
): boolean {
  if (actor === undefined) return false;
  const decision = authorize(actor, 'applications.read', { season: team.season, team: team.team });
  return (
    decision.allowed &&
    decision.alternatives.some((way) =>
      way.conditions.every((condition) => condition === 'assignments_published'),
    )
  );
}

/**
 * The travel of the members of each team the actor reads it for, by team and then by person. A team is read
 * under the context of the way the actor holds `applications.read` for it (docs/slices/P2-15.md, choice 4):
 * the plain context where they hold it plainly for the team, else the context held under
 * `assignments_published`, which carries the teams their Team Leader role names. One transaction for each
 * of the two that is needed. A team the actor does not read it for is not in the map; a member without
 * travel details is not in their team's.
 *
 * The read used to run under the first context of `contextsFor` that fitted `assignments_published`, which
 * is the plain one whenever the actor holds the permission plainly anywhere: a Regional Coordinator leading a
 * team then read the team's travel under their region alone, and members of other regions were drawn as
 * having given none (hardening review H2, P2-04.3).
 */
export async function loadTeamTravel(
  pool: pg.Pool,
  actor: Actor | undefined,
  teams: readonly OwnTeam[],
): Promise<Map<string, Map<string, TravelDetails>>> {
  const found = new Map<string, Map<string, TravelDetails>>();
  if (actor === undefined) return found;
  const byConditions = new Map<string, OwnTeam[]>();
  for (const team of teams) {
    const key = travelWayOf(actor, { season: team.season.id, team: team.team });
    if (key === undefined) continue;
    byConditions.set(key, [...(byConditions.get(key) ?? []), team]);
  }
  const contexts = contextsFor(actor, 'applications.read');
  for (const [key, led] of byConditions) {
    const context = contexts.find((candidate) => candidate.conditions.join(',') === key);
    if (context === undefined) continue;
    const read = await withContext<[string, Map<string, TravelDetails>][], pg.PoolClient>(
      pool,
      { actor: context },
      async (client) => {
        const travels: [string, Map<string, TravelDetails>][] = [];
        for (const team of led) {
          const members = team.roster.map((entry) => entry.person);
          travels.push([team.team, await readTeamTravel(client, team.season.id, members)]);
        }
        return travels;
      },
    );
    for (const [team, travel] of read) found.set(team, travel);
  }
  return found;
}

/**
 * The conditions, joined as `contextsFor` keys its contexts, of the way the actor reads a team's travel:
 * '' for a plain way, 'assignments_published' for the Team Leader's; nothing when they read it by neither.
 */
function travelWayOf(actor: Actor, team: { season: string; team: string }): string | undefined {
  const decision = authorize(actor, 'applications.read', { season: team.season, team: team.team });
  if (!decision.allowed) return undefined;
  const keys = decision.alternatives
    .filter((way) => way.conditions.every((condition) => condition === 'assignments_published'))
    .map((way) => [...new Set(way.conditions)].sort().join(','));
  return keys.includes('') ? '' : keys[0];
}
