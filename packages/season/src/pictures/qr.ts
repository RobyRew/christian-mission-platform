/**
 * A QR code (ISO/IEC 18004) of an address, for the pictures that travel without their link
 * (docs/slices/P1-21.md, "What each says"): byte mode, error correction level M, versions 1 to 6, which hold
 * 106 bytes. Written by hand because the platform takes no package for one drawing of its worker.
 */

/** Level M of a version: the error correction bytes of a block, how many blocks, the data bytes of each. */
interface Version {
  correction: number;
  blocks: number;
  data: number;
  /** Where the middles of the alignment patterns stand, on both axes. */
  alignment: readonly number[];
}

const VERSIONS: readonly Version[] = [
  { correction: 10, blocks: 1, data: 16, alignment: [] },
  { correction: 16, blocks: 1, data: 28, alignment: [6, 18] },
  { correction: 26, blocks: 1, data: 44, alignment: [6, 22] },
  { correction: 18, blocks: 2, data: 32, alignment: [6, 26] },
  { correction: 24, blocks: 2, data: 43, alignment: [6, 30] },
  { correction: 16, blocks: 4, data: 27, alignment: [6, 34] },
];

/** The light modules a reader needs around a code. */
export const QUIET_MODULES = 4;

// ---------------------------------------------------------------------------------------------------------
// Error correction: Reed-Solomon over the field of 256 elements of the standard's polynomial
// ---------------------------------------------------------------------------------------------------------

const POWERS: number[] = [];
const LOGARITHMS = new Map<number, number>();
for (let power = 0, value = 1; power < 255; power += 1) {
  POWERS.push(value);
  LOGARITHMS.set(value, power);
  value <<= 1;
  if (value > 0xff) value ^= 0x11d;
}

function times(one: number, other: number): number {
  const first = LOGARITHMS.get(one);
  const second = LOGARITHMS.get(other);
  if (first === undefined || second === undefined) return 0;
  return POWERS[(first + second) % 255] ?? 0;
}

/** The `count` correction bytes of a block. */
function correctionOf(data: readonly number[], count: number): number[] {
  let generator = [1];
  for (let root = 0; root < count; root += 1) {
    const next = Array.from({ length: generator.length + 1 }, () => 0);
    for (const [index, factor] of generator.entries()) {
      next[index] = (next[index] ?? 0) ^ factor;
      next[index + 1] = (next[index + 1] ?? 0) ^ times(factor, POWERS[root] ?? 0);
    }
    generator = next;
  }
  let rest = Array.from({ length: count }, () => 0);
  for (const byte of data) {
    const factor = byte ^ (rest[0] ?? 0);
    rest = [...rest.slice(1), 0].map(
      (value, index) => value ^ times(generator[index + 1] ?? 0, factor),
    );
  }
  return rest;
}

// ---------------------------------------------------------------------------------------------------------
// The bytes of a code
// ---------------------------------------------------------------------------------------------------------

/** The mode of a text of bytes, and the bits its length takes in versions 1 to 9. */
const BYTE_MODE = 0b0100;
const LENGTH_BITS = 8;
/** What fills a code after its text, in turns. */
const PADDING = [0xec, 0x11] as const;

/** Data, then correction, taken from the blocks in turns. */
function codewordsOf(bytes: Uint8Array, version: Version): number[] {
  const most = version.blocks * version.data;
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit -= 1) bits.push((value >> bit) & 1);
  };
  put(BYTE_MODE, 4);
  put(bytes.length, LENGTH_BITS);
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, most * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const data: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    data.push(bits.slice(at, at + 8).reduce((byte, bit) => byte * 2 + bit, 0));
  }
  for (let index = 0; data.length < most; index += 1) data.push(PADDING[index % 2 === 0 ? 0 : 1]);

  const blocks = Array.from({ length: version.blocks }, (_, block) =>
    data.slice(block * version.data, (block + 1) * version.data),
  );
  const corrections = blocks.map((block) => correctionOf(block, version.correction));
  const inTurns = (parts: readonly (readonly number[])[], length: number): number[] =>
    Array.from({ length }, (_, index) => parts.map((part) => part[index] ?? 0)).flat();
  return [...inTurns(blocks, version.data), ...inTurns(corrections, version.correction)];
}

