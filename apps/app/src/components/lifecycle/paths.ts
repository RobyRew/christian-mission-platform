/**
 * The addresses of the data lifecycle (docs/slices/P4-02.md, "Routes and guards"). It is read under Settings
 * (docs/slices/P1-23.md, section 4); what it posts goes to the addresses it had, which lead on when they are read.
 */
import { withQuery } from '../staff/paths.ts';

export const DATA_PLACE = '/settings/data';

/** Where the periods are posted. */
export const LIFECYCLE_PATH = '/admin/lifecycle';

/** The place, with one request open in its list. */
export function dataAddress(url: URL, extra: Record<string, string> = {}): string {
  return withQuery(DATA_PLACE, url, extra);
}

export function requestAddress(
  url: URL,
  request: string,
  extra: Record<string, string> = {},
): string {
  return `${dataAddress(url, { request, ...extra })}#request-${encodeURIComponent(request)}`;
}

/** One season's personal data: what goes, what stays, and the question before it goes. */
export function seasonDataPath(season: string): string {
  return `${DATA_PLACE}/seasons/${encodeURIComponent(season)}`;
}

/** Where the export of one request is made, and where it is marked done. */
export function requestPath(request: string): string {
  return `/admin/requests/${encodeURIComponent(request)}`;
}

/** The file of the newest export that answers a request. */
export function requestExportPath(request: string): string {
  return `${requestPath(request)}/export`;
}

/** The erasure of a person; the request it answers goes in the parameter `request` (`withQuery`). */
export function erasePath(person: string): string {
  return `/admin/people/${encodeURIComponent(person)}/erase`;
}

/** Where the export of a season is made and its deletion decided (docs/slices/P4-06.md). */
export function seasonErasePath(season: string): string {
  return `${LIFECYCLE_PATH}/seasons/${encodeURIComponent(season)}`;
}

/** The file of the newest export of a season still kept. */
export function seasonExportPath(season: string): string {
  return `${seasonErasePath(season)}/export`;
}

/** A person's own export, from the portal. */
export function ownExportPath(id: string): string {
  return `/account/data/${encodeURIComponent(id)}`;
}
