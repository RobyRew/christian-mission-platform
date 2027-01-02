/**
 * The numbers of a team for its own leader (docs/slices/P1-22.md, 3.13 and question 7; 0100_leader_day.sql), from the
 * opening of the team to the last day of the mission. Read in the context a Team Leader reads the applications of the
 * team in (`applications.read`, held under `assignments_published`); the database gives none in any other, none to an
 * assistant leader and none of another team. Each reading is recorded with the number of people.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

/** The number of each person of the team who gave one, by the person. */
export async function readTeamPhones(
  client: Queryable,
  team: string,
): Promise<Map<string, string>> {
  const { rows } = (await client.query(
    'select person::text as person, phone from team_phones($1)',
    [team],
  )) as { rows: { person: string; phone: string }[] };
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_phones',
      filter: { team_id: team },
      rowCount: rows.length,
    });
  }
  return new Map(rows.map((row) => [row.person, row.phone]));
}