// ---------------------------------------------------------------------------------------------------------
// The modules
// ---------------------------------------------------------------------------------------------------------

/** The modules of a code being drawn: what is dark, and what belongs to a pattern and not to the bytes. */
class Grid {
  readonly side: number;
  readonly dark: boolean[][];
  readonly fixed: boolean[][];

  constructor(side: number) {
    this.side = side;
    const empty = (): boolean[][] =>
      Array.from({ length: side }, () => Array.from({ length: side }, () => false));
    this.dark = empty();
    this.fixed = empty();
  }

  isDark(row: number, column: number): boolean {
    return this.dark[row]?.[column] ?? false;
  }

  isFixed(row: number, column: number): boolean {
    return this.fixed[row]?.[column] ?? true;
  }

  set(row: number, column: number, dark: boolean): void {
    const line = this.dark[row];
    if (line !== undefined && column >= 0 && column < this.side) line[column] = dark;
  }

  fix(row: number, column: number, dark: boolean): void {
    this.set(row, column, dark);
    const line = this.fixed[row];
    if (line !== undefined && column >= 0 && column < this.side) line[column] = true;
  }
}

/** The three finders with their light border, the timing lines and the alignment patterns. */
function fixPatterns(grid: Grid, alignment: readonly number[]): void {
  const last = grid.side - 7;
  for (const [top, left] of [
    [0, 0],
    [0, last],
    [last, 0],
  ] as const) {
    for (let row = -1; row <= 7; row += 1) {
      for (let column = -1; column <= 7; column += 1) {
        const ring = Math.max(Math.abs(row - 3), Math.abs(column - 3));
        grid.fix(top + row, left + column, ring !== 2 && ring <= 3);
      }
    }
  }
  for (let at = 8; at < grid.side - 8; at += 1) {
    grid.fix(6, at, at % 2 === 0);
    grid.fix(at, 6, at % 2 === 0);
  }
  for (const row of alignment) {
    for (const column of alignment) {
      // The three corners the finders stand in have none.
      const first = row === 6 && (column === 6 || column === last);
      if (first || (row === last && column === 6)) continue;
      for (let down = -2; down <= 2; down += 1) {
        for (let along = -2; along <= 2; along += 1) {
          const ring = Math.max(Math.abs(down), Math.abs(along));
          grid.fix(row + down, column + along, ring !== 1);
        }
      }
    }
  }
}

/** Level M with the mask's number, its ten check bits, and the standard's own mask over the fifteen. */
function formatBits(mask: number): number {
  let rest = mask << 10;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if (((rest >> bit) & 1) === 1) rest ^= 0x537 << (bit - 10);
  }
  return ((mask << 10) | rest) ^ 0x5412;
}

/** Writes the format twice, beside the finders, and the one module that is always dark. */
function fixFormat(grid: Grid, mask: number): void {
  const bits = formatBits(mask);
  const { side } = grid;
  for (let bit = 0; bit < 15; bit += 1) {
    const dark = ((bits >> bit) & 1) === 1;
    // Around the first finder, over the timing lines.
    if (bit < 6) grid.fix(bit, 8, dark);
    else if (bit < 8) grid.fix(bit + 1, 8, dark);
    else if (bit === 8) grid.fix(8, 7, dark);
    else grid.fix(8, 14 - bit, dark);
    // Under the second one and beside the third.
    if (bit < 8) grid.fix(8, side - 1 - bit, dark);
    else grid.fix(side - 15 + bit, 8, dark);
  }
  grid.fix(side - 8, 8, true);
}

