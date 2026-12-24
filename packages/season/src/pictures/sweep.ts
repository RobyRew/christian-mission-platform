/**
 * The round that keeps the drawn pictures as they should be (docs/slices/P1-21.md, "The job"). The worker alone
 * imports this module: it draws, and it writes to the public store.
 *
 * A file never stands without a row. The row of a new picture is written first, retired, which no page shows; then
 * its file; then one transaction makes it live and retires the one before it. A stop after any step leaves a retired
 * row, with its file or without, and the end of the next round removes both. That end is the one place a file is
 * deleted.
 */
import type { Logger } from '@platform/core/log';
import { type Context, type Queryable, withContext } from '@platform/db/context';
import type { Locale } from '@platform/i18n';
import { variantKey } from '@platform/media/assets';
import { coveringCopy, webpCopies } from '@platform/media/crop';
import { StoreError } from '@platform/media/errors';
import { DrawFailure, drawPicture, type PicturePhoto } from '@platform/media/process';
import type { MediaStores } from '@platform/media/store';
import { publicName, type Variant } from '@platform/media/variants';

import { composePicture } from './compose.ts';
import type { PictureFormat, PictureStyle } from './formats.ts';
import { type DesiredPicture, desiredPictures, keyOf, type PictureKey } from './recipe.ts';
import type { PictureSeason } from './words.ts';

/** The context every query of a round runs under. */
const SEASON_PICTURES: Context = { system: 'season-pictures' };

/** One round at a time on a database, whatever process runs it. */
const ROUND_LOCK = `hashtextextended('season_pictures', 0)`;

/** A round starts no further picture after this. */
export const ROUND_MS = 10_000;
/** A picture that failed is tried again after this, or at once when its recipe is another. */
export const RETRY_MS = 3_600_000;

/** What a process remembers from one round to the next. */
export interface SweepMemory {
  /** The pictures that failed, by key and recipe, with the moment. */
  failed: Map<string, number>;
  /** Whether a round has looked for the file of each live row and could read them all. */
  filesSeen: boolean;
}

export function sweepMemory(): SweepMemory {
  return { failed: new Map(), filesSeen: false };
}

export interface SweepResult {
  /** The pictures drawn and made live. */
  drawn: number;
  /** Those that failed in this round. */
  failed: number;
  /** Those still to draw when the time was over. */
  left: number;
  /** The rows removed, with their files. */
  removed: number;
}

const NOTHING: SweepResult = { drawn: 0, failed: 0, left: 0, removed: 0 };

export interface SweepOptions {
  /** The job's connection, in no transaction. */
  client: Queryable;
  stores: MediaStores;
  /** `ORG_NAME`. */
  organisation: string;
  /** `WEB_ORIGIN`, as `URL.origin` gives it. */
  origin: string;
  log: Logger;
  memory: SweepMemory;
  /** The clock, in milliseconds. */
  now?: () => number;
  /** `PICTURE_VERSION`, but for a test. */
  version?: number;
  /** The drawing itself, but for a test. */
  draw?: typeof drawPicture;
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The code a failed picture is logged with: the drawing's, the store's, or `unexpected`. */
function codeOf(error: unknown): string {
  return error instanceof DrawFailure || error instanceof StoreError ? error.code : 'unexpected';
}

/** The part of an error that belongs to one picture: the round passes over it and goes on. */
class PictureFailure extends Error {
  readonly code: string;

  constructor(code: string) {
    super(`A picture failed: ${code}`);
    this.name = 'PictureFailure';
    this.code = code;
  }
}

/** Work on one picture outside the database, whose errors are that picture's alone. */
async function ofPicture<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof PictureFailure ? error : new PictureFailure(codeOf(error));
  }
}

interface SeasonRow {
  id: string;
  name: PictureSeason['name'];
  place: PictureSeason['place'];
  state: PictureSeason['state'];
  starts_on: string | null;
  ends_on: string | null;
  registration_opens_on: string | null;
  registration_closes_on: string | null;
}

