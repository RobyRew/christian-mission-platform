/**
 * The teams of some seasons in the order they were made, which gives each its colour (docs/slices/P1-23.md, section 3).
 * It runs in its caller's transaction, in a context made for `teams.read`; row security gives the teams, and none of a
 * season out of reach. It reads no name of a person, so nothing is recorded.
 *
 * Each says whether it is out for everybody (docs/slices/P1-24.md, 2.3, rule 5): while it is a secret, a page that is not
 * of the teams pairs nobody with it. The words are those of `team_is_out` (0089_team_opening.sql), which no service may
 * ask, read from the opening itself; where the context does not reach the opening the team counts as a secret. A season
 * that is archived has none.
 */
import type { Queryable } from '@platform/db/context';

export interface TeamInOrder {
  id: string;
  season: string;
  name: string;
  /** Its place among the teams of its season that are within reach, from nought. */
  order: number;
  /** Whether everybody may know who is in it. */
  out: boolean;
}

/** Whether the team `t` of the season `s`, whose opening is `o`, is out for everybody. */
const TEAM_OUT = `(coalesce(s.state = 'archived', false)
  or coalesce(t.opened_at <= now(), false)
  or coalesce(o.participants = 'placed', false)
  or coalesce(o.way in ('hour', 'now') and o.opens_at <= now(), false))`;

export async function teamsInOrder(
  client: Queryable,
  seasons: readonly string[],
): Promise<TeamInOrder[]> {
  if (seasons.length === 0) return [];
  const { rows } = (await client.query(
    `select t.id::text as id, t.season_id::text as season, t.name,
            (row_number() over (partition by t.season_id order by t.created_at, t.id) - 1)::integer as "order",
            ${TEAM_OUT} as out
       from team t
       left join season s on s.id = t.season_id
       left join team_opening o on o.season_id = t.season_id
      where t.season_id = any ($1::uuid[])
      order by t.season_id, "order"`,
    [[...seasons]],
  )) as { rows: TeamInOrder[] };
  return rows;
}

/** What the office may say to somebody who asks for their team while it is a secret. */
export interface ToldWhen {
  /** The hour everybody finds out, where the season shows it to its people and it is still ahead. */
  at: Date | null;
  now: Date;
  timeZone: string;
}

/** The same hour `own_team_doors` gives the person, in a context made for `teams.read`; no season within reach has none. */
export async function toldWhen(client: Queryable, season: string): Promise<ToldWhen> {
  const { rows } = (await client.query(
    `select case when o.countdown and o.opens_at > now() then o.opens_at end as at, now() as now,
            s.time_zone as "timeZone"
       from season s left join team_opening o on o.season_id = s.id
      where s.id = $1::uuid`,
    [season],
  )) as { rows: ToldWhen[] };
  return rows[0] ?? { at: null, now: new Date(), timeZone: 'UTC' };
}
