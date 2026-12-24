/**
 * The copy of a photograph that is given to a service outside this server (docs/slices/P3-02.md): what of the
 * original it keeps, and what it leaves behind.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import sharp from 'sharp';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { originalKey } from '../src/assets.ts';
import type { MediaContentType } from '../src/kinds.ts';
import { jpegCopy } from '../src/process.ts';
import { type BlobStore, directoryStore } from '../src/store.ts';
import { brokenPng, orientedJpeg, plainPdf, pngHeaderOnly } from './support/images.ts';

const ID = '5eed00ff-0000-4000-8000-000000000001';

let root: string;
let store: BlobStore;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'media-copy-'));
  store = directoryStore(root);
});
afterEach(() => rm(root, { recursive: true, force: true }));

async function copyOf(
  bytes: Buffer,
  contentType: MediaContentType,
  side: number,
): Promise<Buffer | null> {
  await store.put(originalKey(ID), bytes, contentType);
  return jpegCopy(store, { id: ID, contentType }, side);
}

test('it stands upright, fits the side asked, and has no metadata', async () => {
  const original = await orientedJpeg();
  const before = await sharp(original).metadata();
  expect([before.exif, before.xmp].every((block) => block !== undefined)).toBe(true);

  const copy = await copyOf(original, 'image/jpeg', 800);
  const after = await sharp(copy ?? Buffer.alloc(0)).metadata();
  expect(after).toMatchObject({ format: 'jpeg', width: 600, height: 800 });
  expect([after.exif, after.xmp, after.iptc, after.orientation]).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});

test('a small picture is not made larger, and what was transparent is white', async () => {
  const clear = await sharp({
    create: { width: 40, height: 30, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();
  const copy = await copyOf(clear, 'image/png', 1600);
  const { data, info } = await sharp(copy ?? Buffer.alloc(0))
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([40, 30]);
  expect(Math.min(...data)).toBeGreaterThan(250);
});

test.each([
  ['a broken picture', brokenPng, 'image/png'],
  ['a picture larger than the pipeline takes', () => pngHeaderOnly(30_000, 30_000), 'image/png'],
  ['a PDF', plainPdf, 'application/pdf'],
] as const)('%s gives no copy', async (_name, bytes, contentType) => {
  expect(await copyOf(bytes(), contentType, 1600)).toBeNull();
});

test('a file that is not in the store gives no copy', async () => {
  expect(await jpegCopy(store, { id: ID, contentType: 'image/jpeg' }, 1600)).toBeNull();
});
