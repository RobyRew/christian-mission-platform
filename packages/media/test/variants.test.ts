import { createHash } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import { publicName, VARIANT_FORMATS, VARIANT_WIDTHS, variantWidths } from '../src/variants.ts';

describe('the ladder', () => {
  test('holds the six widths and the two formats', () => {
    expect([...VARIANT_WIDTHS]).toEqual([320, 640, 960, 1290, 1920, 2560]);
    expect([...VARIANT_FORMATS]).toEqual(['avif', 'webp']);
  });
});

describe('variantWidths', () => {
  test.each([
    [4000, [320, 640, 960, 1290, 1920, 2560]],
    [2560, [320, 640, 960, 1290, 1920, 2560]],
    [2559, [320, 640, 960, 1290, 1920]],
    [1000, [320, 640, 960]],
    [960, [320, 640, 960]],
    [640, [320, 640]],
    [320, [320]],
    [319, [319]],
    [200, [200]],
    [1, [1]],
  ])('gives %i the widths %j', (source, widths) => {
    expect(variantWidths(source)).toEqual(widths);
  });

  test('gives no width above the source and ascending widths', () => {
    for (const source of [1, 100, 319, 320, 321, 639, 700, 1289, 1290, 2000, 2561, 8000]) {
      const widths = variantWidths(source);

      expect(Math.max(...widths)).toBeLessThanOrEqual(source);
      expect(widths).toEqual([...widths].sort((a, b) => a - b));
    }
  });

  test.each([0, -1, 10.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'throws a RangeError for %s',
    (source) => {
      expect(() => variantWidths(source)).toThrow(RangeError);
    },
  );
});

describe('publicName', () => {
  const bytes = Uint8Array.from([1, 2, 3, 4, 5]);

  test('is 32 hexadecimal characters, a dot and the extension', () => {
    expect(publicName(bytes, 'avif')).toMatch(/^[0-9a-f]{32}\.avif$/);
    expect(publicName(bytes, 'pdf')).toMatch(/^[0-9a-f]{32}\.pdf$/);
  });

  test('starts with the SHA-256 of the bytes', () => {
    const digest = createHash('sha256').update(bytes).digest('hex');

    expect(publicName(bytes, 'webp')).toBe(`${digest.slice(0, 32)}.webp`);
  });

  test('gives equal names for equal bytes and another name for one changed byte', () => {
    const copy = Uint8Array.from(bytes);
    const changed = Uint8Array.from([1, 2, 3, 4, 6]);

    expect(publicName(copy, 'avif')).toBe(publicName(bytes, 'avif'));
    expect(publicName(changed, 'avif')).not.toBe(publicName(bytes, 'avif'));
  });

  test('names a Buffer as it names the same bytes in a Uint8Array', () => {
    expect(publicName(Buffer.from(bytes), 'avif')).toBe(publicName(bytes, 'avif'));
  });
});
