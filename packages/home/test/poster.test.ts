// Acceptance test 7 of docs/slices/P1-06.md: the phone source of the hero picture holds the poster budget by
// construction (decisions 15 and 22). The sizes below are recorded values, not files: no image is read.
import { describe, expect, test } from 'vitest';

import type { PublicImage, PublicVariant } from '@platform/content/public';

import { PHONE_MEDIA, PHONE_POSTER_MAX_BYTES, phoneSources, preloadOf } from '../src/poster.ts';

function variant(
  format: PublicVariant['format'],
  width: number,
  bytes: number | null,
): PublicVariant {
  return {
    format,
    width,
    height: Math.round((width * 2) / 3),
    name: `${'a'.repeat(31)}${String(width % 10)}-${String(width)}.${format}`,
    bytes,
  };
}

/** Recorded sizes of a generated picture's copies, listed out of order on purpose. */
const IMAGE: PublicImage = {
  id: '00000000-0000-4000-8000-0000000000aa',
  width: 2400,
  height: 1600,
  variants: [
    variant('avif', 1290, 151_200),
    variant('webp', 480, 31_000),
    variant('avif', 828, 88_400),
    variant('avif', 480, 36_900),
    variant('webp', 828, 79_000),
    variant('avif', 640, 120_000),
    variant('avif', 1080, 120_001),
    variant('avif', 750, null),
  ],
};

const src = (name: string) => `/files/${name}`;

describe('acceptance 7: phoneSources', () => {
  test('the budget is 120 000 bytes', () => {
    expect(PHONE_POSTER_MAX_BYTES).toBe(120_000);
  });

  test('keeps the AVIF variants of at most 120 000 bytes, ascending', () => {
    const kept = phoneSources(IMAGE);
    expect(kept.map((one) => one.width)).toEqual([480, 640, 828]);
    expect(kept.every((one) => one.format === 'avif')).toBe(true);
    expect(kept.every((one) => (one.bytes ?? Infinity) <= PHONE_POSTER_MAX_BYTES)).toBe(true);
  });

  test('keeps a variant of exactly the budget and refuses one byte more', () => {
    const widths = phoneSources(IMAGE).map((one) => one.width);
    expect(widths).toContain(640);
    expect(widths).not.toContain(1080);
  });

  test('passes over a variant whose size is not recorded', () => {
    expect(phoneSources(IMAGE).map((one) => one.width)).not.toContain(750);
  });

  test('gives an empty list for an image with no AVIF variant within the budget', () => {
    const heavy: PublicImage = {
      ...IMAGE,
      variants: [variant('avif', 1290, 200_000), variant('webp', 480, 20_000)],
    };
    expect(phoneSources(heavy)).toEqual([]);
    expect(phoneSources({ ...IMAGE, variants: [] })).toEqual([]);
  });

  test('leaves the image as it was', () => {
    const before = structuredClone(IMAGE);
    phoneSources(IMAGE);
    expect(IMAGE).toEqual(before);
  });
});

describe('acceptance 7: preloadOf', () => {
  test('lists the phone sources, and only those, in the srcset with their widths', () => {
    const preload = preloadOf(IMAGE, src);
    expect(preload).not.toBeNull();
    const entries = (preload?.imagesrcset ?? '').split(',').map((entry) => entry.trim());
    expect(entries).toEqual(
      phoneSources(IMAGE).map((one) => `${src(one.name)} ${String(one.width)}w`),
    );
    expect(preload?.imagesizes.trim().length ?? 0).toBeGreaterThan(0);
  });

  test("carries the phone source's media query, so a wide screen fetches no copy it never draws", () => {
    expect(preloadOf(IMAGE, src)?.media).toBe(PHONE_MEDIA);
  });

  test('names no copy above the budget and no WebP copy', () => {
    const srcset = preloadOf(IMAGE, src)?.imagesrcset ?? '';
    expect(srcset).not.toContain('1290.avif');
    expect(srcset).not.toContain('1080.avif');
    expect(srcset).not.toContain('.webp');
  });

  test('gives no preload for an image with no phone source', () => {
    const heavy: PublicImage = { ...IMAGE, variants: [variant('avif', 1290, 200_000)] };
    expect(preloadOf(heavy, src)).toBeNull();
    expect(preloadOf({ ...IMAGE, variants: [] }, src)).toBeNull();
  });
});
