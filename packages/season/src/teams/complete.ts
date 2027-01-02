/**
 * Places a team can be made for, for a field that completes (docs/slices/P1-23.md, sections 8 and 9): the ones in use
 * whose name or address holds what was typed, with the last year a team was there and the team that is there in the
 * season asked for. It runs in its caller's transaction, in a context made for `teams.manage`, as the catalogue of
 * places does (locations.ts); the teams beside a place are the ones row security gives, so a place says nothing of a
 * season out of reach. A place is no person: nothing is recorded, as for the catalogue.
 */
import type { Queryable } from '@platform/db/context';
import { beginsWords, holdsWords } from '@platform/db/search';

/** A place as an answer of the field. */
export interface PlaceForTeam {
  id: string;
  name: string;
  place: string | null;
  /**
   * The year of the last season that has begun and had a team there, among those within reach and besides the one asked
   * for: nobody was yet where a season to come has a team.
   */
  lastYear: number | null;
  /** The team that is there in the season asked for. */
  team: string | null;
}

interface PlaceRow {
  id: string;
  name: string;
  place: string | null;
  last_year: number | null;
  team: string | null;
}

/**
 * The places in use that hold `words` (`searchWords`): the one called what was typed before all others, so that a name
 * that is there is never cut off and offered as new; then those without a team this season, since a season has one team
 * in a place, then those whose words begin with what was typed, then by name. Nothing without a word.
 */
export async function placesForTeam(
  client: Queryable,
  words: readonly string[],
  within: { season: string | undefined; most: number },
): Promise<PlaceForTeam[]> {
  if (words.length === 0) return [];
  const { rows } = (await client.query(
    `select found.* from (
       select l.id::text as id, l.name, l.place,
              (select max(extract(year from s.starts_on))::integer
                 from team t join season s on s.id = t.season_id
                where t.location_id = l.id and s.id is distinct from $2::uuid
                  and s.starts_on <= (now() at time zone s.time_zone)::date) as last_year,
              (select t.id::text from team t
                where t.location_id = l.id and t.season_id = $2::uuid limit 1) as team,
              fold_text(l.name) = array_to_string($1::text[], ' ') as named,
              ${beginsWords('l.name', '$1')} as begins
         from location l
        where not l.archived and ${holdsWords(`concat_ws(' ', l.name, l.place)`, '$1')}
     ) found
     order by found.named desc, found.team is not null, found.begins desc, fold_text(found.name), found.id
     limit $3`,
    [[...words], within.season ?? null, within.most],
  )) as { rows: PlaceRow[] };
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    place: row.place,
    lastYear: row.last_year,
    team: row.team,
  }));
}
