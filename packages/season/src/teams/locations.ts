/**
 * The catalogue of locations (docs/slices/P2-03.md, TEA-01), reused across seasons. Every function runs in its
 * caller's transaction, in a context made for `teams.manage`, and sends raw SQL with bound values only. A
 * change names the version the caller read and raises it; each change records the names of the fields it
 * wrote, never a value.
 */
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { refusing, TeamError } from './errors.ts';
import type { LocationValues } from './input.ts';

export interface Location {
  id: string;
  name: string;
  place: string | null;
  note: string | null;
  archived: boolean;
  version: number;
  /** The teams the reader reaches that are at this location, in any season. */
  teams: number;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The locations, those in use first, then by name. */
export async function listLocations(client: Queryable): Promise<Location[]> {
  return rowsOf<Location>(
    await client.query(
      `select l.id::text as id, l.name, l.place, l.note, l.archived, l.version,
              (select count(*)::integer from team t where t.location_id = l.id) as teams
         from location l
        order by l.archived, fold_text(l.name), l.id`,
    ),
  );
}

/** A season a place had a team in: its name in each language it has. */
export interface PlaceSeason {
  id: string;
  name: { en: string; ro?: string; es?: string };
}

/**
 * The seasons each place had a team in, by the id of the place, the latest first (docs/slices/P1-23.md, section 5).
 * They are those of the teams the reader reaches: a coordinator of one season reads that one alone.
 */
export async function seasonsOfLocations(
  client: Queryable,
): Promise<ReadonlyMap<string, readonly PlaceSeason[]>> {
  const rows = rowsOf<{ location: string; id: string; name: PlaceSeason['name'] }>(
    await client.query(
      `select t.location_id::text as location, s.id::text as id, s.name
         from (select distinct location_id, season_id from team where location_id is not null) t
         join season s on s.id = t.season_id
        order by s.starts_on desc nulls first, s.id`,
    ),
  );
  const seasons = new Map<string, PlaceSeason[]>();
  for (const { location, id, name } of rows) {
    const had = seasons.get(location);
    if (had === undefined) seasons.set(location, [{ id, name }]);
    else had.push({ id, name });
  }
  return seasons;
}

/** Adds a location and gives its id. A name another location has, as folded, is `taken` on `name`. */
export async function addLocation(client: Queryable, values: LocationValues): Promise<string> {
  const [row] = rowsOf<{ id: string }>(
    await refusing(() =>
      client.query(
        `insert into location (name, place, note) values ($1, $2, $3) returning id::text as id`,
        [values.name, values.place, values.note],
      ),
    ),
  );
  if (row === undefined) throw new TeamError('not_found');
  await recordChange(client, {
    action: 'location.add',
    entity: 'location',
    entityId: row.id,
    fields: ['name', 'place', 'note'],
  });
  return row.id;
}

/**
 * Changes a location the caller read at version `expected`: its fields and whether it is archived. An
 * archived location keeps its teams; a new team is not made there.
 */
export async function saveLocation(
  client: Queryable,
  change: { id: string; expected: number; values: LocationValues; archived: boolean },
): Promise<void> {
  const { id, expected, values, archived } = change;
  const [found] = rowsOf<{ version: number }>(
    await client.query(`select version from location where id = $1 for update`, [id]),
  );
  if (found === undefined) throw new TeamError('not_found');
  if (found.version !== expected) throw new TeamError('stale');
  await refusing(() =>
    client.query(
      `update location
          set name = $2, place = $3, note = $4, archived = $5, version = version + 1, updated_at = now()
        where id = $1`,
      [id, values.name, values.place, values.note, archived],
    ),
  );
  await recordChange(client, {
    action: 'location.change',
    entity: 'location',
    entityId: id,
    fields: ['name', 'place', 'note', 'archived'],
  });
}

/**
 * Puts the location read at version `expected` away, or brings it back, and touches nothing else of it. One that stands
 * so already is left as it is: the Undo of the page may be pressed twice.
 */
export async function setLocationArchived(
  client: Queryable,
  change: { id: string; expected: number; archived: boolean },
): Promise<void> {
  const { id, expected, archived } = change;
  const [found] = rowsOf<{ version: number; archived: boolean }>(
    await client.query(`select version, archived from location where id = $1 for update`, [id]),
  );
  if (found === undefined) throw new TeamError('not_found');
  if (found.archived === archived) return;
  if (found.version !== expected) throw new TeamError('stale');
  await client.query(
    `update location set archived = $2, version = version + 1, updated_at = now() where id = $1`,
    [id, archived],
  );
  await recordChange(client, {
    action: 'location.change',
    entity: 'location',
    entityId: id,
    fields: ['archived'],
  });
}
