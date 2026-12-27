/**
 * The addresses of the portal's resources (docs/slices/P2-05.md, "Routes and guards"). A file, an audio and a
 * kept copy carry `?v=` with what names their content (the asset, the resource's version): the route reads
 * none of it, and the service worker keeps each under its own address, so a changed file is a new address
 * and the old one is let go.
 */
import type { ResourceLocale } from '@platform/resources/input';

export const PORTAL_RESOURCES_PATH = '/portal/resources';

/** The place itself (docs/slices/P1-23.md, section 4), at one address for whoever reads and whoever changes them. */
export const MATERIALS_PATH = '/materials';

/** The page of one material. */
export function materialPath(id: string): string {
  return `${MATERIALS_PATH}/${id}`;
}

/** The list of what a device keeps for reading offline, which names no one. */
export const OFFLINE_INDEX_PATH = '/portal/resources/offline';

export function portalResourcePath(id: string): string {
  return `${PORTAL_RESOURCES_PATH}/${id}`;
}

/** The copy of a resource a device keeps, which names no one. */
export function offlineCopyPath(id: string, version: number): string {
  return `${portalResourcePath(id)}/offline?v=${String(version)}`;
}

/** The PDF of a resource in one language, from the private store. */
export function portalFilePath(id: string, locale: ResourceLocale, asset: string): string {
  return `${portalResourcePath(id)}/files/${locale}?v=${asset}`;
}

/** A song's audio, from the private store. */
export function portalAudioPath(id: string, asset: string): string {
  return `${portalResourcePath(id)}/audio?v=${asset}`;
}
