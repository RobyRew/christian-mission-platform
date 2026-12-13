/**
 * What the teams' pages read (docs/slices/P2-03.md), each in one transaction under the context of the
 * permission its route was guarded by: `teams.read` for the views of a season and a team, `teams.manage`
 * for the board and the locations, the person's own context for their team page. The rules are
 * `@platform/season/teams/*`; nothing here decides access beyond saying whether the reader may also change
 * what they read, which only decides whether a form is drawn: the post is guarded on its own.
 */
import { type Actor, authorize, isPlain } from '@platform/core/access/authorize';
import { type Board, type BoardTeam, readBoard } from '@platform/season/teams/board';
import { TeamError } from '@platform/season/teams/errors';
import { listLocations, type Location } from '@platform/season/teams/locations';
import { type OwnTeam, readOwnTeams } from '@platform/season/teams/portal';
import { readTeamTravel, type TravelDetails } from '@platform/apply/trip/travel';
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff, asStaffSensitive } from '../../staff.ts';

/** Whether the actor holds `teams.manage` plainly for the season. */
export function managesSeason(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'teams.manage', { season }));
}

export interface TeamsPage {
  board: Board;
  locations: Location[];
  manage: boolean;
}

/** The teams of a season, its people and its publication, under `teams.read`. */
export async function loadTeamsPage(
  pool: pg.Pool,
  actor: Actor,
  season: string,
): Promise<TeamsPage> {
  return asStaff(pool, actor, 'teams.read', async (client) => ({
    board: await readBoard(client, season),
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

/** The person's own published teams, in their own context. */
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
 * The travel of the members of each team the actor reads it for, by team and then by person, in one
 * transaction made for `applications.read` under `assignments_published`. A team the actor does not read it
 * for is not in the map; a member without travel details is not in their team's.
 */
export async function loadTeamTravel(
  pool: pg.Pool,
  actor: Actor | undefined,
  teams: readonly OwnTeam[],
): Promise<Map<string, Map<string, TravelDetails>>> {
  const led = teams.filter((team) =>
    readsTeamTravel(actor, { season: team.season.id, team: team.team }),
  );
  if (actor === undefined || led.length === 0) return new Map();
  return asStaffSensitive(
    pool,
    actor,
    'applications.read',
    { holds: ['assignments_published'] },
    async (client) => {
      const found = new Map<string, Map<string, TravelDetails>>();
      for (const team of led) {
        const members = team.roster.map((entry) => entry.person);
        found.set(team.team, await readTeamTravel(client, team.season.id, members));
      }
      return found;
    },
  );
}
