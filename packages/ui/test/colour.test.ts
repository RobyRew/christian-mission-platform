import { describe, expect, test } from 'vitest';

import {
  contrastRatio,
  luminance,
  mixOklab,
  over,
  parseColour,
  toHex,
  withAlpha,
} from '../scripts/lib/colour.ts';

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const BLACK = { r: 0, g: 0, b: 0, a: 1 };

describe('parseColour', () => {
  test.each([
    ['#fff', WHITE],
    ['#FFFFFF', WHITE],
    ['#1d1d1f', { r: 29, g: 29, b: 31, a: 1 }],
    ['rgb(0 0 0)', BLACK],
    ['rgb(0 0 0 / .045)', { r: 0, g: 0, b: 0, a: 0.045 }],
    ['rgb(255 255 255 / 0.96)', { r: 255, g: 255, b: 255, a: 0.96 }],
    ['251 248 243', { r: 251, g: 248, b: 243, a: 1 }],
    ['  #000  ', BLACK],
  ])('reads %s', (text, colour) => {
    expect(parseColour(text)).toEqual(colour);
  });

  test.each([
    'red',
    'hsl(0 100% 50%)',
    '#12',
    '#12345',
    'rgb(300 0 0)',
    'rgb(0 0 0 / 2)',
    'rgb(0, 0, 0)',
    'var(--ink)',
    '',
  ])('refuses %s', (text) => {
    expect(() => parseColour(text)).toThrow('not a colour this check can read');
  });
});

describe('over', () => {
  test('lays a translucent colour over an opaque one in sRGB', () => {
    expect(toHex(over(withAlpha(BLACK, 0.5), WHITE))).toBe('#808080');
  });

  test('gives the two separators of the theme: ink at 14% and at 8% over the canvas', () => {
    const ink = parseColour('#1d1d1f');
    const canvas = parseColour('#fbf8f3');
    expect(toHex(over(withAlpha(ink, 0.14), canvas))).toBe('#dcd9d5');
    expect(toHex(over(withAlpha(ink, 0.08), canvas))).toBe('#e9e6e2');
  });

  test('returns the top colour when it is opaque, and the bottom one when it is clear', () => {
    expect(over(parseColour('#f8981d'), WHITE)).toEqual(parseColour('#f8981d'));
    expect(over(withAlpha(BLACK, 0), WHITE)).toEqual(WHITE);
  });
});

describe('contrastRatio', () => {
  test('is 21 between black and white and 1 between a colour and itself', () => {
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 5);
    expect(contrastRatio(WHITE, WHITE)).toBe(1);
  });

  test('gives the known ratio of a mid grey on white', () => {
    expect(contrastRatio(parseColour('#767676'), WHITE)).toBeCloseTo(4.54, 2);
    expect(contrastRatio(parseColour('#777777'), WHITE)).toBeCloseTo(4.48, 2);
  });

  test("gives the ratios measured for the organisation's orange", () => {
    const orange = parseColour('#f8981d');
    expect(contrastRatio(WHITE, orange)).toBeCloseTo(2.21, 2);
    expect(contrastRatio(parseColour('#1d1d1f'), orange)).toBeCloseTo(7.61, 2);
  });
});

describe('luminance', () => {
  test('runs from 0 for black to 1 for white', () => {
    expect(luminance(BLACK)).toBe(0);
    expect(luminance(WHITE)).toBeCloseTo(1, 10);
  });
});

describe('mixOklab', () => {
  test('returns either colour at the ends', () => {
    const orange = parseColour('#f8981d');
    expect(toHex(mixOklab(orange, BLACK, 1))).toBe('#f8981d');
    expect(toHex(mixOklab(orange, BLACK, 0))).toBe('#000000');
  });

  test('puts the middle of black and white at the perceptual mid grey', () => {
    expect(toHex(mixOklab(BLACK, WHITE, 0.5))).toBe('#636363');
  });

  test('darkens a fill when ink is mixed in', () => {
    const orange = parseColour('#f8981d');
    const hovered = mixOklab(orange, parseColour('#1d1d1f'), 0.88);
    expect(luminance(hovered)).toBeLessThan(luminance(orange));
    expect(luminance(hovered)).toBeGreaterThan(0.25);
  });
});

describe('toHex', () => {
  test('rounds each channel and pads it to two digits', () => {
    expect(toHex({ r: 0, g: 9.5, b: 254.6, a: 1 })).toBe('#000aff');
  });
});