interface LiveRow {
  id: string;
  season_id: string | null;
  style: PictureStyle;
  photo_asset_id: string | null;
  language: Locale;
  format: PictureFormat;
  name: string;
  recipe: string;
}

interface Found {
  season: (PictureSeason & { id: string }) | null;
  /** The usable photographs by position, each with its private copies. */
  photos: { asset: string; copies: Variant[] }[];
}

/** The featured season as the public site shows it, and its photographs that may be used at this moment. */
async function readFound(client: Queryable): Promise<Found> {
  const [row] = rowsOf<SeasonRow>(
    await client.query(
      `select s.id, s.name, s.place, s.state,
              to_char(s.starts_on, 'YYYY-MM-DD') as starts_on,
              to_char(s.ends_on, 'YYYY-MM-DD') as ends_on,
              to_char(s.registration_opens_on, 'YYYY-MM-DD') as registration_opens_on,
              to_char(s.registration_closes_on, 'YYYY-MM-DD') as registration_closes_on
         from season s
        where s.featured
          and s.state in ('announced', 'registration_open', 'preparation', 'in_mission', 'thanks')`,
    ),
  );
  if (row === undefined) return { season: null, photos: [] };
  const photos = rowsOf<{ asset_id: string; variants: Variant[] }>(
    await client.query(
      `select u.asset_id, a.variants
         from season_photo_usable u
         join media_asset a on a.id = u.asset_id
        where u.season_id = $1
        order by u.position`,
      [row.id],
    ),
  );
  return {
    season: {
      id: row.id,
      name: row.name,
      place: row.place,
      state: row.state,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      registrationOpensOn: row.registration_opens_on,
      registrationClosesOn: row.registration_closes_on,
    },
    photos: photos.map(({ asset_id: asset, variants }) => ({
      asset,
      copies: webpCopies(variants),
    })),
  };
}

function keyOfRow(row: LiveRow): PictureKey {
  return {
    season: row.season_id,
    style: row.style,
    photo: row.photo_asset_id,
    language: row.language,
    format: row.format,
  };
}

async function readLive(client: Queryable): Promise<LiveRow[]> {
  return rowsOf<LiveRow>(
    await client.query(
      `select id, season_id, style, photo_asset_id, language, format, name, recipe
         from season_picture where retired_at is null`,
    ),
  );
}

async function retire(client: Queryable, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await withContext(client, SEASON_PICTURES, (inner) =>
    inner.query(
      `update season_picture set retired_at = now()
        where id = any($1::uuid[]) and retired_at is null`,
      [ids],
    ),
  );
}

/** The live rows after a look at their files, and the ids of those whose file the store could not read. */
interface Looked {
  live: LiveRow[];
  unread: ReadonlySet<string>;
}

/**
 * Removes the live rows whose file is not in the store, so that a restored server draws what it lacks. Once a
 * process: a store is restored while the worker is stopped.
 *
 * A file that cannot be read is no reason to end the round, which would end there each time and never draw or
 * remove anything again. Its row stays, since what a page is given is not made better by nothing, and its picture
 * is drawn once more over the file; the next round looks again.
 */
async function lookAtFiles(options: SweepOptions, rows: readonly LiveRow[]): Promise<Looked> {
  const { client, stores, memory } = options;
  const unread = new Set<string>();
  if (memory.filesSeen) return { live: [...rows], unread };
  const without: string[] = [];
  for (const row of rows) {
    try {
      const file = await stores.public.get(row.name);
      if (file === null) without.push(row.id);
      else await file.body.cancel();
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      unread.add(row.id);
    }
  }
  if (without.length > 0) {
    await withContext(client, SEASON_PICTURES, (inner) =>
      inner.query('delete from season_picture where id = any($1::uuid[])', [without]),
    );
  }
  memory.filesSeen = unread.size === 0;
  return { live: rows.filter((row) => !without.includes(row.id)), unread };
}

