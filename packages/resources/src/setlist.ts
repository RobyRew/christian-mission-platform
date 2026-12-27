/**
 * A season's set list (docs/slices/P2-05.md, choice 6; POR-03): its songs in order, each once, edited by whoever
 * holds `content.manage` for the organisation. Every function runs inside its caller's `withContext`, made for
 * that permission, and sends raw SQL with bound values only.
 *
 * A change takes the lock of the season's list first, so that two changes of one list wait for each other and
 * the places stay 1, 2, 3… without a gap. A change records one `season.setlist` on the season, naming the
 * fields it changed, never a value.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';

import { ResourceError } from './errors.ts';
import type { AccessLevel } from './input.ts';
import { SETLIST_MAX } from './limits.ts';
import { idOf, refused } from './store.ts';

/** One song of a set list, as the editor shows it. */
export interface SetlistEntry {
  resource: string;
  /** From 1. */
  position: number;
  title: Translated;
  published: boolean;
  access: AccessLevel;
}

/** A season a set list can be made for, newest start first. */
export interface SetlistSeason {
  id: string;
  slug: string;
  name: Translated;
  state: SeasonState;
  songs: number;
}

/** A song that can be put in a set list: every resource of the kind song, by its place in its kind. */
export interface SetlistSong {
  resource: string;
  title: Translated;
  published: boolean;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The lock of one season's list, for the transaction. */
async function lockList(client: Queryable, season: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(hashtextextended('setlist/' || $1, 0))`, [
    season,
  ]);
}

/** Every season, the newest start first, with how many songs its list holds. */
export async function setlistSeasons(client: Queryable): Promise<SetlistSeason[]> {
  const rows = rowsOf<{
    id: string;
    slug: string;
    name: Translated;
    state: SeasonState;
    songs: string | number;
  }>(
    await client.query(
      `select s.id, s.slug, s.name, s.state,
              (select count(*) from season_setlist l where l.season_id = s.id) as songs
         from season s
        order by s.starts_on desc nulls last, s.slug`,
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    state: row.state,
    songs: Number(row.songs),
  }));
}

/** The set list of `season`, in order; empty for an id out of form. */
export async function getSetlist(client: Queryable, season: string): Promise<SetlistEntry[]> {
  const id = idOf(season);
  if (id === null) return [];
  const rows = rowsOf<{
    resource_id: string;
    position: number;
    title: Translated;
    published_at: Date | string | null;
    access_level: AccessLevel;
  }>(
    await client.query(
      `select l.resource_id, l.position, r.title, r.published_at, r.access_level
         from season_setlist l
         join resource r on r.id = l.resource_id
        where l.season_id = $1
        order by l.position`,
      [id],
    ),
  );
  return rows.map((row) => ({
    resource: row.resource_id,
    position: row.position,
    title: row.title,
    published: row.published_at !== null,
    access: row.access_level,
  }));
}

/** Every resource of the kind song, published or not, by its place in its kind. */
export async function setlistSongs(client: Queryable): Promise<SetlistSong[]> {
  const rows = rowsOf<{ id: string; title: Translated; published_at: Date | string | null }>(
    await client.query(
      `select id, title, published_at from resource where kind = 'song' order by position, id`,
    ),
  );
  return rows.map((row) => ({
    resource: row.id,
    title: row.title,
    published: row.published_at !== null,
  }));
}

/** The season's id and the song's, checked: `not_found` for a season that is not there; `invalid` for a song. */
async function checked(
  client: Queryable,
  options: { season: string; resource: string },
): Promise<{ season: string; resource: string }> {
  const season = idOf(options.season);
  const resource = idOf(options.resource);
  if (season === null) throw new ResourceError('not_found');
  if (resource === null) throw new ResourceError('invalid', ['resource']);
  const [found] = rowsOf<{ found: boolean }>(
    await client.query(`select exists (select from season where id = $1) as found`, [season]),
  );
  if (found?.found !== true) throw new ResourceError('not_found');
  return { season, resource };
}

/**
 * Puts a song last in the season's list. `invalid` with `resource` when it is no resource of the kind song,
 * with `setlist` when the list holds `SETLIST_MAX` songs; a song already in the list stays where it is.
 */
export async function addToSetlist(
  client: Queryable,
  options: { season: string; resource: string },
): Promise<SetlistEntry[]> {
  const { season, resource } = await checked(client, options);
  await lockList(client, season);
  const [song] = rowsOf<{ kind: string }>(
    await client.query(`select kind from resource where id = $1 for share`, [resource]),
  );
  if (song?.kind !== 'song') throw new ResourceError('invalid', ['resource']);
  const list = await getSetlist(client, season);
  if (list.some((entry) => entry.resource === resource)) return list;
  if (list.length >= SETLIST_MAX) throw new ResourceError('invalid', ['setlist']);
  await refused(async () => {
    await client.query(`insert into song (resource_id) values ($1) on conflict do nothing`, [
      resource,
    ]);
    await client.query(
      `insert into season_setlist (season_id, resource_id, position) values ($1, $2, $3)`,
      [season, resource, list.length + 1],
    );
  });
  await recordChange(client, {
    action: 'season.setlist',
    entity: 'season',
    entityId: season,
    fields: ['resource_id', 'position'],
  });
  return getSetlist(client, season);
}

/**
 * Moves a song one place up or down: it swaps places with its neighbour. At the first place up, or the last
 * down, nothing changes. `not_found` when the song is not in the list.
 */
export async function moveInSetlist(
  client: Queryable,
  options: { season: string; resource: string; direction: 'up' | 'down' },
): Promise<SetlistEntry[]> {
  const direction: unknown = options.direction;
  if (direction !== 'up' && direction !== 'down') {
    throw new ResourceError('invalid', ['direction']);
  }
  const { season, resource } = await checked(client, options);
  await lockList(client, season);
  const list = await getSetlist(client, season);
  const index = list.findIndex((entry) => entry.resource === resource);
  const entry = list[index];
  if (entry === undefined) throw new ResourceError('not_found');
  const neighbour = list[direction === 'up' ? index - 1 : index + 1];
  if (neighbour === undefined) return list;
  await refused(async () => {
    await client.query(
      `update season_setlist set position = case resource_id when $2::uuid then $4::integer else $3::integer end
        where season_id = $1 and resource_id in ($2::uuid, $5::uuid)`,
      [season, entry.resource, entry.position, neighbour.position, neighbour.resource],
    );
  });
  await recordChange(client, {
    action: 'season.setlist',
    entity: 'season',
    entityId: season,
    fields: ['position'],
  });
  return getSetlist(client, season);
}

/**
 * Puts a song at `position` of the list, and those between its place and that one move by one towards the place it left:
 * what a hand does that lets it go there. A position past the end is the last; at its own nothing changes. `invalid` with
 * `position` for one below 1 or no whole number, `not_found` when the song is not in the list.
 */
export async function placeInSetlist(
  client: Queryable,
  options: { season: string; resource: string; position: number },
): Promise<SetlistEntry[]> {
  if (!Number.isInteger(options.position) || options.position < 1) {
    throw new ResourceError('invalid', ['position']);
  }
  const { season, resource } = await checked(client, options);
  await lockList(client, season);
  const list = await getSetlist(client, season);
  const from = list.find((entry) => entry.resource === resource)?.position;
  if (from === undefined) throw new ResourceError('not_found');
  const to = Math.min(options.position, list.length);
  if (to === from) return list;
  await refused(async () => {
    await client.query(
      `update season_setlist
          set position = case
                when resource_id = $2::uuid then $4::integer
                when $4::integer > $3::integer then position - 1
                else position + 1
              end
        where season_id = $1
          and position between least($3::integer, $4::integer) and greatest($3::integer, $4::integer)`,
      [season, resource, from, to],
    );
  });
  await recordChange(client, {
    action: 'season.setlist',
    entity: 'season',
    entityId: season,
    fields: ['position'],
  });
  return getSetlist(client, season);
}

/** Takes a song out of the list; the songs after it move up one place. `not_found` when it is not in it. */
export async function removeFromSetlist(
  client: Queryable,
  options: { season: string; resource: string },
): Promise<SetlistEntry[]> {
  const { season, resource } = await checked(client, options);
  await lockList(client, season);
  const [removed] = rowsOf<{ position: number }>(
    await client.query(
      `delete from season_setlist where season_id = $1 and resource_id = $2 returning position`,
      [season, resource],
    ),
  );
  if (removed === undefined) throw new ResourceError('not_found');
  await refused(() =>
    client.query(
      `update season_setlist set position = position - 1 where season_id = $1 and position > $2`,
      [season, removed.position],
    ),
  );
  await recordChange(client, {
    action: 'season.setlist',
    entity: 'season',
    entityId: season,
    fields: ['resource_id', 'position'],
  });
  return getSetlist(client, season);
}
