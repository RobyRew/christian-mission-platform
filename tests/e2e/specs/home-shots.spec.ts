import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from '../support/fixtures.ts';
import {
  HOME_CAPTURES,
  HOME_STATES,
  nextScrollStop,
  parseHomeArguments,
  pinPositions,
} from '../tools/home-shots.ts';
import { REVIEW_SIZES } from '../tools/screenshots.ts';

// The pure parts of the home page's capture command (tools/home-shots.ts; docs/slices/P1-06.md,
// decision 24 and rulings 6 and 26): its arguments, the set of captures, the steps of its scroll through
// a page, and the choice of the story's pin positions. No page and no database is opened here.

const REPOSITORY = fileURLToPath(new URL('../../../', import.meta.url));

test.describe('the arguments of the home capture', () => {
  test('take a directory outside the repository', () => {
    const out = join(tmpdir(), 'home-shots-out');
    expect(parseHomeArguments(['--out', out])).toEqual({ out });
  });

  test('refuse no directory, a flag for a directory, another argument, or a place inside the repository', () => {
    const out = join(tmpdir(), 'home-shots-out');
    expect(parseHomeArguments([])).toBeNull();
    expect(parseHomeArguments(['--out'])).toBeNull();
    expect(parseHomeArguments(['--out', '--reduced-motion'])).toBeNull();
    expect(parseHomeArguments(['--out', out, 'extra'])).toBeNull();
    expect(parseHomeArguments([out])).toBeNull();
    expect(parseHomeArguments(['--out', REPOSITORY])).toBeNull();
    expect(parseHomeArguments(['--out', join(REPOSITORY, 'shots')])).toBeNull();
  });
});

test.describe('the set of home captures', () => {
  test('holds every state in English at the six review widths, with motion', () => {
    for (const state of HOME_STATES) {
      const english = HOME_CAPTURES.find(
        (capture) =>
          capture.language === 'en' &&
          capture.state === state &&
          !capture.reducedMotion &&
          !capture.limits,
      );
      expect(english?.sizes, state).toEqual(REVIEW_SIZES);
    }
  });

  test('holds registration_open in Spanish at 375x667', () => {
    const spanish = HOME_CAPTURES.filter((capture) => capture.language === 'es');
    expect(spanish.length).toBeGreaterThan(0);
    expect(spanish.every((capture) => capture.state === 'registration_open')).toBe(true);
    expect(spanish.flatMap((capture) => capture.sizes)).toContainEqual({ width: 375, height: 667 });
  });

  test('holds Romanian at its limits at 320x568, the first viewport only, after every other capture', () => {
    const limits = HOME_CAPTURES.filter((capture) => capture.limits);
    expect(
      limits.every((capture) => capture.language === 'ro' && capture.state === 'registration_open'),
    ).toBe(true);
    const smallest = limits.filter((capture) =>
      capture.sizes.some((size) => size.width === 320 && size.height === 568),
    );
    expect(smallest.length).toBeGreaterThan(0);
    expect(smallest.some((capture) => capture.whole.has(320))).toBe(false);
    // Filling the fields to their limits rewrites the season's and the page's Romanian for good.
    const firstLimits = HOME_CAPTURES.findIndex((capture) => capture.limits);
    const lastOther = HOME_CAPTURES.findLastIndex((capture) => !capture.limits);
    expect(lastOther).toBeLessThan(firstLimits);
  });

  test('gives every capture a name of its own', () => {
    const names = HOME_CAPTURES.map((capture) => capture.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

test.describe('the scroll through a page', () => {
  test('moves one viewport at a time and stops at the end', () => {
    expect(nextScrollStop(0, 667, 2000)).toBe(667);
    expect(nextScrollStop(1334, 667, 2000)).toBe(2000);
    expect(nextScrollStop(2000, 667, 2000)).toBeNull();
  });

  test('takes no step on a page no taller than the viewport', () => {
    expect(nextScrollStop(0, 667, 0)).toBeNull();
  });

  test('refuses a step that does not move', () => {
    expect(() => nextScrollStop(0, 0, 2000)).toThrow(RangeError);
  });
});

test.describe('the story pin positions', () => {
  test('take the middle of the longest run in which a scene alone is drawn', () => {
    const samples = [
      { top: 0, opacities: [1, 0] },
      { top: 10, opacities: [0.5, 0.5] },
      { top: 20, opacities: [1, 0] },
      { top: 30, opacities: [1, 0] },
      { top: 40, opacities: [1, 0] },
      { top: 50, opacities: [0, 1] },
    ];
    expect(pinPositions(samples)).toEqual([30, 50]);
  });

  test('refuse a story in which a scene is never drawn alone', () => {
    const samples = [
      { top: 0, opacities: [1, 0] },
      { top: 10, opacities: [0.5, 0.5] },
    ];
    expect(() => pinPositions(samples)).toThrow(/scene 2/);
  });
});
