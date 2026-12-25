/**
 * Teams and places by their name, for the search of the panel (docs/slices/P1-22.md, 3.2), and the team of a person it
 * found. The teams in a context made for `teams.read`, the places in one made for `teams.manage`, as their own pages
 * read them (teams.ts, locations.ts); row security gives the rows. Raw SQL with bound values only. A reading that
 * names people, the leaders of a team or the team of a person, leaves a record; what was looked for is in none.
 */
import type { Queryable } from '@platform/db/context';
import { recordAccess } from '@platform/db/records';
import { beginsWords, holdsWords } from '@platform/db/search';

import type { TeamFunction } from './input.ts';

/** A team as a line of the search. */
export interface FoundTeam {
  id: string;
  season: string;
  /** The name of the season in each language it has. */
  seasonName: Readonly<Record<string, string>>;
  name: string;
  /** How many people it has. */
  people: number;
  /** The names of its leaders, as the board gives them. */
  leaders: string[];
}

/** A place as a line of the search. */
export interface FoundLocation {
  id: string;
  name: string;
  place: string | null;
  archived: boolean;
}

/** The team a person is in, in a season. */
export interface TeamOfPerson {
  person: string;
  season: string;
  team: string;
  function: TeamFunction;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

const TEAM = `select t.id::text as id, t.season_id::text as season, s.name as season_name, t.name,
       (select count(*)::integer from team_member m where m.team_id = t.id) as people
  from team t join season s on s.id = t.season_id`;

interface TeamRow {
  id: string;
  season: string;
  season_name: Readonly<Record<string, string>>;
  name: string;
  people: number;
}

/** The teams with the names of their leaders, and the record of having read those. */
async function withLeaders(client: Queryable, teams: readonly TeamRow[]): Promise<FoundTeam[]> {
  if (teams.length === 0) return [];
  const seasons = [...new Set(teams.map((team) => team.season))];
  const leaders = rowsOf<{ team: string; name: string }>(
    await client.query(
      `select m.team_id::text as team, concat_ws(' ', c.given_name, c.family_name) as name
         from unnest($1::uuid[]) as asked (season)
         cross join lateral team_candidates(asked.season) c
         join team_member m on m.season_id = asked.season and m.person_id = c.person
        where m.function = 'leader' and m.team_id = any ($2::uuid[])
        order by fold_text(c.family_name), fold_text(c.given_name), c.person`,
      [seasons, teams.map((team) => team.id)],
    ),
  );
  if (leaders.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_member',
      filter: { season_id: seasons, search: true },
      rowCount: leaders.length,
    });
  }
  return teams.map((team) => ({
    id: team.id,
    season: team.season,
    seasonName: team.season_name,
    name: team.name,
    people: team.people,
    leaders: leaders.filter((each) => each.team === team.id).map((each) => each.name),
  }));
}

/** The teams of `seasons` whose name holds `words`, those whose words begin with them first. */
export async function findTeams(
  client: Queryable,
  words: readonly string[],
  within: { seasons: readonly string[]; most: number },
): Promise<FoundTeam[]> {
  if (words.length === 0 || within.seasons.length === 0) return [];
  return withLeaders(
    client,
    rowsOf<TeamRow>(
      await client.query(
        `${TEAM}
          where t.season_id = any ($2::uuid[]) and ${holdsWords('t.name', '$1')}
          order by ${beginsWords('t.name', '$1')} desc, s.starts_on desc nulls last,
                   fold_text(t.name), t.id
          limit $3`,
        [[...words], [...within.seasons], within.most],
      ),
    ),
  );
}

/** The teams of these ids the context reaches; the others are left out. */
export async function teamsById(client: Queryable, ids: readonly string[]): Promise<FoundTeam[]> {
  if (ids.length === 0) return [];
  return withLeaders(
    client,
    rowsOf<TeamRow>(await client.query(`${TEAM} where t.id = any ($1::uuid[])`, [[...ids]])),
  );
}

/**
 * The team of each of these people in each of these seasons, where the context reaches it. The record names nobody: it
 * stands beside the one of the search that found them, and would say what was looked for.
 */
export async function teamsOfPeople(
  client: Queryable,
  people: readonly string[],
  seasons: readonly string[],
): Promise<TeamOfPerson[]> {
  if (people.length === 0 || seasons.length === 0) return [];
  const rows = rowsOf<TeamOfPerson>(
    await client.query(
      `select m.person_id::text as person, m.season_id::text as season, t.name as team, m.function
         from team_member m join team t on t.id = m.team_id
        where m.person_id = any ($1::uuid[]) and m.season_id = any ($2::uuid[])`,
      [[...people], [...seasons]],
    ),
  );
  if (rows.length > 0) {
    await recordAccess(client, {
      kind: 'read',
      subject: 'team_member',
      filter: { season_id: [...seasons], search: true },
      rowCount: rows.length,
    });
  }
  return rows;
}

const LOCATION = `select l.id::text as id, l.name, l.place, l.archived from location l`;

/** The places whose name or address holds `words`, those in use first. */
export async function findLocations(
  client: Queryable,
  words: readonly string[],
  most: number,
): Promise<FoundLocation[]> {
  if (words.length === 0) return [];
  return rowsOf<FoundLocation>(
    await client.query(
      `${LOCATION}
        where ${holdsWords(`concat_ws(' ', l.name, l.place)`, '$1')}
        order by l.archived, ${beginsWords('l.name', '$1')} desc, fold_text(l.name), l.id
        limit $2`,
      [[...words], most],
    ),
  );
}
