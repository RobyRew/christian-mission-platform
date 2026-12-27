/**
 * A song (docs/slices/P2-05.md; POR-03; migration 0036_portal_resources.sql): a resource of the kind `song`,
 * with its lyrics per language and their chords, its audio file and its video link.
 *
 * The lyrics and the video link are written inside the caller's `withContext`, made for `content.manage` for
 * the organisation, as `store.ts` writes. The audio changes a file of the media library, whose functions begin
 * their own transactions: `setAudio` and `removeAudio` take a connection outside a transaction and open each
 * of their own, as `publish.ts` does. The audio is private always (choice 5): nothing here publishes it.
 *
 * Every write names the version of the resource the caller read (`stale` otherwise), raises it, and records
 * one change naming the fields it changed, never a value.
 */
import { type Queryable, withContext } from '@platform/db/context';
import { recordChange } from '@platform/db/records';
import { getAsset } from '@platform/media/assets';
import type { MediaContentType } from '@platform/media/kinds';

import { ResourceError } from './errors.ts';
import {
  fieldsOf,
  isResourceLocale,
  type LyricsInput,
  lyricsInput,
  RESOURCE_LOCALES,
  type ResourceLocale,
  videoInput,
} from './input.ts';
import { type Base, begin, deleteUnnamed, logOf } from './publish.ts';
import {
  checkVisibleNow,
  idOf,
  lockedResource,
  raiseVersion,
  refused,
  reread,
  type Resource,
} from './store.ts';

/** A song's text in one language. */
export interface SongLyrics {
  locale: ResourceLocale;
  lyrics: string;
  chords: string | null;
}

