/**
 * The shapes of the morning a team is opened in (docs/slices/P1-24.md, section 3; the drawings reveal.mjs and
 * reveal-scene.mjs of the one app): three hills, a line of flags, and the houses, the trees and the well of a village.
 * They are the same for every season and every team and are made once; what is told apart, the colours, is the sheet's
 * (./reveal.css), so that nothing in the markup of a team that is still closed differs from another's.
 */

/** The flags of the line, in their order: the colours the teams can have, the sun's and a pale one. */
const FLAGS = ['red', 'pale', 'blue', 'green', 'pink', 'sun', 'aqua', 'violet'] as const;

const f = (value: number): string => String(Math.round(value * 10) / 10);

/** The box a hill is counted in: the horizon lies 40 units under its upper edge. */
export const LAND = { width: 390, height: 120, horizon: 40 } as const;

interface Hill {
  /** How far under the horizon its middle lies, and how high it stands. */
  base: number;
  height: number;
  /** Its length as a share of the width, and where it begins. */
  length: number;
  phase: number;
}

/** How high a hill stands at `x`: a long swell with a shorter one on it. */
function levelAt(hill: Hill, x: number): number {
  const turn = x / (LAND.width * hill.length);
  return (
    LAND.horizon +
    hill.base -
    hill.height * Math.sin(turn * 6.283 + hill.phase) -
    hill.height * 0.35 * Math.sin(turn * 12.1 + hill.phase * 1.7)
  );
}

const PIECES = 13;

/** The hill from edge to edge, filled down to the foot of its box, in pieces that meet without a corner. */
export function hillPath(hill: Hill): string {
  const { width, height } = LAND;
  const step = width / PIECES;
  const rise = (x: number): number =>
    (levelAt(hill, x + 0.5) - levelAt(hill, x - 0.5)) * (step / 3);
  let path = `M0 ${f(height)}V${f(levelAt(hill, 0))}`;
  for (let piece = 0; piece < PIECES; piece += 1) {
    const from = piece * step;
    const to = from + step;
    path +=
      `C${f(from + step / 3)} ${f(levelAt(hill, from) + rise(from))} ` +
      `${f(to - step / 3)} ${f(levelAt(hill, to) - rise(to))} ${f(to)} ${f(levelAt(hill, to))}`;
  }
  return `${path}V${f(height)}Z`;
}

/** The hills before the sun is up, the far one first; the near one is the water the sun shines on. */
export const DAWN_HILLS: readonly string[] = [
  { base: -4, height: 17, length: 1.55, phase: 3.5 },
  { base: 26, height: 14, length: 1.15, phase: 0.9 },
  { base: 56, height: 11, length: 1.75, phase: 4.1 },
].map(hillPath);

/** The hills of a village, a little higher, so that its yard lies before them. */
export const DAY_HILLS: readonly string[] = [
  { base: -16, height: 17, length: 1.55, phase: 3.5 },
  { base: 14, height: 12, length: 1.15, phase: 0.9 },
  { base: 46, height: 9, length: 1.75, phase: 4.1 },
].map(hillPath);

/** A flag on the line, as it hangs and as it is still rolled up. */
export interface Flag {
  colour: (typeof FLAGS)[number];
  /** The cloth, and its half in the shade. */
  cloth: string;
  shade: string;
  /** Rolled up on the line, and the two bands that hold it. */
  roll: string;
  bands: string;
}

export interface FlagLine {
  width: number;
  rope: string;
  flags: readonly Flag[];
}

/** A line of `count` flags over `width`, which hangs `sag` deep and ends outside of the picture on both sides. */
export function flagLine(width: number, count: number, sag: number): FlagLine {
  const from = { x: -14, y: 24 };
  const to = { x: width + 14, y: 10 };
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 + sag * 2 };
  const at = (share: number): [number, number] => [
    (1 - share) ** 2 * from.x + 2 * (1 - share) * share * middle.x + share * share * to.x,
    (1 - share) ** 2 * from.y + 2 * (1 - share) * share * middle.y + share * share * to.y,
  ];
  const flags = Array.from({ length: count }, (_, index): Flag => {
    const [ax, ay] = at((index + 0.14) / count);
    const [bx, by] = at((index + 0.86) / count);
    const long = Math.hypot(bx - ax, by - ay);
    const depth = long * 1.02;
    const tip = [
      (ax + bx) / 2 + (-(by - ay) / long) * 0.35 * depth,
      (ay + by) / 2 + depth,
    ] as const;
    return {
      colour: FLAGS[index % FLAGS.length] ?? 'red',
      cloth: `M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}L${f(tip[0])} ${f(tip[1])}Z`,
      shade: `M${f((ax + bx) / 2)} ${f((ay + by) / 2)}L${f(bx)} ${f(by)}L${f(tip[0])} ${f(tip[1])}Z`,
      roll: `M${f(ax + long * 0.06)} ${f(ay + 3)}L${f(bx - long * 0.06)} ${f(by + 3)}`,
      bands:
        `M${f(ax + long * 0.36)} ${f(ay * 0.64 + by * 0.36 - 1)}v8` +
        `M${f(ax + long * 0.68)} ${f(ay * 0.32 + by * 0.68 - 1)}v8`,
    };
  });
  return {
    width,
    rope: `M${f(from.x)} ${f(from.y)}Q${f(middle.x)} ${f(middle.y)} ${f(to.x)} ${f(to.y)}`,
    flags,
  };
}

