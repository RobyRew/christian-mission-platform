import { describe, expect, test } from 'vitest';

import { type Box, CLOSEST, coveringCopy, cropFor, type Size, webpCopies } from '../src/crop.ts';

// docs/slices/P1-21.md, "The photograph": which copy a picture is drawn from, and which part of it.

const FRAME: Box = { left: 32, top: 32, width: 1016, height: 1000 };
/** The upper part of the frame, above the words. */
const ABOVE: Box = { left: 32, top: 32, width: 1016, height: 500 };

/** Where a point of the photograph comes to in the picture. */
function placed(crop: Box, focus: { x: number; y: number }, frame: Box): { x: number; y: number } {
  return {
    x: frame.left + ((focus.x - crop.left) / crop.width) * frame.width,
    y: frame.top + ((focus.y - crop.top) / crop.height) * frame.height,
  };
}

describe('cropFor', () => {
  const PHOTOS: Size[] = [
    { width: 2560, height: 1707 },
    { width: 1920, height: 2560 },
    { width: 1000, height: 1000 },
    { width: 3000, height: 400 },
    { width: 320, height: 1200 },
    { width: 1, height: 1 },
  ];
  const CLEARS: Box[] = [
    FRAME,
    ABOVE,
    { left: 850, top: 32, width: 198, height: 1000 },
    { left: 32, top: 32, width: 1016, height: 60 },
  ];

  test('is whole pixels inside the photograph, in the proportion of the frame, wherever the point is', () => {
    for (const photo of PHOTOS) {
      for (const clear of CLEARS) {
        for (const [across, down] of [
          [0, 0],
          [1, 1],
          [0, 1],
          [1, 0],
          [0.5, 0.5],
          [0.3, 0.8],
        ] as const) {
          const focus = { x: across * photo.width, y: down * photo.height };
          const crop = cropFor({ photo, focus, frame: FRAME, clear });
          const said = JSON.stringify({ photo, clear, focus, crop });
          for (const value of Object.values(crop)) expect(Number.isInteger(value), said).toBe(true);
          expect(crop.left, said).toBeGreaterThanOrEqual(0);
          expect(crop.top, said).toBeGreaterThanOrEqual(0);
          expect(crop.width, said).toBeGreaterThanOrEqual(1);
          expect(crop.height, said).toBeGreaterThanOrEqual(1);
          expect(crop.left + crop.width, said).toBeLessThanOrEqual(photo.width);
          expect(crop.top + crop.height, said).toBeLessThanOrEqual(photo.height);
          // Within the rounding of a pixel on each side.
          const ratio = FRAME.width / FRAME.height;
          expect(Math.abs(crop.width - crop.height * ratio), said).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  test('puts the point in the middle of the clear part where the photograph reaches', () => {
    const photo = { width: 2560, height: 1707 };
    const focus = { x: 1400, y: 600 };
    const crop = cropFor({ photo, focus, frame: FRAME, clear: ABOVE });
    const point = placed(crop, focus, FRAME);
    expect(point.x).toBeCloseTo(ABOVE.left + ABOVE.width / 2, -1);
    expect(point.y).toBeGreaterThan(ABOVE.top);
    expect(point.y).toBeLessThan(ABOVE.top + ABOVE.height);
  });

  test('takes as much of the photograph as the frame has, when the point is well placed in it', () => {
    const photo = { width: 2560, height: 1707 };
    const crop = cropFor({ photo, focus: { x: 1280, y: 420 }, frame: FRAME, clear: ABOVE });
    expect(crop.height).toBe(1707);
  });

  test('comes closer, by CLOSEST at most, for a point that would be behind the words', () => {
    const photo = { width: 2560, height: 1707 };
    const focus = { x: 1280, y: 1100 };
    const crop = cropFor({ photo, focus, frame: FRAME, clear: ABOVE });
    expect(crop.height).toBeLessThan(1707);
    expect(crop.height).toBeGreaterThanOrEqual(Math.floor(1707 / CLOSEST));
    expect(placed(crop, focus, FRAME).y).toBeLessThan(ABOVE.top + ABOVE.height);
  });

  test('comes no closer where the photograph would look soft', () => {
    // As many pixels as the frame has, then half of them: nothing to come closer with.
    for (const [width, height, least] of [
      [1524, 1000, 800],
      [762, 500, 500],
    ] as const) {
      const focus = { x: width / 2, y: height * 0.7 };
      const crop = cropFor({ photo: { width, height }, focus, frame: FRAME, clear: ABOVE });
      expect(crop.height).toBeGreaterThanOrEqual(least);
    }
  });
});

describe('coveringCopy', () => {
  const copies = [2560, 320, 1290, 640, 1920, 960].map((width) => ({
    width,
    height: Math.round((width * 2) / 3),
  }));

  test('is the narrowest that covers the frame taken closest, else the widest there is', () => {
    expect(coveringCopy(copies, { width: 300, height: 200 })?.width).toBe(640);
    // 700 across taken closest asks for 1400: 1290 would be enlarged.
    expect(coveringCopy(copies, { width: 700, height: 300 })?.width).toBe(1920);
    // The height counts too.
    expect(coveringCopy(copies, { width: 300, height: 800 })?.width).toBe(2560);
    expect(coveringCopy(copies, { width: 4000, height: 4000 })?.width).toBe(2560);
    expect(coveringCopy([], { width: 10, height: 10 })).toBeNull();
  });
});

test('webpCopies are the copies the library reads quickest, and no other', () => {
  const variants = [
    { format: 'avif', width: 320, height: 200, bytes: 1 },
    { format: 'webp', width: 320, height: 200, bytes: 1 },
  ] as const;
  expect(webpCopies(variants)).toEqual([variants[1]]);
});
