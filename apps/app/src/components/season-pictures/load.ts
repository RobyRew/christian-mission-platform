/**
 * What the part "Pictures to share" reads (docs/slices/P1-21.md, "The staff's part"), in a transaction under
 * `seasons.manage`. Closed, it reads counts alone. Open, it reads the photographs chosen and those that may be,
 * which is recorded as a read since they show people, and the pictures drawn in the panel's language.
 */
import type { SeasonState } from '@platform/core/season/states';
import type { Queryable } from '@platform/db/context';
import type { Locale } from '@platform/i18n';
import { PHOTOS_MAX } from '@platform/season/pictures/formats';
import {
  countSeasonPictures,
  type PhotoCandidate,
  type PictureCounts,
  readSeasonPhotos,
  type SeasonPhoto,
} from '@platform/season/pictures/photos';
import {
  linkPicture,
  type PublicPicture,
  readPublicPictures,
} from '@platform/season/pictures/public';

import { OLDER_PARAMETER, PICTURES_PART } from './paths.ts';

/** How many candidates the part shows at once. */
export const CANDIDATES_SHOWN = 24;

/** The furthest page of candidates an address may ask for: beyond it, the newest. */
const OLDER_MOST = 100 * CANDIDATES_SHOWN;

export interface OpenPictures {
  chosen: readonly SeasonPhoto[];
  candidates: readonly PhotoCandidate[];
  /** How many newer candidates were passed over. */
  skipped: number;
  /** Whether there are older ones than those shown. */
  older: boolean;
  /** The pictures a visitor can see, in the panel's language: the link's first. */
  drawn: readonly PublicPicture[];
}

export interface SeasonPictures {
  counts: PictureCounts;
  /** What the open part draws, or null while it is closed. */
  open: OpenPictures | null;
}

/** Whether the address asks for the part: `?open=pictures`. */
export function asksForPictures(url: URL): boolean {
  return url.searchParams.get('open') === PICTURES_PART;
}

/** The candidates passed over, as the address says it: whole pages alone. */
export function skippedOf(url: URL): number {
  const given = url.searchParams.get(OLDER_PARAMETER) ?? '';
  const skipped = /^[1-9][0-9]{0,4}$/.test(given) ? Number(given) : 0;
  return skipped % CANDIDATES_SHOWN === 0 && skipped <= OLDER_MOST ? skipped : 0;
}

/** The pictures of `season` in `locale`, one link picture before the others in the order they are read. */
function drawnOf(
  pictures: readonly PublicPicture[],
  season: string,
  locale: Locale,
): PublicPicture[] {
  const own = pictures.filter(
    (picture) => picture.season === season && picture.language === locale,
  );
  // Two of a language stand together while a new one is drawn: the newest is the one people get.
  const link = linkPicture(own, { season, language: locale });
  return [...(link === null ? [] : [link]), ...own.filter((picture) => picture.format !== 'link')];
}

/**
 * What the part draws, or null for an archived season, which has none: it does not come back to the home page, so its
 * pictures are not drawn again, and the part asked for a photograph and promised them.
 */
export async function loadSeasonPictures(
  client: Queryable,
  options: { season: { id: string; state: SeasonState }; url: URL; locale: Locale },
): Promise<SeasonPictures | null> {
  const { url, locale } = options;
  if (options.season.state === 'archived') return null;
  const season = options.season.id;
  const counts = await countSeasonPictures(client, season);
  if (!asksForPictures(url)) return { counts, open: null };
  const skipped = skippedOf(url);
  const { chosen, candidates } = await readSeasonPhotos(client, season, {
    // One more than is shown says whether there are older ones. With three chosen the part lists no others, so none
    // is read: the record of the read counted photographs nobody was shown.
    most: counts.chosen >= PHOTOS_MAX ? 0 : CANDIDATES_SHOWN + 1,
    skip: skipped,
  });
  const drawn = drawnOf(await readPublicPictures(client), season, locale);
  return {
    counts,
    open: {
      chosen,
      candidates: candidates.slice(0, CANDIDATES_SHOWN),
      skipped,
      older: candidates.length > CANDIDATES_SHOWN,
      drawn,
    },
  };
}
