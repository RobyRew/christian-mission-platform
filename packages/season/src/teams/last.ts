/**
 * The last team of people over all the years, for the list of everybody (docs/slices/P1-23.md, section 7), in its
 * caller's transaction and in a context made for `teams.read`. Row security gives the teams and their members, and
 * none of a season out of reach. The reading is recorded with the number of people.
 *
 * The team of a season that is over is named. That of one which is not is named once it is out for everybody; until
 * then the person is placed, and nothing more is given (docs/slices/P1-24.md, 2.3, rule 5).
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { teamsInOrder } from './order.ts';

export interface LastTeam {
  person: string;
  /** Nothing for somebody whose only team is still a secret: they are placed. */
  in: { season: string; name: string; order: number } | undefined;
}

export async function lastTeams(client: Queryable, people: readonly string[]): Promise<LastTeam[]> {
  if (people.length === 0) return [];
  const { rows } = (await client.query(
    `select m.person_id::text as person, m.team_id::text as team, m.season_id::text as season,
            coalesce(s.ends_on < (now() at time zone s.time_zone)::date, false) as over
       from team_member m
       join season s on s.id = m.season_id
      where m.person_id = any ($1::uuid[])
      order by s.starts_on desc nulls last, m.season_id, m.team_id`,
    [[...people]],
  )) as { rows: { person: string; team: string; season: string; over: boolean }[] };
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_member',
    filter: { last: true },
    rowCount: rows.length,
  });
  const teams = new Map(
    (await teamsInOrder(client, [...new Set(rows.map(({ season }) => season))])).map((team) => [
      team.id,
      team,
    ]),
  );
  const last = new Map<string, LastTeam>();
  for (const { person, team: id, season, over } of rows) {
    if (last.get(person)?.in !== undefined) continue;
    const team = teams.get(id);
    if (team === undefined) continue;
    const { name, order } = team;
    last.set(person, { person, in: over || team.out ? { season, name, order } : undefined });
  }
  return [...last.values()];
}
