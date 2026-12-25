/**
 * Where a record was opened from (docs/slices/P1-22.md, 3.1 and 3.3): `?from=today` says that what waits stands beside
 * it, and that the next one follows when it is answered.
 */
export const FROM = 'from';
export const FROM_TODAY = 'today';

export function isFromToday(url: URL): boolean {
  return url.searchParams.get(FROM) === FROM_TODAY;
}
