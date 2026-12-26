/**
 * The teams of a season (docs/slices/P2-03.md, TEA-01): a location in the season with a name, the children
 * expected, their age groups, the album's address and the number of places. Every function runs in its caller's
 * transaction, in a context made for `teams.read` (the readers) or `teams.manage` (the writers), and sends raw SQL
 * with bound values only. A season the context does not reach shows no team, and a write to one is `not_found`.
 */
import { isId } from '@platform/core/access/scopes';
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';

import { refusing, TeamError } from './errors.ts';
import type { AgeGroup, TeamFunction, TeamValues } from './input.ts';

/** The season of a teams page. Whether its teams are open is `readOpening` of opening.ts. */
export interface SeasonFacts {
  id: string;
  slug: string;
  /** The name in each language it has. */
  name: Record<string, string>;
  state: SeasonState;
  /** `YYYY-MM-DD`, the first day, against which ages are counted. */
  startsOn: string | null;
}

export interface Team {
  id: string;
  name: string;
  location: string;
  locationName: string;
  locationPlace: string | null;
  expectedChildren: number | null;
  ageGroups: AgeGroup[];
  albumUrl: string | null;
  /** How many places it has; null when nobody said so. A full team takes one more: the number is a word. */
  places: number | null;
  /** Its place among the teams of the season in the order they were made, from nought, which gives it its colour. */
  order: number;
  version: number;
  /** The members by function. */
  counts: Record<TeamFunction, number>;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The season by id with what a teams page says of it. `not_found` for none. */
export async function seasonFacts(client: Queryable, season: string): Promise<SeasonFacts> {
  const [row] = rowsOf<{
    id: string;
    slug: string;
    name: Record<string, string>;
    state: SeasonState;
    starts_on: string | null;
  }>(
    await client.query(
      `select s.id::text as id, s.slug, s.name, s.state, s.starts_on::text as starts_on
         from season s where s.id = $1`,
      [season],
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    startsOn: row.starts_on,
  };
}

interface TeamRow {
  id: string;
  name: string;
  location: string;
  location_name: string;
  location_place: string | null;
  expected_children: number | null;
  age_groups: AgeGroup[];
  album_url: string | null;
  places: number | null;
  order: number;
  version: number;
  counts: Partial<Record<TeamFunction, number>> | null;
}

const TEAM_COLUMNS = `t.id::text as id, t.name, t.location_id::text as location, l.name as location_name,
  l.place as location_place, t.expected_children, t.age_groups, t.album_url, t.places, t.version,
  (select count(*)::integer from team b
    where b.season_id = t.season_id and (b.created_at, b.id) < (t.created_at, t.id)) as "order",
  (select jsonb_object_agg(f.function, f.n)
     from (select m.function, count(*)::integer as n from team_member m where m.team_id = t.id
           group by m.function) f) as counts`;

function teamOf(row: TeamRow): Team {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    locationName: row.location_name,
    locationPlace: row.location_place,
    expectedChildren: row.expected_children,
    ageGroups: row.age_groups,
    albumUrl: row.album_url,
    places: row.places,
    order: row.order,
    version: row.version,
    counts: {
      leader: row.counts?.leader ?? 0,
      assistant_leader: row.counts?.assistant_leader ?? 0,
      teacher: row.counts?.teacher ?? 0,
      helper: row.counts?.helper ?? 0,
      other: row.counts?.other ?? 0,
    },
  };
}

/** The teams of the season the context reaches, by name. */
export async function listTeams(client: Queryable, season: string): Promise<Team[]> {
  return rowsOf<TeamRow>(
    await client.query(
      `select ${TEAM_COLUMNS}
         from team t join location l on l.id = t.location_id
        where t.season_id = $1
        order by fold_text(t.name), t.id`,
      [season],
    ),
  ).map(teamOf);
}

/** One team of the season, or `not_found`. */
export async function readTeam(client: Queryable, season: string, team: string): Promise<Team> {
  const [row] = rowsOf<TeamRow>(
    await client.query(
      `select ${TEAM_COLUMNS}
         from team t join location l on l.id = t.location_id
        where t.season_id = $1 and t.id = $2`,
      [season, team],
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  return teamOf(row);
}

/** Refuses a change to the teams of an archived season. */
function refuseArchived(facts: SeasonFacts): void {
  if (facts.state === 'archived') throw new TeamError('archived');
}

/** Refuses a location that is not there or is archived, on the field `location`. */
async function refuseLocation(client: Queryable, location: string): Promise<void> {
  const [row] = rowsOf<{ archived: boolean }>(
    await client.query(`select archived from location where id = $1`, [location]),
  );
  if (row === undefined || row.archived) throw new TeamError('invalid', ['location']);
}

/**
 * Adds a team to the season and gives its id. A location that already has a team in the season is `taken`
 * on `location`, a name another team of the season has `taken` on `name`.
 */
export async function addTeam(
  client: Queryable,
  season: string,
  values: TeamValues,
): Promise<string> {
  refuseArchived(await seasonFacts(client, season));
  await refuseLocation(client, values.location);
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into team (season_id, location_id, name, expected_children, age_groups, album_url, places)
         values ($1, $2, $3, $4, $5::jsonb, $6, $7)
         returning id::text as id`,
        [
          season,
          values.location,
          values.name,
          values.expectedChildren,
          JSON.stringify(values.ageGroups),
          values.albumUrl,
          values.places,
        ],
      ),
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  await recordChange(client, {
    action: 'team.add',
    entity: 'team',
    entityId: row.id,
    fields: ['location_id', 'name', 'expected_children', 'age_groups', 'album_url', 'places'],
  });
  return row.id;
}

/** Changes a team of the season the caller read at version `expected`. */
export async function saveTeam(
  client: Queryable,
  change: { season: string; team: string; expected: number; values: TeamValues },
): Promise<void> {
  const { season, team, expected, values } = change;
  refuseArchived(await seasonFacts(client, season));
  const [found] = rowsOf<{ version: number; location: string }>(
    await client.query(
      `select version, location_id::text as location from team
        where id = $1 and season_id = $2 for update`,
      [team, season],
    ),
  );
  if (found === undefined) throw new TeamError('not_found');
  if (found.version !== expected) throw new TeamError('stale');
  if (found.location !== values.location) await refuseLocation(client, values.location);
  await refusing(() =>
    client.query(
      `update team
          set location_id = $3, name = $4, expected_children = $5, age_groups = $6::jsonb,
              album_url = $7, places = $8, version = version + 1, updated_at = now()
        where id = $1 and season_id = $2`,
      [
        team,
        season,
        values.location,
        values.name,
        values.expectedChildren,
        JSON.stringify(values.ageGroups),
        values.albumUrl,
        values.places,
      ],
    ),
  );
  await recordChange(client, {
    action: 'team.change',
    entity: 'team',
    entityId: team,
    fields: ['location_id', 'name', 'expected_children', 'age_groups', 'album_url', 'places'],
  });
}

/** Removes a team of the season that has nobody in it and never gave a role; otherwise `in_use`. */
export async function removeTeam(client: Queryable, season: string, team: string): Promise<void> {
  refuseArchived(await seasonFacts(client, season));
  const [found] = rowsOf<{ members: number }>(
    await client.query(
      `select (select count(*)::integer from team_member m where m.team_id = t.id) as members
         from team t where t.id = $1 and t.season_id = $2 for update`,
      [team, season],
    ),
  );
  if (found === undefined) throw new TeamError('not_found');
  if (found.members > 0) throw new TeamError('in_use');
  await refusing(() =>
    client.query(`delete from team where id = $1 and season_id = $2`, [team, season]),
  );
  await recordChange(client, { action: 'team.remove', entity: 'team', entityId: team });
}

/** The team a person is in for a season, as the staff page of their application draws it (P2-15). */
export interface PersonTeam {
  id: string;
  name: string;
  location: { name: string; place: string | null };
  function: TeamFunction;
}

/**
 * The team `person` is in for `season`, in a context made for `teams.read` that reaches the season; null for
 * a person in no team, or a season the context does not reach. The reading is recorded with the person.
 */
export async function teamOfPerson(
  client: Queryable,
  season: string,
  person: string,
): Promise<PersonTeam | null> {
  if (!isId(season) || !isId(person)) return null;
  const [row] = rowsOf<{
    id: string;
    name: string;
    location_name: string;
    location_place: string | null;
    function: TeamFunction;
  }>(
    await client.query(
      `select t.id::text as id, t.name, l.name as location_name, l.place as location_place, m.function
         from team_member m
         join team t on t.id = m.team_id
         join location l on l.id = t.location_id
        where m.season_id = $1 and m.person_id = $2`,
      [season, person],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'team_member',
    filter: { season_id: season, person_id: person },
    rowCount: row === undefined ? 0 : 1,
  });
  if (row === undefined) return null;
  return {
    id: row.id,
    name: row.name,
    location: { name: row.location_name, place: row.location_place },
    function: row.function,
  };
}