/** The modules left for the bytes, in the order they are filled: two columns at a time, up and down in turns. */
function freeModules(grid: Grid): [number, number][] {
  const free: [number, number][] = [];
  let upwards = true;
  for (let right = grid.side - 1; right > 0; right -= 2) {
    // The timing line's column is passed over.
    if (right === 6) right = 5;
    for (let step = 0; step < grid.side; step += 1) {
      const row = upwards ? grid.side - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (!grid.isFixed(row, column)) free.push([row, column]);
      }
    }
    upwards = !upwards;
  }
  return free;
}

/** The eight masks: a module they name is turned from dark to light or back. */
const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (row, column) => (row + column) % 2 === 0,
  (row) => row % 2 === 0,
  (_, column) => column % 3 === 0,
  (row, column) => (row + column) % 3 === 0,
  (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
  (row, column) => ((row * column) % 2) + ((row * column) % 3) === 0,
  (row, column) => (((row * column) % 2) + ((row * column) % 3)) % 2 === 0,
  (row, column) => (((row + column) % 2) + ((row * column) % 3)) % 2 === 0,
];

/** What the standard counts against a line: runs of five and more, and what looks like a finder. */
function linePenalty(line: readonly boolean[]): number {
  let penalty = 0;
  let run = 0;
  for (const [index, dark] of line.entries()) {
    run = index > 0 && dark === line[index - 1] ? run + 1 : 1;
    if (run === 5) penalty += 3;
    else if (run > 5) penalty += 1;
  }
  const text = line.map((dark) => (dark ? '1' : '0')).join('');
  for (let at = 0; at + 11 <= text.length; at += 1) {
    const piece = text.slice(at, at + 11);
    if (piece === '10111010000' || piece === '00001011101') penalty += 40;
  }
  return penalty;
}

/** The four rules of the standard: the mask with the smallest sum is easiest to read. */
function penaltyOf(grid: Grid): number {
  const { side, dark } = grid;
  let penalty = 0;
  let count = 0;
  for (let index = 0; index < side; index += 1) {
    penalty += linePenalty(dark[index] ?? []);
    penalty += linePenalty(dark.map((line) => line[index] ?? false));
    for (let column = 0; column < side; column += 1) {
      const here = grid.isDark(index, column);
      if (here) count += 1;
      if (
        index > 0 &&
        column > 0 &&
        here === grid.isDark(index - 1, column) &&
        here === grid.isDark(index, column - 1) &&
        here === grid.isDark(index - 1, column - 1)
      ) {
        penalty += 3;
      }
    }
  }
  const modules = side * side;
  return penalty + Math.floor(Math.abs(count * 20 - modules * 10) / modules) * 10;
}

/** The most bytes a text may have. */
const MOST_BYTES = 106;

/** The modules of the code of `text`, row by row, dark ones true; null for a text of more than 106 bytes. */
export function qrModules(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > MOST_BYTES) return null;
  // Four bits of mode and eight of length stand before the text: two bytes with the bits that end it.
  const number = VERSIONS.findIndex((each) => bytes.length + 2 <= each.blocks * each.data);
  const version = VERSIONS[number];
  if (version === undefined) return null;
  const words = codewordsOf(bytes, version);

  let best: { grid: Grid; penalty: number } | undefined;
  for (const [mask, turns] of MASKS.entries()) {
    const grid = new Grid(21 + number * 4);
    fixPatterns(grid, version.alignment);
    fixFormat(grid, mask);
    for (const [index, [row, column]] of freeModules(grid).entries()) {
      // The bits left over after the last byte are light before the mask.
      const word = words[Math.floor(index / 8)] ?? 0;
      const dark = ((word >> (7 - (index % 8))) & 1) === 1;
      grid.set(row, column, dark !== turns(row, column));
    }
    const penalty = penaltyOf(grid);
    if (best === undefined || penalty < best.penalty) best = { grid, penalty };
  }
  return best?.grid.dark ?? null;
}
