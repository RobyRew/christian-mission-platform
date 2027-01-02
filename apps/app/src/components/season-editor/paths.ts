/**
 * The addresses of the season editor (docs/slices/P1-01.md, part 2, the route table and ruling 24). Each is
 * drawn through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`.
 */

/**
 * The settings of the season in hand and their sections (docs/slices/P1-23.md, section 4). Another season than the one
 * that stands anyway is said in `?season=`. The posts go to the season's own addresses below, which lead back here.
 */
export const SETTINGS_PATH = '/season';
export const WEBSITE_PATH = '/season/website';
export const FORM_PATH = '/season/form';
export const KNOWS_PATH = '/season/teams';
export const STATE_PATH = '/season/state';
export const THANKS_PATH = '/season/thanks';

export const SEASONS_PATH = '/admin/seasons';
/** The page whose guard is that of the season the website shows: `seasons.manage` for the organisation. */
export const NEW_SEASON_PATH = '/admin/seasons/new';
/** The regions, in the section of Settings they share with the churches (docs/slices/P1-23.md, section 5). */
export const REGIONS_PATH = '/settings/churches';
/** Where a region is posted, and the address the page of the regions had, which leads on. */
export const REGIONS_POST = '/admin/regions';

/** Where the posts of a season's settings go, and the address their page had, which leads on. */
export function seasonPath(id: string): string {
  return `${SEASONS_PATH}/${id}`;
}

export function statePath(id: string): string {
  return `${seasonPath(id)}/state`;
}

/** Where the clone of a season is posted; its form stands on the page of a new season (`?from=`). */
export function clonePath(id: string): string {
  return `${seasonPath(id)}/clone`;
}

/** The parameter of the page of a new season that names the one it is cloned from. */
export const FROM_PARAMETER = 'from';

export function featurePath(id: string): string {
  return `${seasonPath(id)}/feature`;
}

export function heroPath(id: string): string {
  return `${seasonPath(id)}/hero`;
}

/** The private preview of one of the season's hero's variants (the other builder's route). */
export function heroFilePath(id: string, asset: string, width: number, format: string): string {
  return `${seasonPath(id)}/files/${asset}/${String(width)}.${format}`;
}