/** The line across a phone, and the one across a wide page. */
export const FLAG_LINES = {
  tall: flagLine(390, 12, 24),
  wide: flagLine(1170, 30, 34),
} as const;

/** The stars, as shares of the sky: where, how large, and the smaller ones fainter. */
export const STARS: readonly (readonly [x: number, y: number, r: number])[] = [
  [31.4, 23.1, 1.2],
  [47.8, 26.4, 1.8],
  [62.3, 21.9, 1.2],
  [68.4, 2.9, 1.2],
  [72.6, 10.9, 1.7],
  [90.3, 15.2, 1.2],
  [79, 5.2, 1.5],
  [96, 9.4, 1.2],
  [11.3, 28, 1.7],
  [22.6, 34.6, 1.2],
  [86.2, 26.5, 1.2],
  [78.5, 31.8, 1.8],
  [91.3, 37.7, 1.2],
  [7.7, 41.7, 1.2],
  [17.9, 47.6, 1.6],
  [84.6, 47.4, 1.2],
];

// ---------------------------------------------------------------------------------------------------------
// The village
// ---------------------------------------------------------------------------------------------------------

/**
 * What stands in the village, each thing drawn round the middle of its own foot, which is the point 0, 0. Where each one
 * stands is the sheet's (./reveal.css, `rv-item--`), in shares of the width, so that a wide page has a wide village.
 */
export const THING_BOX = { width: 80, height: 70 } as const;

export interface House {
  kind: 'house';
  width: number;
  height: number;
  roof: 'red' | 'blue' | 'aqua';
}

export interface Poplar {
  kind: 'poplar';
  height: number;
  /** The second green, for the trees that stand further back. */
  second: boolean;
}

export interface Tree {
  kind: 'tree';
  radius: number;
}

export interface Well {
  kind: 'well';
}

/** Behind the middle hill, from the first to the last, and before it. */
export const FAR: readonly (House | Poplar)[] = [
  { kind: 'poplar', height: 62, second: false },
  { kind: 'house', width: 46, height: 27, roof: 'red' },
  { kind: 'poplar', height: 48, second: true },
  { kind: 'house', width: 40, height: 24, roof: 'aqua' },
  { kind: 'poplar', height: 58, second: false },
  { kind: 'poplar', height: 44, second: true },
];
export const NEAR: readonly (House | Tree | Well)[] = [
  { kind: 'house', width: 52, height: 30, roof: 'blue' },
  { kind: 'tree', radius: 13 },
  { kind: 'tree', radius: 15 },
  { kind: 'well' },
];

/** The parts of a house. */
export function houseShapes({ width, height }: House): {
  wall: string;
  shade: string;
  roof: string;
  windows: string;
  door: string;
} {
  const from = -width / 2;
  const pane = (left: number): string =>
    `M${f(from + width * left)} ${f(-height * 0.72)}h${f(width * 0.2)}v${f(height * 0.34)}h${f(-width * 0.2)}z`;
  return {
    wall: `M${f(from)} ${f(-height)}h${f(width)}v${f(height)}h${f(-width)}z`,
    shade: `M${f(width * 0.12)} ${f(-height)}h${f(width * 0.38)}v${f(height)}h${f(-width * 0.38)}z`,
    roof: `M${f(from - width * 0.09)} ${f(-height)}L0 ${f(-height * 1.72)}L${f(width * 0.59)} ${f(-height)}Z`,
    windows: `${pane(0.16)}${pane(0.64)}`,
    door: `M${f(-width * 0.08)} ${f(-height * 0.52)}h${f(width * 0.17)}v${f(height * 0.52)}h${f(-width * 0.17)}z`,
  };
}

/** A fence of pales over any width: one pale and its two rails, repeated. */
export const FENCE = {
  width: 14,
  height: 32,
  pale: 'M1 31v-23l4-5 4 5v23z',
  rails: 'M0 11h14v4H0zM0 22h14v4H0z',
} as const;
