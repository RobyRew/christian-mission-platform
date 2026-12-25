/**
 * The sea under the sun at the head of Today (docs/slices/P1-22.md, 3.11; the drawings of the portal), as the paths of
 * three waves and a circle: the season's own, since where the crests stand is counted from the season's address, as
 * the pictures of the season count theirs (packages/season/src/pictures/compose.ts, which the worker alone loads).
 * The colours are the sheet's (./today.css). Sea.astro draws it.
 */
import { createHash } from 'node:crypto';

/** The box a sea is counted in, in the units of its `viewBox`, and the sun's place in it. */
export interface SeaShape {
  width: number;
  height: number;
  /** About how far each wave stands under the one before it. */
  step: number;
  /** The length of a wave as a share of the width. */
  stretch: number;
  sun: {
    x: number;
    radius: number;
    /** How much of it stands over the water, 0 to 1, while it keeps under `highest`. */
    rise: number;
    /**
     * How far down the box its upper edge stands at least: over a high crest it rises less, so that what stands over
     * the box, the words and the bell, is never drawn on it.
     */
    highest?: number;
  };
}

export interface SeaPaths {
  sun: { x: number; y: number; radius: number };
  /** The furthest wave first. */
  waves: string[];
}

interface Wave {
  base: number;
  height: number;
  length: number;
  phase: number;
}

const WAVES = 3;
const COLUMNS = 160;
const PIECES = 32;
/** How far under the foot of the box a wave is filled, and the nearest one under what stands behind it. */
const UNDER = 4;

/** Numbers from 0 to 1 that are always the same for one text. */
function numbersOf(seed: string): (index: number) => number {
  const digest = createHash('sha256').update(seed).digest();
  return (index) => (digest[index % digest.length] ?? 0) / 255;
}

/** How high the wave stands at `x`: a long swell with a shorter one riding on it. */
function waveAt(wave: Wave, x: number): number {
  const turn = (2 * Math.PI * x) / wave.length + wave.phase;
  return (
    wave.base - wave.height * (0.76 * Math.sin(turn) + 0.24 * Math.sin(turn * 1.83 + wave.phase))
  );
}

function round(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** The wave filled down to `under`. */
function pathOf(wave: Wave, { width }: SeaShape, under: number): string {
  const step = width / PIECES;
  // The slope by a small difference: with it the pieces meet without a corner.
  const slope = (x: number): number => (waveAt(wave, x + 0.5) - waveAt(wave, x - 0.5)) * (step / 3);
  let data = `M0 ${round(under)}V${round(waveAt(wave, 0))}`;
  for (let index = 0; index < PIECES; index += 1) {
    const from = index * step;
    const to = from + step;
    data +=
      `C${round(from + step / 3)} ${round(waveAt(wave, from) + slope(from))} ` +
      `${round(to - step / 3)} ${round(waveAt(wave, to) - slope(to))} ${round(to)} ${round(waveAt(wave, to))}`;
  }
  return `${data}V${round(under)}Z`;
}

/**
 * The sea of `seed` in `shape`. The lowest trough of the nearest wave stands on the foot of the box, so that the water
 * ends in the ground everywhere and is cut nowhere; the crests and the sun stand as high over it as they come. The
 * nearest wave has the colour of the ground and is filled down past the foot of the sun and of the other waves: where
 * their edges and its own fell on one line, a hair of the sun's colour was left there.
 */
export function seaOf(seed: string, shape: SeaShape): SeaPaths {
  const { width, height, step, stretch, sun } = shape;
  const number = numbersOf(seed);
  const across = Array.from({ length: COLUMNS + 1 }, (_, index) => (index / COLUMNS) * width);
  const waves: Wave[] = [];
  for (let index = 0; index < WAVES; index += 1) {
    const before = waves.at(-1);
    const wave: Wave = {
      base: 0,
      height: step * (0.5 + index * 0.1),
      length: width * stretch * (1.5 - index * 0.2 + number(index) * 0.35),
      // Each is a part of a turn behind the last, so that a crest stands over a trough.
      phase:
        before === undefined
          ? number(3) * 2 * Math.PI
          : before.phase + Math.PI * (0.45 + number(index + 3) * 0.5),
    };
    if (before !== undefined) {
      // Each stays under the one before it, all the way across.
      const least = Math.min(...across.map((x) => waveAt(wave, x) - waveAt(before, x)));
      wave.base = step * 0.46 - least;
    }
    waves.push(wave);
  }
  const [first] = waves;
  const nearest = waves.at(-1);
  const foot = nearest === undefined ? height : Math.max(...across.map((x) => waveAt(nearest, x)));
  for (const wave of waves) wave.base += height - foot;
  const level = first === undefined ? height : waveAt(first, sun.x);
  const highest = sun.highest ?? -Infinity;
  const middle = Math.max(level - sun.rise * 2 * sun.radius, highest) + sun.radius;
  const behind = height + UNDER;
  const deepest = Math.max(behind, middle + sun.radius) + UNDER;
  return {
    sun: { x: sun.x, y: middle, radius: sun.radius },
    waves: waves.map((wave) => pathOf(wave, shape, wave === nearest ? deepest : behind)),
  };
}
