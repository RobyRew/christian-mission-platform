/**
 * Who is in which team of a season, for a list of its people (docs/slices/P1-23.md, "People"): the team with its place
 * among the teams, which gives it its colour (order.ts), and what the person is in it. In its caller's transaction, in
 * a context made for `teams.read`; row security gives the teams and their members, and none of a season out of reach.
 * The reading is recorded with its season and the number of people, as the board's is.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import type { TeamFunction } from './input.ts';
import { teamsInOrder } from './order.ts';

export interface Placed {
  person: string;
  team: string;
  name: string;
  /** The team's place among the teams of the season, from nought. */
  order: number;
  function: TeamFunction;
}

export async function placedIn(client: Queryable, season: string): Promise<Placed[]> {
  const teams = new Map((await teamsInOrder(client, [season])).map((team) => [team.id, team]));
  if (teams.size === 0) return [];
  const { rows } = (await client.query(
    `select m.person_id::text as person, m.team_id::text as team, m.function
       from team_member m where m.season_id = $1::uuid`,
    [season],
  )) as { rows: Pick<Placed, 'person' | 'team' | 'function'>[] };
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_member',
    filter: { season_id: season },
    rowCount: rows.length,
  });
  return rows.flatMap((row) => {
    const team = teams.get(row.team);
    return team === undefined ? [] : [{ ...row, name: team.name, order: team.order }];
  });
}
