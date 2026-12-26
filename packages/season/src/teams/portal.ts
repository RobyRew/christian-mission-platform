/**
 * A member's own teams (docs/slices/P2-03.md, TEA-05): each team that is open to them (docs/slices/P1-24.md), with
 * its place among the teams of its season (0095_team_reveal.sql), its roster, the leaders' contact and the album's
 * address. Read in the person's own context through `own_teams` and `team_roster` (0089_team_opening.sql), which give
 * nothing in any other and nothing of a team that is still a secret for them. A roster leaves out whom `task_people`
 * (0090) leaves out, which the tasks and the chat of a team ask too: a member who is on this page and in neither of
 * those would be read as suspended (docs/slices/P1-24.md, 2.3, rule 10). Records one read of `team_roster` with
 * the number of people listed.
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

/** How many go with a team, and how many of them have each age, language and T-shirt size. It names nobody. */
export interface TeamNumbers {
  people: number;
  ages: Record<string, number>;
  languages: Record<string, number>;
  shirts: Record<string, number>;
}

export interface OwnTeam {
  team: string;
  season: { id: string; slug: string; name: Record<string, string>; state: SeasonState };
  name: string;
  /** Its place among the teams of its season in the order they were made, from nought, which gives it its colour. */
  order?: number;
  location: { name: string; place: string | null };
  albumUrl: string | null;
  expectedChildren: number | null;
  ageGroups: AgeGroup[];
  /** The reader's own function in it. */
  function: TeamFunction;
  /** The reader's Team Leader role there waits for a second sign-in step. */
  leaderWaits: boolean;
  /** The reader knows it before the others: the team is still a secret for them. */
  secret: boolean;
  /** What a leader prepares with while it is a secret for the others, whose names the roster leaves out. */
  numbers: TeamNumbers | null;
  roster: RosterEntry[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The teams that are open to the person, the newest season first, each with its roster. */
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
    is_out: boolean;
    place: number;
    leader_waits: boolean;
  }>(
    await client.query(
      `select o.team::text as team, o.season::text as season, o.season_slug, o.season_name,
              o.season_state, o.team_name, o.location_name, o.location_place, o.album_url,
              o.expected_children, o.age_groups, o.function, o.is_out, p.place,
              exists (
                select from role_assignment a
                 where a.person_id = $1 and a.team_id = o.team and a.role = 'team_leader'
                   and not a.active and a.revoked_at is null
                   and (a.ends_at is null or a.ends_at > now())
              ) as leader_waits
         from own_teams() o
         join own_team_places() p on p.team = o.team
        order by o.starts_on desc nulls last, o.season, o.team_name`,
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
           from team_roster($1) r
          where not $2
             or r.person = $3
             or exists (select from task_people($1) p where p.person = r.person)`,
        [team.team, team.is_out, person],
      ),
    );
    listed += roster.length;
    const [numbers] = team.is_out
      ? []
      : rowsOf<TeamNumbers>(
          await client.query(`select people, ages, languages, shirts from own_team_numbers($1)`, [
            team.team,
          ]),
        );
    result.push({
      team: team.team,
      season: {
        id: team.season,
        slug: team.season_slug,
        name: team.season_name,
        state: team.season_state,
      },
      name: team.team_name,
      order: team.place,
      location: { name: team.location_name, place: team.location_place },
      albumUrl: team.album_url,
      expectedChildren: team.expected_children,
      ageGroups: team.age_groups,
      function: team.function,
      leaderWaits: team.leader_waits,
      secret: !team.is_out,
      numbers: numbers ?? null,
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
