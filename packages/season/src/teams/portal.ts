/**
 * A member's own teams (docs/slices/P2-03.md, TEA-05): each team they are in of a season whose assignments
 * are published, with its roster, the leaders' contact and the album's address. Read in the person's own
 * context through `own_teams` and `team_roster` (0033_teams.sql), which give nothing in any other. Records one
 * read of `team_roster` with the number of people listed.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';

import type { AgeGroup, TeamFunction } from './input.ts';

export interface RosterEntry {
  person: string;
  givenName: string;
  familyName: string;
  function: TeamFunction;
  /** A leader's or an assistant leader's verified address and phone; null for the others. */
  email: string | null;
  phone: string | null;
  /** Whether this line is the reader's own. */
  own: boolean;
}

export interface OwnTeam {
  team: string;
  season: { id: string; slug: string; name: Record<string, string>; state: SeasonState };
  name: string;
  location: { name: string; place: string | null };
  albumUrl: string | null;
  expectedChildren: number | null;
  ageGroups: AgeGroup[];
  /** The reader's own function in it. */
  function: TeamFunction;
  /** The reader's Team Leader role there waits for a second sign-in step. */
  leaderWaits: boolean;
  roster: RosterEntry[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The person's published teams, the newest season first, each with its roster. */
export async function readOwnTeams(client: Queryable, person: string): Promise<OwnTeam[]> {
  const teams = rowsOf<{
    team: string;
    season: string;
    season_slug: string;
    season_name: Record<string, string>;
    season_state: SeasonState;
    team_name: string;
    location_name: string;
    location_place: string | null;
    album_url: string | null;
    expected_children: number | null;
    age_groups: AgeGroup[];
    function: TeamFunction;
    leader_waits: boolean;
  }>(
    await client.query(
      `select o.team::text as team, o.season::text as season, o.season_slug, o.season_name,
              o.season_state, o.team_name, o.location_name, o.location_place, o.album_url,
              o.expected_children, o.age_groups, o.function,
              exists (
                select from role_assignment a
                 where a.person_id = $1 and a.team_id = o.team and a.role = 'team_leader'
                   and not a.active and a.revoked_at is null
                   and (a.ends_at is null or a.ends_at > now())
              ) as leader_waits
         from own_teams() o`,
      [person],
    ),
  );
  const result: OwnTeam[] = [];
  let listed = 0;
  for (const team of teams) {
    const roster = rowsOf<{
      person: string;
      given_name: string;
      family_name: string;
      function: TeamFunction;
      email: string | null;
      phone: string | null;
    }>(
      await client.query(
        `select person::text as person, given_name, family_name, function, email, phone
           from team_roster($1)`,
        [team.team],
      ),
    );
    listed += roster.length;
    result.push({
      team: team.team,
      season: {
        id: team.season,
        slug: team.season_slug,
        name: team.season_name,
        state: team.season_state,
      },
      name: team.team_name,
      location: { name: team.location_name, place: team.location_place },
      albumUrl: team.album_url,
      expectedChildren: team.expected_children,
      ageGroups: team.age_groups,
      function: team.function,
      leaderWaits: team.leader_waits,
      roster: roster.map((row) => ({
        person: row.person,
        givenName: row.given_name,
        familyName: row.family_name,
        function: row.function,
        email: row.email,
        phone: row.phone,
        own: row.person === person,
      })),
    });
  }
  if (teams.length > 0) {
    await recordAccess(client, { kind: 'read', subject: 'team_roster', rowCount: listed });
  }
  return result;
}
