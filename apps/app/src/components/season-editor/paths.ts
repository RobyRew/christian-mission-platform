/**
 * The addresses of the season editor (docs/slices/P1-01.md, part 2, the route table and ruling 24). Each is
 * drawn through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`.
 */

export const SEASONS_PATH = '/admin/seasons';
export const NEW_SEASON_PATH = '/admin/seasons/new';
export const REGIONS_PATH = '/admin/regions';

export function seasonPath(id: string): string {
  return `${SEASONS_PATH}/${id}`;
}

export function statePath(id: string): string {
  return `${seasonPath(id)}/state`;
}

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
