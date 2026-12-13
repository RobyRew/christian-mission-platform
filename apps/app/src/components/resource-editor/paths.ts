/**
 * The addresses of the administration of the resources (docs/slices/P1-08.md, the route table of "Access").
 * Each page is drawn through `withQuery` of ../staff/paths.ts, which keeps the page's `?lang=`.
 */

export const RESOURCES_PATH = '/admin/resources';
export const NEW_RESOURCE_PATH = '/admin/resources/new';

/** The page of a resource, and where each of its forms but the upload posts. */
export function resourcePath(id: string): string {
  return `${RESOURCES_PATH}/${id}`;
}

/** The upload of a PDF for one language (ruling 22). */
export function uploadPath(id: string): string {
  return `${resourcePath(id)}/upload`;
}

/** The private download of the PDF of an item (ruling 23). */
export function filePath(id: string, asset: string): string {
  return `${resourcePath(id)}/files/${asset}`;
}

/** A song's lyrics, chords, recording and video link (docs/slices/P2-05.md). */
export function songPath(id: string): string {
  return `${resourcePath(id)}/song`;
}

/** A song's recording: its upload, and the staff's private listening. */
export function audioPath(id: string): string {
  return `${resourcePath(id)}/audio`;
}

/** The set lists of the seasons. */
export const SETLISTS_PATH = '/admin/resources/setlists';
