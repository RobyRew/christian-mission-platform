/**
 * Who leads which team of a season, for the list of whoever runs it (docs/slices/P1-23.md, section 5: "the season's own
 * people under the general ones"). In a context made for `teams.read`; row security gives the teams. A leader is made in
 * Teams and nowhere else, so this only reads.
 *
 * That somebody leads a team is as secret as the team (docs/slices/P1-24.md, 2.3): until a team is out it stands on the
 * pages of the teams alone, and here it is as if nobody led it. The reading names people, so it leaves a record.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import { teamsInOrder } from './order.ts';

/** Somebody who leads a team that is out for everybody. */
export interface Leads {
  person: string;
  givenName: string;
  familyName: string;
  team: string;
  /** The place of the team among those of its season, which gives it its colour. */
  order: number;
}

export async function leadersOf(client: Queryable, season: string): Promise<Leads[]> {
  const out = (await teamsInOrder(client, [season])).filter((team) => team.out);
  if (out.length === 0) return [];
  const { rows } = (await client.query(
    `select m.team_id::text as team, c.person::text as person, c.given_name as "givenName",
            c.family_name as "familyName"
       from team_candidates($1::uuid) c
       join team_member m on m.season_id = $1::uuid and m.person_id = c.person
      where m.function = 'leader' and m.team_id = any ($2::uuid[])
      order by fold_text(c.family_name), fold_text(c.given_name), c.person`,
    [season, out.map((team) => team.id)],
  )) as { rows: { team: string; person: string; givenName: string; familyName: string }[] };
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_member',
      filter: { season_id: [season] },
      rowCount: rows.length,
    });
  }
  // In the order of the teams, as the board has them.
  return out.flatMap((team) =>
    rows
      .filter((row) => row.team === team.id)
      .map(({ person, givenName, familyName }) => ({
        person,
        givenName,
        familyName,
        team: team.name,
        order: team.order,
      })),
  );
}
