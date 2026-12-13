/**
 * What a song's page reads (docs/slices/P2-05.md), inside the page's transaction under `content.manage`: the
 * resource, and its song's lyrics, recording and video link.
 */
import type { Queryable } from '@platform/db/context';
import { getSong, type Song } from '@platform/resources/song';
import { getResource, type Resource } from '@platform/resources/store';

export interface SongPage {
  resource: Resource;
  /** Empty for a resource of another kind, which has no song. */
  song: Song;
}

/** The resource `id` with its song, or `null` when there is no such resource. */
export async function loadSong(client: Queryable, id: string): Promise<SongPage | null> {
  const resource = await getResource(client, id);
  if (resource === null) return null;
  const song = await getSong(client, resource.id);
  return { resource, song: song ?? { audio: null, video: null, lyrics: [] } };
}
