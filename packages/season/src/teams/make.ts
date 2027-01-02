/**
 * A team for a place (docs/slices/P1-23.md, section 8): the place is one of the catalogue, or a name that is typed and
 * added to it on the way. A season has one team in a place and one of a name, so a place that has a team, and a name
 * that is a team's whose place is called otherwise, give that team and no second. Every
 * function runs in its caller's transaction, in a context made for `teams.manage`; raw SQL with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';

import { TeamError } from './errors.ts';
import { readLocation } from './input.ts';
import { addLocation } from './locations.ts';
import { addTeam } from './teams.ts';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The team of a place, and whether it was made now. */
export interface TeamMade {
  team: string;
  made: boolean;
}

interface PlaceFound {
  id: string;
  name: string;
  archived: boolean;
  team: string | null;
}

const FOUND = `select l.id::text as id, l.name, l.archived,
    (select t.id::text from team t where t.location_id = l.id and t.season_id = $1) as team
  from location l`;

/**
 * The team of the season for a place: `location` by its id, else `name`, which is a place of the catalogue called so, a
 * team of the season called so, or a new place. The team is called like the place. An archived place is `invalid` on
 * `location`, as for `addTeam`; a place chosen by its id whose name is that of a team somewhere else is `taken`.
 */
export async function makeTeam(
  client: Queryable,
  season: string,
  place: { location: string } | { name: string },
): Promise<TeamMade> {
  const byId = 'location' in place;
  if (byId && !isId(place.location)) throw new TeamError('invalid', ['location']);
  if (!byId && place.name.trim() === '') throw new TeamError('invalid', ['location']);
  const [found] = rowsOf<PlaceFound>(
    byId
      ? await client.query(`${FOUND} where l.id = $2`, [season, place.location])
      : await client.query(`${FOUND} where fold_text(l.name) = fold_text($2)`, [
          season,
          place.name.trim(),
        ]),
  );
  if (found?.team !== null && found?.team !== undefined) return { team: found.team, made: false };
  if (!byId) {
    const [called] = rowsOf<{ id: string }>(
      await client.query(
        `select id::text as id from team where season_id = $1 and fold_text(name) = fold_text($2)`,
        [season, place.name.trim()],
      ),
    );
    if (called !== undefined) return { team: called.id, made: false };
  }
  if (found === undefined && byId) throw new TeamError('invalid', ['location']);
  if (found?.archived === true) throw new TeamError('invalid', ['location', 'archived']);
  const name = found?.name ?? (byId ? '' : place.name.trim());
  const location = found?.id ?? (await addLocation(client, readLocation({ name })));
  const team = await addTeam(client, season, {
    location,
    name,
    expectedChildren: null,
    ageGroups: [],
    albumUrl: null,
    places: null,
  });
  return { team, made: true };
}

/**
 * The places a team was in in the season before this one, and that have none in this one: what a season without a team
 * offers first. None for a first season.
 */
export async function placesBefore(
  client: Queryable,
  season: string,
  most: number,
): Promise<{ id: string; name: string }[]> {
  return rowsOf<{ id: string; name: string }>(
    await client.query(
      `with now as (select id, starts_on from season where id = $1),
       before as (
         select s.id from season s, now
          where s.id <> now.id and s.starts_on < coalesce(now.starts_on, 'infinity')
            and exists (select from team t where t.season_id = s.id)
          order by s.starts_on desc limit 1
       )
       select l.id::text as id, l.name
         from location l
        where not l.archived
          and exists (select from team t join before on before.id = t.season_id where t.location_id = l.id)
          and not exists (select from team t where t.season_id = $1 and t.location_id = l.id)
        order by fold_text(l.name), l.id
        limit $2`,
      [season, most],
    ),
  );
}
