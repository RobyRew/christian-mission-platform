// The sea at the head of Today (apps/app/src/components/portal/sea.ts; docs/slices/P1-22.md, 3.11): the season's own
// and always the same, whole across its box, its lowest trough on the foot, and the sun over the furthest wave.
import { describe, expect, test } from 'vitest';

import { seaOf, type SeaShape } from '../src/components/portal/sea.ts';

const SHAPE: SeaShape = {
  width: 1024,
  height: 171,
  step: 26,
  stretch: 0.38,
  sun: { x: 948, radius: 64, rise: 0.56 },
};
const SEEDS = ['example-season', 'summer-camps-2027', 'winter-2028', 'a', 'b', 'c'];

/** Where the wave stands at the meeting points of its pieces: the last number of each. */
function heightsOf(path: string): number[] {
  const start = Number(/V(-?[\d.]+)/.exec(path)?.[1]);
  return [
    start,
    ...[...path.matchAll(/C[^CVZ]+ (-?[\d.]+)(?=[CVZ])/g)].map((piece) => Number(piece[1])),
  ];
}

describe('seaOf', () => {
  test('a season has one sea, and two seasons have two', () => {
    expect(seaOf('example-season', SHAPE)).toEqual(seaOf('example-season', SHAPE));
    expect(new Set(SEEDS.map((seed) => seaOf(seed, SHAPE).waves.join())).size).toBe(SEEDS.length);
  });

  test('each wave stays under the one before it, all the way across', () => {
    for (const seed of SEEDS) {
      const [far = [], middle = [], near = []] = seaOf(seed, SHAPE).waves.map(heightsOf);
      expect(far, seed).toHaveLength(33);
      for (const [index, height] of far.entries()) {
        expect(middle[index], seed).toBeGreaterThan(height);
        expect(near[index], seed).toBeGreaterThan(middle[index] ?? Infinity);
      }
    }
  });

  test('the nearest wave comes down to the foot of the box and never through it', () => {
    for (const seed of SEEDS) {
      const near = heightsOf(seaOf(seed, SHAPE).waves[2] ?? '');
      expect(Math.max(...near), seed).toBeLessThanOrEqual(SHAPE.height);
      expect(Math.max(...near), seed).toBeGreaterThan(SHAPE.height - 4);
    }
  });

  test('the nearest wave is filled past the foot of the sun and of the waves behind it', () => {
    for (const rise of [0.3, 0.56]) {
      const { sun, waves } = seaOf('example-season', { ...SHAPE, sun: { ...SHAPE.sun, rise } });
      const [far = 0, middle = 0, near = 0] = waves.map((path) =>
        Number(/V(-?[\d.]+)Z$/.exec(path)?.[1]),
      );
      expect(near).toBeGreaterThan(Math.max(far, middle, sun.y + sun.radius));
    }
  });

  test('the sun stands over the furthest wave by the share that is asked', () => {
    const { sun, waves } = seaOf('example-season', { ...SHAPE, sun: { ...SHAPE.sun, x: 512 } });
    const water = heightsOf(waves[0] ?? '')[16] ?? 0;
    expect(water - (sun.y - sun.radius)).toBeCloseTo(0.56 * 2 * 64, 0);
  });

  test('over a high crest the sun rises less, and never above the edge it is given', () => {
    const topOf = (seed: string, highest?: number): number => {
      const { sun } = seaOf(seed, {
        ...SHAPE,
        sun: highest === undefined ? SHAPE.sun : { ...SHAPE.sun, highest },
      });
      return sun.y - sun.radius;
    };
    const seeds = Array.from({ length: 100 }, (_, index) => `season-${String(index)}`);
    // The control: without the edge some of them rise over it, into the words of the page.
    expect(Math.min(...seeds.map((seed) => topOf(seed)))).toBeLessThan(0);
    for (const seed of seeds) expect(topOf(seed, 12), seed).toBe(Math.max(12, topOf(seed)));
  });
});
