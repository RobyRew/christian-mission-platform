/**
 * The addresses of the data lifecycle (docs/slices/P4-02.md, "Routes and guards").
 */
export const LIFECYCLE_PATH = '/admin/lifecycle';

/** One request about a person's data, as staff handle it. */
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

/** The deletion of one season's personal data (docs/slices/P4-06.md). */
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
