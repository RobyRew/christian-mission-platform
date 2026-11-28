import sharp from 'sharp';
import { describe, expect, test } from 'vitest';

import { hasGps, hasModel, hasOrientation } from './exif.ts';
import {
  animatedWebp,
  brokenPng,
  orientedJpeg,
  plainPdf,
  plainPng,
  pngHeaderOnly,
  XMP_CREATOR,
} from './images.ts';

describe('the test images', () => {
  test('the oriented JPEG is 1600 x 1200 with orientation 6, a GPS position, a camera model and XMP', async () => {
    const metadata = await sharp(await orientedJpeg()).metadata();

    expect(metadata.format).toBe('jpeg');
    expect([metadata.width, metadata.height]).toEqual([1600, 1200]);
    expect(metadata.orientation).toBe(6);
    expect(metadata.exif).toBeDefined();
    expect(hasGps(metadata.exif ?? Buffer.alloc(0))).toBe(true);
    expect(hasModel(metadata.exif ?? Buffer.alloc(0))).toBe(true);
    expect(hasOrientation(metadata.exif ?? Buffer.alloc(0))).toBe(true);
    expect(metadata.xmp?.toString('utf8')).toContain(XMP_CREATOR);
  });

  test('the animated WebP has two frames', async () => {
    const metadata = await sharp(await animatedWebp(), { animated: true }).metadata();

    expect(metadata.format).toBe('webp');
    expect(metadata.pages).toBe(2);
  });

  test('the plain PNG has the size asked for', async () => {
    const small = await sharp(await plainPng()).metadata();
    const sized = await sharp(await plainPng(80, 60)).metadata();

    expect([small.format, small.width, small.height]).toEqual(['png', 30, 20]);
    expect([sized.width, sized.height]).toEqual([80, 60]);
  });

  test('the plain PDF starts with %PDF-', () => {
    expect(plainPdf().subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  test('the broken PNG starts like a PNG and does not decode', async () => {
    const bytes = brokenPng();

    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await expect(sharp(bytes).raw().toBuffer()).rejects.toThrow();
  });

  test('the header-only PNG declares its size in under 1 KiB', async () => {
    const bytes = pngHeaderOnly(10_000, 10_000);

    expect(bytes.length).toBeLessThan(1024);
    const metadata = await sharp(bytes, { limitInputPixels: false }).metadata();
    expect([metadata.width, metadata.height]).toEqual([10_000, 10_000]);
  });
});
