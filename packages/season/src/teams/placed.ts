/**
 * Who is in which team of a season, for a list of its people (docs/slices/P1-23.md, "People"): the team with its place
 * among the teams, which gives it its colour (order.ts), and what the person is in it. In its caller's transaction, in
 * a context made for `teams.read`; row security gives the teams and their members, and none of a season out of reach.
 * The reading is recorded with its season and the number of people, as the board's is.
 *
 * While a team is a secret its people are placed and nothing more is given (docs/slices/P1-24.md, 2.3, rule 5): neither
 * which team, nor what they are in it, also to whoever may read the teams.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import type { TeamFunction } from './input.ts';
import { teamsInOrder } from './order.ts';

/** The team of somebody, once it is out. */
export interface PlacedTeam {
  team: string;
  name: string;
  /** The team's place among the teams of the season, from nought. */
  order: number;
  function: TeamFunction;
}

export interface Placed {
  person: string;
  /** Nothing while the team is a secret: the person is placed. */
  in: PlacedTeam | undefined;
}

export async function placedIn(client: Queryable, season: string): Promise<Placed[]> {
  const teams = new Map((await teamsInOrder(client, [season])).map((team) => [team.id, team]));
  if (teams.size === 0) return [];
  const { rows } = (await client.query(
    `select m.person_id::text as person, m.team_id::text as team, m.function
       from team_member m where m.season_id = $1::uuid`,
    [season],
  )) as { rows: { person: string; team: string; function: TeamFunction }[] };
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_member',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return rows.flatMap(({ person, team: id, function: what }): Placed[] => {
    const team = teams.get(id);
    if (team === undefined) return [];
    const { name, order, out } = team;
    return [{ person, in: out ? { team: id, name, order, function: what } : undefined }];
  });
}
