/**
 * The photographs staff choose for the pictures of a season (docs/slices/P1-21.md, "Which photographs" and "The
 * staff's part"; migration 0084_season_pictures.sql): reading what is chosen and what may be, and adding or
 * removing one. Every function runs inside its caller's `withContext`, a context made for `seasons.manage`; the
 * functions `season_photo_*` and the row security of `season_photo` hold the reach of that context, so a season
 * outside it gives no row.
 *
 * A photograph shows people, so what gives one to a reader is recorded with `recordAccess` in the transaction that
 * reads it: one record for the two lists, one for each photograph served. Counting records nothing, since no
 * photograph is named.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { recordAccess, recordChange } from '@platform/db/records';
import type { Translated } from '@platform/forms/definition';

import { SeasonError } from '../errors.ts';
import { PHOTOS_MAX, PICTURE_NAME } from './formats.ts';

/** A photograph chosen for a season. */
export interface SeasonPhoto {
  asset: string;
  /** 1 to `PHOTOS_MAX`. */
  position: number;
  /** Null, as `alt` is, for a photograph that is no longer usable. */
  source: 'hero' | 'gallery' | null;
  alt: Translated | null;
  /** Whether the pictures may use it at this moment: it is on the public site. */
  usable: boolean;
}

/** A photograph of the public site that may be chosen for a season and is not yet. */
export interface PhotoCandidate {
  asset: string;
  source: 'hero' | 'gallery';
  alt: Translated | null;
}

/** What the closed part of a season says: counts, and no photograph. */
export interface PictureCounts {
  chosen: number;
  /** The chosen ones that are on the public site. */
  usable: number;
  /** The pictures a visitor can see at this moment; none unless the season is on the home page. */
  drawn: number;
}

/** A second row under a unique key. */
const UNIQUE_VIOLATION = '23505';
/** A refusal of row security, or of a right. */
const INSUFFICIENT_PRIVILEGE = '42501';

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

function rowCountOf(result: unknown): number {
  return (result as { rowCount: number | null }).rowCount ?? 0;
}

function codeOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
}

/** An id in the one spelling the database gives, or `null` for a value that is no id. */
function idOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.toLowerCase();
  return isId(id) ? id : null;
}

/** `not_found` unless there is such a season and the context reaches it; the same answer for both. */
async function reachedSeason(client: Queryable, season: unknown): Promise<string> {
  const id = idOf(season);
  if (id === null) throw new SeasonError('not_found');
  const [row] = rowsOf<{ reached: boolean | null }>(
    await client.query(
      `select ctx_has('seasons.manage')
              or (ctx_for('seasons.manage') and s.id = any (ctx_seasons())) as reached
         from season s where s.id = $1`,
      [id],
    ),
  );
  if (row?.reached !== true) throw new SeasonError('not_found');
  return id;
}

/** The two counts of the closed part, and the drawn pictures. A picture counts once for its style, format and language. */
export async function countSeasonPictures(
  client: Queryable,
  season: string,
): Promise<PictureCounts> {
  const id = idOf(season);
  if (id === null) return { chosen: 0, usable: 0, drawn: 0 };
  // Two link pictures of a language stand together while a new one takes the place of another: they are one.
  const [row] = rowsOf<PictureCounts>(
    await client.query(
      `select (select count(*)::int from season_photo_list($1)) as chosen,
              (select count(*)::int from season_photo_list($1) where usable) as usable,
              (select count(distinct (case when k.format = 'link' then null else k.style end,
                                      case when k.format = 'link' then null else k.photo end,
                                      k.format, k.language))::int
                 from season_picture_public k where k.season_id = $1) as drawn`,
      [id],
    ),
  );
  return row ?? { chosen: 0, usable: 0, drawn: 0 };
}

/**
 * Both lists of the part: the photographs chosen, by position, and those that may be, the season's hero first and
 * then the gallery's, the newest first, `most` of them after `skip`. Adds one record of the read, with the number
 * of both.
 */
export async function readSeasonPhotos(
  client: Queryable,
  season: string,
  page: { most: number; skip: number },
): Promise<{ chosen: SeasonPhoto[]; candidates: PhotoCandidate[] }> {
  const id = idOf(season);
  if (id === null) return { chosen: [], candidates: [] };
  const chosen = rowsOf<SeasonPhoto>(
    await client.query(
      `select asset_id as asset, "position", source, alt, usable from season_photo_list($1)
        order by "position"`,
      [id],
    ),
  );
  // In the order the function gives: its rows are read once, by it alone.
  const candidates = rowsOf<PhotoCandidate>(
    await client.query(
      `select asset_id as asset, source, alt from season_photo_candidates($1, $2, $3)`,
      [id, page.most, page.skip],
    ),
  );
  await recordAccess(client, {
    kind: 'read',
    subject: 'season_photo',
    filter: { season: id },
    rowCount: chosen.length + candidates.length,
  });
  return { chosen, candidates };
}

