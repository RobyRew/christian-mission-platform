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
import type pg from 'pg';

import { asOwn } from '../../applicant.ts';
import { asStaff } from '../../staff.ts';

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
