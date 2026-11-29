/**
 * The public file store of the first instance of the site under test (see playwright.config.ts). It holds
 * one published copy, written by the store itself before the first test runs.
 */
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { directoryStore } from '@platform/media/store';
import { publicName } from '@platform/media/variants';

/** Where the store is: outside the repository, and the same place for every process of a run. */
export const PUBLIC_DIR = join(tmpdir(), 'mission-platform-e2e', 'files-public');

/** A picture made for these tests: four pixels of one invented colour, as a lossless WebP. */
const BYTES = Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQraKUsf+BiOh/AAA=', 'base64');

/** The published copy the store holds, under the name the media library gives its bytes. */
export const PUBLIC_FILE = {
  name: publicName(BYTES, 'webp'),
  bytes: BYTES,
  contentType: 'image/webp',
  /** Its width and its height, in pixels. */
  side: 2,
} as const;

/**
 * Run once by the test runner before the first test. The route reads the store at each request, so it does
 * not matter whether the servers start before this or after it. A second run writes the same file again.
 */
export default async function writePublicStore(): Promise<void> {
  await mkdir(PUBLIC_DIR, { recursive: true, mode: 0o700 });
  await directoryStore(PUBLIC_DIR).put(
    PUBLIC_FILE.name,
    PUBLIC_FILE.bytes,
    PUBLIC_FILE.contentType,
  );
}