/** The whole of a private copy, which is at most a few hundred kilobytes. */
async function bytesOf(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const pieces: Uint8Array[] = [];
  for await (const piece of body) pieces.push(piece);
  return Buffer.concat(pieces);
}

/**
 * The photograph of a picture: the narrowest private WebP copy that covers its frame. Never the original, which
 * holds where it was taken.
 */
async function photoFor(
  options: SweepOptions,
  photo: Found['photos'][number],
  place: Pick<PicturePhoto, 'frame' | 'clear'>,
): Promise<PicturePhoto> {
  const copy = coveringCopy(photo.copies, place.frame);
  const file =
    copy === null
      ? null
      : await options.stores.private.get(variantKey(photo.asset, copy.width, copy.format));
  if (file === null) throw new PictureFailure('missing');
  return { bytes: await bytesOf(file.body), ...place };
}

/** Draws one picture in memory, then puts it in the place of the one before it, in the three steps of the module. */
async function drawOne(
  options: SweepOptions,
  picture: DesiredPicture,
  photos: Found['photos'],
): Promise<void> {
  const { client, stores, draw = drawPicture } = options;
  const { season, style, photo, language, format, recipe, lines, code } = picture;
  const { file, width, height } = await ofPicture(async () => {
    const art = composePicture({ style, format, lines, seed: season ?? '', code });
    const chosen = photos.find(({ asset }) => asset === photo);
    const over =
      art.photo === null || chosen === undefined
        ? null
        : await photoFor(options, chosen, art.photo);
    if (art.photo !== null && over === null) throw new PictureFailure('missing');
    return {
      file: await draw({ ...art, photo: over }),
      width: art.width,
      height: art.height,
    };
  });
  const name = publicName(file, 'jpg');
  const id = await withContext(client, SEASON_PICTURES, async (inner) => {
    const [row] = rowsOf<{ id: string }>(
      await inner.query(
        `insert into season_picture (season_id, style, photo_asset_id, language, format,
                                     name, width, height, bytes, recipe, retired_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         returning id`,
        [season, style, photo, language, format, name, width, height, file.length, recipe],
      ),
    );
    if (row === undefined) throw new Error('The row of a picture was not written');
    return row.id;
  });
  await ofPicture(() => stores.public.put(name, file, 'image/jpeg'));
  await withContext(client, SEASON_PICTURES, async (inner) => {
    await inner.query(
      `update season_picture set retired_at = now()
        where retired_at is null
          and season_id is not distinct from $1 and style = $2
          and photo_asset_id is not distinct from $3 and language = $4 and format = $5`,
      [season, style, photo, language, format],
    );
    await inner.query('update season_picture set retired_at = null where id = $1', [id]);
  });
}

/**
 * Removes each retired row after its file. A file that a live row names stays: a drawing made again may give the
 * same bytes, and two pictures of the same words are one file. One the store does not remove keeps its row for the
 * next round and holds back no other, since the others may be those of a photograph that was withdrawn; the first
 * such error is thrown once they are gone.
 */
async function removeRetired(options: SweepOptions): Promise<number> {
  const { client, stores } = options;
  const retired = await withContext(client, SEASON_PICTURES, async (inner) =>
    rowsOf<{ id: string; name: string; shared: boolean }>(
      await inner.query(
        `select r.id, r.name,
                exists (select from season_picture l
                         where l.name = r.name and l.retired_at is null) as shared
           from season_picture r
          where r.retired_at is not null`,
      ),
    ),
  );
  const gone: string[] = [];
  let failure: StoreError | undefined;
  for (const { id, name, shared } of retired) {
    try {
      if (!shared) await stores.public.delete(name);
      gone.push(id);
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      failure ??= error;
    }
  }
  if (gone.length > 0) {
    await withContext(client, SEASON_PICTURES, (inner) =>
      inner.query(
        'delete from season_picture where id = any($1::uuid[]) and retired_at is not null',
        [gone],
      ),
    );
  }
  if (failure !== undefined) throw failure;
  return gone.length;
}

