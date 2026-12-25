/**
 * The teams of some seasons in the order they were made, which gives each its colour (docs/slices/P1-23.md, section 3).
 * It runs in its caller's transaction, in a context made for `teams.read`; row security gives the teams, and none of a
 * season out of reach. It reads no name of a person, so nothing is recorded.
 */
import type { Queryable } from '@platform/db/context';

export interface TeamInOrder {
  id: string;
  season: string;
  name: string;
  /** Its place among the teams of its season that are within reach, from nought. */
  order: number;
}

export async function teamsInOrder(
  client: Queryable,
  seasons: readonly string[],
): Promise<TeamInOrder[]> {
  if (seasons.length === 0) return [];
  const { rows } = (await client.query(
    `select t.id::text as id, t.season_id::text as season, t.name,
            (row_number() over (partition by t.season_id order by t.created_at, t.id) - 1)::integer as "order"
       from team t
      where t.season_id = any ($1::uuid[])
      order by t.season_id, "order"`,
    [[...seasons]],
  )) as { rows: TeamInOrder[] };
  return rows;
}