/** What a song holds beside its resource. */
export interface Song {
  /** Its recording: private, served by `app` after the guard. */
  audio: {
    asset: string;
    contentType: MediaContentType;
    byteSize: number;
    state: 'pending' | 'ready' | 'failed';
  } | null;
  /** An `https:` address of where a video of it is hosted. */
  video: string | null;
  /** In the order English, Romanian, Spanish. */
  lyrics: SongLyrics[];
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

const LOCALE_ORDER = [...RESOURCE_LOCALES];

/** An empty song: what a resource of the kind song holds before its first lyrics, audio or video. */
const NO_SONG: Song = { audio: null, video: null, lyrics: [] };

/**
 * What the song of resource `id` holds, read in the caller's transaction: nothing for a resource that has no
 * song's rows yet (an empty song), `null` for an id out of form.
 */
export async function getSong(client: Queryable, id: string): Promise<Song | null> {
  const resource = idOf(id);
  if (resource === null) return null;
  const [song] = rowsOf<{
    audio_asset_id: string | null;
    video_url: string | null;
    content_type: MediaContentType | null;
    byte_size: string | number | null;
    state: 'pending' | 'ready' | 'failed' | null;
  }>(
    await client.query(
      `select s.audio_asset_id, s.video_url, a.content_type, a.byte_size, a.state
         from song s
         left join media_asset a on a.id = s.audio_asset_id
        where s.resource_id = $1`,
      [resource],
    ),
  );
  if (song === undefined) return { ...NO_SONG };
  const lyrics = rowsOf<{ locale: ResourceLocale; lyrics: string; chords: string | null }>(
    await client.query(
      `select locale, lyrics, chords from song_lyrics where resource_id = $1
        order by array_position($2::text[], locale)`,
      [resource, LOCALE_ORDER],
    ),
  );
  return {
    audio:
      song.audio_asset_id === null
        ? null
        : {
            asset: song.audio_asset_id,
            contentType: song.content_type ?? 'audio/mpeg',
            // A bigint comes from the driver as text; a file of a few MiB is far inside a number.
            byteSize: Number(song.byte_size ?? 0),
            state: song.state ?? 'pending',
          },
    video: song.video_url,
    lyrics: lyrics.map((row) => ({ locale: row.locale, lyrics: row.lyrics, chords: row.chords })),
  };
}

/** What the list of the materials says of a song: the languages it has words in, and the size of its recording. */
export interface SongFacts {
  /** In the order English, Romanian, Spanish. */
  words: ResourceLocale[];
  /** In bytes; none without a recording that is ready. */
  audioBytes: number | null;
}

/** The facts of every song, by the id of its resource; one that has no song's rows yet is not in it. */
export async function songFacts(client: Queryable): Promise<Map<string, SongFacts>> {
  const rows = rowsOf<{
    resource_id: string;
    words: ResourceLocale[] | null;
    audio_bytes: string | number | null;
  }>(
    await client.query(
      `select s.resource_id,
              (select array_agg(l.locale order by array_position($1::text[], l.locale))
                 from song_lyrics l where l.resource_id = s.resource_id) as words,
              case when a.state = 'ready' then a.byte_size end as audio_bytes
         from song s
         left join media_asset a on a.id = s.audio_asset_id`,
      [LOCALE_ORDER],
    ),
  );
  return new Map(
    rows.map((row) => [
      row.resource_id,
      {
        words: row.words ?? [],
        audioBytes: row.audio_bytes === null ? null : Number(row.audio_bytes),
      },
    ]),
  );
}

/** The resource locked at `expected` when it is a song (`invalid` with `kind` otherwise), with its song's row. */
async function lockedSong(client: Queryable, id: unknown, expected: unknown) {
  const row = await lockedResource(client, id, expected);
  if (row.kind !== 'song') throw new ResourceError('invalid', ['kind']);
  await client.query(`insert into song (resource_id) values ($1) on conflict do nothing`, [row.id]);
  return row;
}

/**
 * Writes the lyrics and chords of one language over what it held, against the version the caller read.
 * `invalid` with the fields when the input fails its schema; with `kind` when the resource is not a song.
 * One `resource.set_lyrics` names the columns that changed.
 */
export async function setLyrics(
  client: Queryable,
  options: { id: string; expected: number; input: LyricsInput },
): Promise<Resource> {
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  const parsed = lyricsInput.safeParse(options.input);
  if (!parsed.success) throw new ResourceError('invalid', fieldsOf(parsed.error));
  const { locale, lyrics, chords } = parsed.data;
  if (lyrics === null) throw new ResourceError('invalid', ['lyrics']);
  const row = await lockedSong(client, options.id, options.expected);
  const [before] = rowsOf<{ lyrics: string; chords: string | null }>(
    await client.query(
      `select lyrics, chords from song_lyrics where resource_id = $1 and locale = $2 for update`,
      [row.id, locale],
    ),
  );
  await refused(async () => {
    await client.query(
      `insert into song_lyrics (resource_id, locale, lyrics, chords) values ($1, $2, $3, $4)
       on conflict (resource_id, locale) do update set lyrics = excluded.lyrics, chords = excluded.chords`,
      [row.id, locale, lyrics, chords],
    );
    await raiseVersion(client, row.id, row.version);
  });
  const fields: string[] = [];
  if (before === undefined) fields.push('locale');
  if (before?.lyrics !== lyrics) fields.push('lyrics');
  if ((before?.chords ?? null) !== chords) fields.push('chords');
  await recordChange(client, {
    action: 'resource.set_lyrics',
    entity: 'resource',
    entityId: row.id,
    fields,
  });
  return reread(client, row.id);
}

/**
 * Removes the lyrics of one language: `not_found` when there are none in it; `invalid` with `items` when a
 * published song would be left with no lyrics and no file or link (choice 4), which the deferred trigger
 * holds too and is checked before this returns. One `resource.remove_lyrics`.
 */
export async function removeLyrics(
  client: Queryable,
  options: { id: string; expected: number; locale: ResourceLocale },
): Promise<Resource> {
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  if (!isResourceLocale(options.locale)) throw new ResourceError('invalid', ['locale']);
  const row = await lockedSong(client, options.id, options.expected);
  const result = await client.query(
    `delete from song_lyrics where resource_id = $1 and locale = $2`,
    [row.id, options.locale],
  );
  if ((result as { rowCount: number | null }).rowCount !== 1) throw new ResourceError('not_found');
  await refused(async () => {
    await raiseVersion(client, row.id, row.version);
    await checkVisibleNow(client);
  });
  await recordChange(client, {
    action: 'resource.remove_lyrics',
    entity: 'resource',
    entityId: row.id,
    fields: ['locale', 'lyrics'],
  });
  return reread(client, row.id);
}

/**
 * Sets the video link, or clears it with an empty value, against the version the caller read. `invalid`
 * with `video` for an address that is not `https:` of another site. One `resource.set_video`.
 */
export async function setVideo(
  client: Queryable,
  options: { id: string; expected: number; video: string | undefined },
): Promise<Resource> {
  if (idOf(options.id) === null) throw new ResourceError('not_found');
  const parsed = videoInput.safeParse(options.video);
  if (!parsed.success) throw new ResourceError('invalid', ['video']);
  const row = await lockedSong(client, options.id, options.expected);
  const [before] = rowsOf<{ video_url: string | null }>(
    await client.query(`select video_url from song where resource_id = $1`, [row.id]),
  );
  await refused(async () => {
    await client.query(`update song set video_url = $2 where resource_id = $1`, [
      row.id,
      parsed.data,
    ]);
    await raiseVersion(client, row.id, row.version);
  });
  await recordChange(client, {
    action: 'resource.set_video',
    entity: 'resource',
    entityId: row.id,
    fields: (before?.video_url ?? null) === parsed.data ? [] : ['video_url'],
  });
  return reread(client, row.id);
}

/**
 * Sets the song's audio, `asset` an audio file of the media library that is ready, or clears it with
 * `null`; then deletes the file it replaced when no row names it any longer (a failure there is logged, not
 * thrown). `invalid` with `audio` for an asset that is not audio, `not_ready` for one not ready. The audio is
 * never made public. One `resource.set_audio`.
 */
export async function setAudio(
  options: Base & { asset: string | null },
): Promise<{ resource: Resource; deleted: string[] }> {
  const { client, stores, context, expected } = options;
  const asset = options.asset === null ? null : idOf(options.asset);
  if (options.asset !== null && asset === null) throw new ResourceError('invalid', ['audio']);
  const id = await begin(client, options.id, expected);

  const marked = await refused(() =>
    withContext(client, context, async (inner) => {
      const row = await lockedSong(inner, id, expected);
      if (asset !== null) {
        const file = await getAsset(inner, asset);
        if (file?.kind !== 'audio') throw new ResourceError('invalid', ['audio']);
        if (file.state !== 'ready') throw new ResourceError('not_ready', ['audio']);
      }
      const [before] = rowsOf<{ audio_asset_id: string | null }>(
        await inner.query(`select audio_asset_id from song where resource_id = $1 for update`, [
          row.id,
        ]),
      );
      const replaced = before?.audio_asset_id ?? null;
      await inner.query(`update song set audio_asset_id = $2 where resource_id = $1`, [
        row.id,
        asset,
      ]);
      await raiseVersion(inner, row.id, row.version);
      await recordChange(inner, {
        action: 'resource.set_audio',
        entity: 'resource',
        entityId: row.id,
        fields: replaced === asset ? [] : ['audio_asset_id'],
      });
      return {
        resource: await reread(inner, row.id),
        replaced: replaced !== null && replaced !== asset ? replaced : null,
      };
    }),
  );
  const deleted =
    marked.replaced === null
      ? []
      : await deleteUnnamed(client, stores, [marked.replaced], logOf(options.log));
  return { resource: marked.resource, deleted };
}