async function round(options: SweepOptions): Promise<SweepResult> {
  const { client, organisation, origin, log, memory, version } = options;
  const now = options.now ?? (() => performance.now());
  const begun = now();
  const { found, rows } = await withContext(client, SEASON_PICTURES, async (inner) => ({
    found: await readFound(inner),
    rows: await readLive(inner),
  }));
  const { season, photos } = found;
  const desired = desiredPictures({
    season,
    photos: photos.map(({ asset }) => asset),
    organisation,
    origin,
    ...(version === undefined ? {} : { version }),
  });

  const { live, unread } = await lookAtFiles(options, rows);
  const usable = new Set(photos.map(({ asset }) => asset));
  // What no page can show any longer is not kept for the end of the set: the files of a photograph that was
  // withdrawn go in this round, and those of a season that left the home page.
  const hidden = live.filter(
    (row) =>
      (row.season_id !== null && row.season_id !== season?.id) ||
      (row.photo_asset_id !== null && !usable.has(row.photo_asset_id)),
  );
  await retire(
    client,
    hidden.map((row) => row.id),
  );

  const recipes = new Map(
    live.filter((row) => !unread.has(row.id)).map((row) => [keyOf(keyOfRow(row)), row.recipe]),
  );
  const attempts = new Map(
    desired.map((picture) => [picture, `${keyOf(picture)} ${picture.recipe}`]),
  );
  // A failure of a picture that is no longer asked for is forgotten.
  const asked = new Set(attempts.values());
  for (const attempt of memory.failed.keys())
    if (!asked.has(attempt)) memory.failed.delete(attempt);

  let drawn = 0;
  let failed = 0;
  let left = 0;
  let passed = 0;
  for (const [picture, attempt] of attempts) {
    if (recipes.get(keyOf(picture)) === picture.recipe) continue;
    const at = memory.failed.get(attempt);
    if (at !== undefined && now() - at < RETRY_MS) {
      passed += 1;
      continue;
    }
    if (now() - begun >= ROUND_MS) {
      left += 1;
      continue;
    }
    try {
      await drawOne(options, picture, photos);
      memory.failed.delete(attempt);
      drawn += 1;
    } catch (error) {
      if (!(error instanceof PictureFailure)) throw error;
      memory.failed.set(attempt, now());
      failed += 1;
      log.error('season picture failed', {
        season: picture.season,
        style: picture.style,
        language: picture.language,
        format: picture.format,
        code: error.code,
      });
    }
  }
  // Only once all that should be there is there: until then what a picture replaces stands beside it.
  if (left + failed + passed === 0) {
    const keys = new Set(desired.map(keyOf));
    const beside = live.filter((row) => !keys.has(keyOf(keyOfRow(row))) && !hidden.includes(row));
    await retire(
      client,
      beside.map((row) => row.id),
    );
  }
  return { drawn, failed, left, removed: await removeRetired(options) };
}

/**
 * One round, on a connection in no transaction: draws what is missing or different, in the order of
 * `desiredPictures`, until `ROUND_MS`, then retires what should not be there and removes what is retired. Under an
 * advisory lock of the session: a round that finds it taken ends with nothing done. A picture that fails is logged
 * and passed over; an error of the database ends the round and is thrown, and one of removing a file is thrown at its
 * end.
 */
export async function sweepPictures(options: SweepOptions): Promise<SweepResult> {
  const { client } = options;
  const [lock] = rowsOf<{ taken: boolean }>(
    await client.query(`select pg_try_advisory_lock(${ROUND_LOCK}) as taken`),
  );
  if (lock?.taken !== true) return NOTHING;
  try {
    return await round(options);
  } finally {
    // On a connection that was lost the lock went with the session; the error of the round is the one to hear.
    await client.query(`select pg_advisory_unlock(${ROUND_LOCK})`).catch(() => undefined);
  }
}
