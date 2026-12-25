/**
 * The shapes of the drawn yard (docs/slices/P1-23.md; `components/Yard.astro`): what stands in the opening of the home
 * page while a season has no photograph. A village yard in the sun: hills, houses behind a fence, bunting on a pole, and
 * the cloth in many colours that every camp plays with. Nobody is in it.
 *
 * Pure: paths as text, in a field of 1200 by 450. Shapes of one colour share one path, so the page carries some
 * eight kilobytes of drawing and no picture is fetched.
 */

/** The field the yard is drawn in. */
export const YARD = { width: 1200, height: 450 } as const;

/** The colours of the flags and of the cloth, in their turn. */
export const CLOTH = ['red', 'pale', 'blue', 'green', 'pink', 'sun', 'aqua', 'violet'] as const;
export type ClothColour = (typeof CLOTH)[number];

/** A path for each colour of the cloth. */
export type Coloured = { colour: ClothColour; d: string }[];

const n = (value: number): string => String(Math.round(value * 10) / 10);
const colourOf = (index: number): ClothColour => CLOTH[index % CLOTH.length] ?? 'red';

/** `parts`, each with its colour, as one path for each colour. */
function together(parts: readonly { colour: ClothColour; d: string }[]): Coloured {
  return CLOTH.flatMap((colour) => {
    const d = parts.flatMap((part) => (part.colour === colour ? [part.d] : [])).join('');
    return d === '' ? [] : [{ colour, d }];
  });
}

/** A line of hills across the field, down to its foot. */
export function hill(base: number, height: number, length: number, phase: number): string {
  let d = `M0 ${String(YARD.height)}`;
  for (let x = 0; x <= YARD.width; x += 20) {
    const y =
      base -
      height * Math.sin((x / length) * 6.283 + phase) -
      height * 0.35 * Math.sin((x / length) * 12.1 + phase * 1.7);
    d += `L${String(x)} ${n(y)}`;
  }
  return `${d}L${String(YARD.width)} ${String(YARD.height)}Z`;
}

/** The pickets of the fence, from edge to edge. */
export const PICKETS = Array.from(
  { length: 87 },
  (_, index) => `M${String(index * 14 - 3)} 236v-23l4-5 4 5v23z`,
).join('');

export interface Bunting {
  line: string;
  flags: Coloured;
  /** The far half of each flag, which lies in its own shade. */
  folds: string;
}

/** Flags on a line that hangs from one point to another, `sag` deep; `first` is the colour they begin with. */
export function bunting(
  from: readonly [number, number],
  to: readonly [number, number],
  sag: number,
  count: number,
  first: number,
): Bunting {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2 + sag * 2;
  const at = (t: number): [number, number] => [
    (1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1,
    (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1,
  ];
  const flags: { colour: ClothColour; d: string }[] = [];
  let folds = '';
  for (let index = 0; index < count; index += 1) {
    const [ax, ay] = at((index + 0.14) / count);
    const [bx, by] = at((index + 0.86) / count);
    const width = Math.hypot(bx - ax, by - ay);
    const tip = [
      (ax + bx) / 2 - ((by - ay) / width) * 0.35 * width * 1.02,
      (ay + by) / 2 + width * 1.02,
    ].map(n);
    const end = `L${n(bx)} ${n(by)}L${tip.join(' ')}Z`;
    flags.push({ colour: colourOf(index + first), d: `M${n(ax)} ${n(ay)}${end}` });
    folds += `M${n((ax + bx) / 2)} ${n((ay + by) / 2)}${end}`;
  }
  return {
    line: `M${String(x0)} ${String(y0)}Q${n(cx)} ${n(cy)} ${String(x1)} ${String(y1)}`,
    flags: together(flags),
    folds,
  };
}

export interface Cloth {
  gores: Coloured;
  folds: string;
  seams: string;
  rim: string;
  loops: { x: string; y: string; turn: string }[];
  /** Where its gores meet. */
  hub: number;
}

/**
 * The cloth on the ground, `rx` by `ry` about 0 0: sixteen gores that rise over a dome, so a seam bends outwards on
 * its way from the hub to the rim, with a loop to hold at the end of each.
 */
export function cloth(rx: number, ry: number): Cloth {
  const gores = 16;
  const step = (Math.PI * 2) / gores;
  const hub = -ry * 0.2;
  const rimAt = (angle: number, share = 1): [number, number] => [
    Math.cos(angle) * rx * share,
    Math.sin(angle) * ry * share,
  ];
  const bend = (angle: number): string =>
    `${n(Math.cos(angle) * rx * 0.6)} ${n(Math.sin(angle) * ry * 0.6 - ry * 0.15)}`;
  const pair = ([x, y]: [number, number]): string => `${n(x)} ${n(y)}`;
  const start = `M0 ${n(hub)}`;
  const parts: { colour: ClothColour; d: string }[] = [];
  const loops: Cloth['loops'] = [];
  let folds = '';
  let seams = '';
  let rim = '';
  for (let index = 0; index < gores; index += 1) {
    const a = index * step + step / 2;
    const b = a + step;
    const middle = a + step / 2;
    const edge = `Q${pair(rimAt(middle, 1.075))} ${pair(rimAt(b))}`;
    const back = `Q${bend(b)} 0 ${n(hub)}Z`;
    const half = rimAt(middle, 1.028);
    const last = rimAt(b);
    rim += index === 0 ? `M${pair(rimAt(a))}${edge}` : edge;
    parts.push({
      colour: colourOf(index),
      d: `${start}Q${bend(a)} ${pair(rimAt(a))}${edge}${back}`,
    });
    folds += `${start}Q${bend(middle)} ${pair(half)}Q${pair([
      (half[0] + last[0]) / 2,
      (half[1] + last[1]) / 2,
    ])} ${pair(last)}${back}`;
    seams += `${start}Q${bend(a)} ${pair(rimAt(a))}`;
    const [x, y] = rimAt(a, 1.028);
    const turn = (Math.atan2(Math.sin(a) * ry, Math.cos(a) * rx) * 180) / Math.PI;
    loops.push({ x: n(x), y: n(y), turn: n(turn) });
  }
  return { gores: together(parts), folds, seams, rim: `${rim}Z`, loops, hub };
}

export interface Ball {
  /** The band across it, and the side in its own shade. */
  band: string;
  shade: string;
}

/** A ball of radius `r` about 0 0. */
export function ball(r: number): Ball {
  const out = n(r * 0.96);
  const high = n(r * 0.28);
  return {
    band:
      `M-${out} -${high}Q0 ${n(r * 0.12)} ${out} -${high}A${n(r)} ${n(r)} 0 0 1 ${out} ${high}` +
      `Q0 ${n(r * 0.68)} -${out} ${high}A${n(r)} ${n(r)} 0 0 1 -${out} -${high}Z`,
    shade: `M0 -${n(r)}A${n(r)} ${n(r)} 0 0 1 0 ${n(r)}A${n(r * 1.25)} ${n(r * 1.25)} 0 0 0 0 -${n(r)}Z`,
  };
}
