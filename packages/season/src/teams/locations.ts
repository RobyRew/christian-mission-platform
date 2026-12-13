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
