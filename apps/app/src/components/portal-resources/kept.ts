/**
 * What a device keeps of a material (docs/slices/P2-05.md, choice 8; docs/slices/P1-22.md, 3.13): the page of it that is
 * read without a connection, its recording and its PDFs, each at the address that names its content. Only one the office
 * marked for phones is kept at all, and a link and a video never are. The list a device reads names these addresses
 * (pages/portal/resources/offline.astro), and a page says that a material is saved only when the device holds every one
 * of them (./saved.ts).
 */
import type { PortalResource } from '@platform/resources/portal';

import { offlineCopyPath, portalAudioPath, portalFilePath } from './paths.ts';

/** The addresses kept of a material, its page first; none of one that is not for phones. */
export function keptAddresses(
  resource: Pick<PortalResource, 'id' | 'version' | 'offline' | 'song' | 'items'>,
): string[] {
  const { id, version, offline, song, items } = resource;
  if (!offline) return [];
  return [
    offlineCopyPath(id, version),
    ...(song?.audio ? [portalAudioPath(id, song.audio)] : []),
    ...items.flatMap((item) =>
      item.type === 'pdf' ? [portalFilePath(id, item.locale, item.asset)] : [],
    ),
  ];
}
