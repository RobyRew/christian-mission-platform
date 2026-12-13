/**
 * What the page of the set lists reads (docs/slices/P2-05.md, choice 6), inside the page's transaction under
 * `content.manage`: every season with the size of its list, the season shown with its list, and the songs
 * that can be put in it.
 */
import type { Queryable } from '@platform/db/context';
import {
  getSetlist,
  type SetlistEntry,
  type SetlistSeason,
  setlistSeasons,
  type SetlistSong,
  setlistSongs,
} from '@platform/resources/setlist';

export interface SetlistPage {
  seasons: SetlistSeason[];
  /** The season shown: the one the address names, else the first that is not archived, else the first. */
  season: SetlistSeason | undefined;
  list: SetlistEntry[];
  /** The songs not in the list yet. */
  songs: SetlistSong[];
  /** How many songs there are, in the list or not. */
  songCount: number;
}

export async function loadSetlists(client: Queryable, asked: string | null): Promise<SetlistPage> {
  const seasons = await setlistSeasons(client);
  const season =
    seasons.find((candidate) => candidate.id === asked) ??
    seasons.find((candidate) => candidate.state !== 'archived') ??
    seasons[0];
  if (season === undefined) return { seasons, season, list: [], songs: [], songCount: 0 };
  const list = await getSetlist(client, season.id);
  const all = await setlistSongs(client);
  const songs = all.filter((song) => !list.some((entry) => entry.resource === song.resource));
  return { seasons, season, list, songs, songCount: all.length };
}
