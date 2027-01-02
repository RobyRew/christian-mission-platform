/**
 * The space on the disk of the server (docs/slices/P1-22.md, section 3.9, repair 29; docs/slices/P1-23.md, section 5):
 * measured from the folder the files of the platform stand in, which is on the disk that uploads fill. A folder that is
 * not named, or a disk that does not answer in time, is not measured, and the page says so.
 */
import { statfs } from 'node:fs/promises';

import type { Environment } from '@platform/core/settings';
import { readPrivateDir } from '@platform/media/settings';

export interface Disk {
  /** Bytes the platform may use, those in use among them. */
  size: number;
  used: number;
  free: number;
}

/** What is read of a file system, as `statfs` of Node gives it. */
export interface FileSystem {
  bsize: number;
  blocks: number;
  bfree: number;
  bavail: number;
}

/** How long the page waits for the disk: a store on a network may not answer at all. */
const WAIT_MS = 2000;

/** The disk under the private files, or nothing when it cannot be measured. */
export async function readDisk(
  env: Environment = process.env,
  read: (folder: string) => Promise<FileSystem> = statfs,
): Promise<Disk | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, WAIT_MS, undefined);
  });
  try {
    const found = await Promise.race([read(readPrivateDir(env)), late]);
    if (found === undefined) return undefined;
    // As `df` counts: the blocks kept for the system's administrator are neither used nor free to the platform.
    const used = (found.blocks - found.bfree) * found.bsize;
    const free = found.bavail * found.bsize;
    const size = used + free;
    return Number.isFinite(size) && size > 0 ? { size, used, free } : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** The share of the disk in use, of 1. */
export function usedShare(disk: Disk): number {
  return disk.used / disk.size;
}