/** Whether the photograph is chosen for the season; row security answers for a season out of reach. */
async function isChosen(client: Queryable, season: string, asset: string): Promise<boolean> {
  const result = await client.query(
    'select 1 as found from season_photo where season_id = $1 and asset_id = $2',
    [season, asset],
  );
  return rowsOf(result).length > 0;
}

async function isCandidate(client: Queryable, season: string, asset: string): Promise<boolean> {
  const [row] = rowsOf<{ candidate: boolean }>(
    await client.query('select season_photo_candidate($1, $2) as candidate', [season, asset]),
  );
  return row?.candidate === true;
}

/**
 * The asset when it is chosen or a candidate, for its private copy; null, which the route answers 404, otherwise.
 * An asset given adds one record of the read.
 */
export async function seasonPhotoAsset(
  client: Queryable,
  season: string,
  asset: string,
): Promise<string | null> {
  const id = idOf(season);
  const photo = idOf(asset);
  if (id === null || photo === null) return null;
  if (!(await isChosen(client, id, photo)) && !(await isCandidate(client, id, photo))) return null;
  await recordAccess(client, {
    kind: 'read',
    subject: 'season_photo_image',
    filter: { season: id, asset: photo },
    rowCount: 1,
  });
  return photo;
}

/**
 * Whether `name` is a drawn picture of this season that a visitor may see at this moment. It is public already, so
 * nothing is recorded. The organisation's card is of no season.
 */
export async function isSeasonPicture(
  client: Queryable,
  season: string,
  name: string,
): Promise<boolean> {
  const id = idOf(season);
  if (id === null || !PICTURE_NAME.test(name)) return false;
  const result = await client.query(
    'select 1 as found from season_picture_public where season_id = $1 and name = $2 limit 1',
    [id, name],
  );
  return rowsOf(result).length > 0;
}

/**
 * Chooses a photograph for the season's pictures, at the lowest free position. One that is chosen already changes
 * nothing. `not_found` for no such season in reach; `invalid` with the field `asset` for a photograph that may not
 * be chosen, and with `position` when three are; `stale` when another person took the position in the meantime.
 */
export async function addSeasonPhoto(
  client: Queryable,
  season: string,
  asset: string,
): Promise<void> {
  const id = await reachedSeason(client, season);
  const photo = idOf(asset);
  if (photo === null) throw new SeasonError('invalid', { fields: ['asset'] });
  if (await isChosen(client, id, photo)) return;
  if (!(await isCandidate(client, id, photo))) {
    throw new SeasonError('invalid', { fields: ['asset'] });
  }
  const [free] = rowsOf<{ position: number | null }>(
    await client.query(
      `select min(n)::int as position from generate_series(1, $2::int) n
        where not exists (select from season_photo p where p.season_id = $1 and p.position = n)`,
      [id, PHOTOS_MAX],
    ),
  );
  const position = free?.position ?? null;
  if (position === null) throw new SeasonError('invalid', { fields: ['position'] });
  let added: number;
  try {
    // The same photograph added by two people at once is one choice; two photographs for one position are a refusal.
    added = rowCountOf(
      await client.query(
        `insert into season_photo (season_id, asset_id, position) values ($1, $2, $3)
         on conflict (season_id, asset_id) do nothing`,
        [id, photo, position],
      ),
    );
  } catch (error) {
    if (codeOf(error) === UNIQUE_VIOLATION) throw new SeasonError('stale');
    // Row security asks the candidate again: the photograph left the site since it was asked above.
    if (codeOf(error) === INSUFFICIENT_PRIVILEGE) {
      throw new SeasonError('invalid', { fields: ['asset'] });
    }
    throw error;
  }
  if (added === 0) return;
  await recordChange(client, {
    action: 'season.photo_add',
    entity: 'season',
    entityId: id,
    fields: ['photo'],
  });
}

/**
 * Removes a photograph from the season's pictures, one that left the site too. One that is not chosen changes
 * nothing. `not_found` for no such season in reach.
 */
export async function removeSeasonPhoto(
  client: Queryable,
  season: string,
  asset: string,
): Promise<void> {
  const id = await reachedSeason(client, season);
  const photo = idOf(asset);
  if (photo === null) return;
  const removed = rowCountOf(
    await client.query('delete from season_photo where season_id = $1 and asset_id = $2', [
      id,
      photo,
    ]),
  );
  if (removed === 0) return;
  await recordChange(client, {
    action: 'season.photo_remove',
    entity: 'season',
    entityId: id,
    fields: ['photo'],
  });
}
