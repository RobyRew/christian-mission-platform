/**
 * The tables of a static TrueType font, read from its bytes with no package. Two things are drawn from it: the
 * fonts a PDF embeds (./pdf.ts, where this was written, docs/slices/P4-09.md), which take a glyph's outline as it
 * is stored, and the pictures of a season (docs/slices/P1-21.md), which take each letter as a path, since no font
 * is installed on a server.
 *
 * The fonts read are the platform's own cuts of Inter (packages/ui/scripts). It reads and does not check: a file
 * from anywhere else is not to be given to it.
 */

/** What is known of one font, read once from its file. */
export interface Font {
  /** The PostScript name the file declares, after the subset's tag. */
  name: string;
  bytes: Buffer;
  /** Each table's place in `bytes`, by its tag. */
  tables: Map<string, { offset: number; length: number }>;
  unitsPerEm: number;
  box: [number, number, number, number];
  ascent: number;
  descent: number;
  capHeight: number;
  weight: number;
  numGlyphs: number;
  /** The advance of each glyph, in font units. */
  advances: number[];
  /** Where each glyph's outline starts and ends in the table `glyf`, by its index. */
  outlines: [number, number][];
  /** The glyph of each code point the font maps. */
  glyphOf: Map<number, number>;
}

/** The bytes of one table of the font; a font without it is not one of the platform's cuts. */
export function table(font: Pick<Font, 'bytes' | 'tables'>, tag: string): Buffer {
  const place = font.tables.get(tag);
  if (place === undefined) throw new Error(`The font has no table ${tag}`);
  return font.bytes.subarray(place.offset, place.offset + place.length);
}

/** The glyph of each code point of the font's Unicode map (format 4 or 12 of the table `cmap`). */
function readCmap(cmap: Buffer): Map<number, number> {
  const glyphOf = new Map<number, number>();
  const count = cmap.readUInt16BE(2);
  let format4: number | undefined;
  let format12: number | undefined;
  for (let index = 0; index < count; index += 1) {
    const platform = cmap.readUInt16BE(4 + index * 8);
    const encoding = cmap.readUInt16BE(6 + index * 8);
    const offset = cmap.readUInt32BE(8 + index * 8);
    const format = cmap.readUInt16BE(offset);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    if (format === 12) format12 = offset;
    else if (format === 4) format4 = offset;
  }
  if (format12 !== undefined) {
    const groups = cmap.readUInt32BE(format12 + 12);
    for (let group = 0; group < groups; group += 1) {
      const at = format12 + 16 + group * 12;
      const first = cmap.readUInt32BE(at);
      const last = cmap.readUInt32BE(at + 4);
      const glyph = cmap.readUInt32BE(at + 8);
      for (let code = first; code <= last; code += 1) glyphOf.set(code, glyph + code - first);
    }
    return glyphOf;
  }
  if (format4 === undefined) throw new Error('The font has no Unicode map');
  const segments = cmap.readUInt16BE(format4 + 6) / 2;
  const ends = format4 + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  for (let segment = 0; segment < segments; segment += 1) {
    const last = cmap.readUInt16BE(ends + segment * 2);
    const first = cmap.readUInt16BE(starts + segment * 2);
    const delta = cmap.readInt16BE(deltas + segment * 2);
    const rangeAt = ranges + segment * 2;
    const range = cmap.readUInt16BE(rangeAt);
    for (let code = first; code <= last && code !== 0xffff; code += 1) {
      let glyph: number;
      if (range === 0) {
        glyph = (code + delta) & 0xffff;
      } else {
        const found = cmap.readUInt16BE(rangeAt + range + (code - first) * 2);
        glyph = found === 0 ? 0 : (found + delta) & 0xffff;
      }
      if (glyph !== 0) glyphOf.set(code, glyph);
    }
  }
  return glyphOf;
}

/** A font read from its TrueType bytes, given in base64. */
export function readFont(base64: string, name: string): Font {
  const bytes = Buffer.from(base64, 'base64');
  const tables = new Map<string, { offset: number; length: number }>();
  const count = bytes.readUInt16BE(4);
  for (let index = 0; index < count; index += 1) {
    const at = 12 + index * 16;
    tables.set(bytes.toString('latin1', at, at + 4), {
      offset: bytes.readUInt32BE(at + 8),
      length: bytes.readUInt32BE(at + 12),
    });
  }
  const read = { bytes, tables };
  const head = table(read, 'head');
  const hhea = table(read, 'hhea');
  const maxp = table(read, 'maxp');
  const hmtx = table(read, 'hmtx');
  const loca = table(read, 'loca');
  const os2 = table(read, 'OS/2');
  const numGlyphs = maxp.readUInt16BE(4);
  const metrics = hhea.readUInt16BE(34);
  const advances: number[] = [];
  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    advances.push(hmtx.readUInt16BE(Math.min(glyph, metrics - 1) * 4));
  }
  const long = head.readInt16BE(50) === 1;
  const outlines: [number, number][] = [];
  for (let glyph = 0; glyph < numGlyphs; glyph += 1) {
    const start = long ? loca.readUInt32BE(glyph * 4) : loca.readUInt16BE(glyph * 2) * 2;
    const end = long ? loca.readUInt32BE(glyph * 4 + 4) : loca.readUInt16BE(glyph * 2 + 2) * 2;
    outlines.push([start, end]);
  }
  return {
    name,
    bytes,
    tables,
    unitsPerEm: head.readUInt16BE(18),
    box: [head.readInt16BE(36), head.readInt16BE(38), head.readInt16BE(40), head.readInt16BE(42)],
    ascent: hhea.readInt16BE(4),
    descent: hhea.readInt16BE(6),
    capHeight: os2.readUInt16BE(0) >= 2 ? os2.readInt16BE(88) : hhea.readInt16BE(4),
    weight: os2.readUInt16BE(4),
    numGlyphs,
    advances,
    outlines,
    glyphOf: readCmap(table(read, 'cmap')),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Outlines
// ---------------------------------------------------------------------------------------------------------

/** The flags of a component of a composite glyph that are read here. */
const ARGS_ARE_WORDS = 0x0001;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_X_AND_Y_SCALE = 0x0040;
const HAS_TWO_BY_TWO = 0x0080;

/** The glyphs a composite glyph is drawn from. */
export function componentsOf(outline: Buffer): number[] {
  if (outline.length < 10 || outline.readInt16BE(0) >= 0) return [];
  const found: number[] = [];
  let at = 10;
  for (;;) {
    const flags = outline.readUInt16BE(at);
    found.push(outline.readUInt16BE(at + 2));
    at += 4 + ((flags & ARGS_ARE_WORDS) !== 0 ? 4 : 2);
    if ((flags & HAS_SCALE) !== 0) at += 2;
    else if ((flags & HAS_X_AND_Y_SCALE) !== 0) at += 4;
    else if ((flags & HAS_TWO_BY_TWO) !== 0) at += 8;
    if ((flags & MORE_COMPONENTS) === 0) return found;
  }
}

/** A point of an outline in font units; one that is not `on` the curve bends it. */
export interface OutlinePoint {
  x: number;
  y: number;
  on: boolean;
}

/** The flags of a point of a simple glyph. */
const ON_CURVE = 0x01;
const X_SHORT = 0x02;
const Y_SHORT = 0x04;
const REPEAT = 0x08;
const X_SAME_OR_POSITIVE = 0x10;
const Y_SAME_OR_POSITIVE = 0x20;

/** The coordinates of one axis: each point's difference from the one before, stored in one byte or two. */
function axis(
  outline: Buffer,
  at: number,
  flags: readonly number[],
  short: number,
  same: number,
): { values: number[]; end: number } {
  const values: number[] = [];
  let place = at;
  let value = 0;
  for (const flag of flags) {
    if ((flag & short) !== 0) {
      const step = outline.readUInt8(place);
      place += 1;
      value += (flag & same) !== 0 ? step : -step;
    } else if ((flag & same) === 0) {
      value += outline.readInt16BE(place);
      place += 2;
    }
    values.push(value);
  }
  return { values, end: place };
}

/** The contours of a glyph with an outline of its own. */
function simpleContours(outline: Buffer, count: number): OutlinePoint[][] {
  const ends: number[] = [];
  for (let index = 0; index < count; index += 1) ends.push(outline.readUInt16BE(10 + index * 2));
  let at = 10 + count * 2;
  at += 2 + outline.readUInt16BE(at);
  const points = (ends.at(-1) ?? -1) + 1;
  const flags: number[] = [];
  while (flags.length < points) {
    const flag = outline.readUInt8(at);
    at += 1;
    flags.push(flag);
    if ((flag & REPEAT) !== 0) {
      for (let left = outline.readUInt8(at); left > 0; left -= 1) flags.push(flag);
      at += 1;
    }
  }
  const xs = axis(outline, at, flags, X_SHORT, X_SAME_OR_POSITIVE);
  const ys = axis(outline, xs.end, flags, Y_SHORT, Y_SAME_OR_POSITIVE);
  let start = 0;
  return ends.map((end) => {
    const contour: OutlinePoint[] = [];
    for (let index = start; index <= end; index += 1) {
      contour.push({
        x: xs.values[index] ?? 0,
        y: ys.values[index] ?? 0,
        on: ((flags[index] ?? 0) & ON_CURVE) !== 0,
      });
    }
    start = end + 1;
    return contour;
  });
}

/** The contours of a glyph drawn from others, each part moved and, where the font says so, scaled. */
function compositeContours(font: Font, outline: Buffer): OutlinePoint[][] {
  const contours: OutlinePoint[][] = [];
  const scaleAt = (place: number): number => outline.readInt16BE(place) / 16384;
  let at = 10;
  for (;;) {
    const flags = outline.readUInt16BE(at);
    const part = outline.readUInt16BE(at + 2);
    at += 4;
    const words = (flags & ARGS_ARE_WORDS) !== 0;
    const dx = words ? outline.readInt16BE(at) : outline.readInt8(at);
    const dy = words ? outline.readInt16BE(at + 2) : outline.readInt8(at + 1);
    at += words ? 4 : 2;
    let [xx, xy, yx, yy] = [1, 0, 0, 1];
    if ((flags & HAS_SCALE) !== 0) {
      xx = scaleAt(at);
      yy = xx;
      at += 2;
    } else if ((flags & HAS_X_AND_Y_SCALE) !== 0) {
      xx = scaleAt(at);
      yy = scaleAt(at + 2);
      at += 4;
    } else if ((flags & HAS_TWO_BY_TWO) !== 0) {
      xx = scaleAt(at);
      xy = scaleAt(at + 2);
      yx = scaleAt(at + 4);
      yy = scaleAt(at + 6);
      at += 8;
    }
    for (const contour of contoursOf(font, part)) {
      contours.push(
        contour.map(({ x, y, on }) => ({
          x: xx * x + yx * y + dx,
          y: xy * x + yy * y + dy,
          on,
        })),
      );
    }
    if ((flags & MORE_COMPONENTS) === 0) return contours;
  }
}

/** The contours of a glyph in font units, upwards from the baseline; none for a space. */
export function contoursOf(font: Font, glyph: number): OutlinePoint[][] {
  const [start, end] = font.outlines[glyph] ?? [0, 0];
  if (start === end) return [];
  const outline = table(font, 'glyf').subarray(start, end);
  const count = outline.readInt16BE(0);
  return count < 0 ? compositeContours(font, outline) : simpleContours(outline, count);
}

// ---------------------------------------------------------------------------------------------------------
// Kerning
// ---------------------------------------------------------------------------------------------------------

/** What a pair of glyphs is moved by, in font units; undefined where the rule does not know the first one. */
type PairRule = (first: number, second: number) => number | undefined;

/** The types of a lookup of the table `GPOS` that are read: a pair, and a pair written with a long offset. */
const PAIR_LOOKUP = 2;
const EXTENSION_LOOKUP = 9;
/** The fields of a value record: the advance along the line, and those written before it. */
const X_ADVANCE = 0x0004;
const BEFORE_X_ADVANCE = 0x0003;

/** The bytes of the fields named in `mask`: two for each. */
function fieldBytes(mask: number): number {
  let bytes = 0;
  for (let left = mask; left !== 0; left >>= 1) bytes += (left & 1) * 2;
  return bytes;
}

/** The glyphs a rule is about, each with its place in the rule's list. */
function readCoverage(gpos: Buffer, at: number): Map<number, number> {
  const places = new Map<number, number>();
  const count = gpos.readUInt16BE(at + 2);
  if (gpos.readUInt16BE(at) === 1) {
    for (let index = 0; index < count; index += 1) {
      places.set(gpos.readUInt16BE(at + 4 + index * 2), index);
    }
    return places;
  }
  for (let index = 0; index < count; index += 1) {
    const range = at + 4 + index * 6;
    const first = gpos.readUInt16BE(range);
    const last = gpos.readUInt16BE(range + 2);
    const place = gpos.readUInt16BE(range + 4);
    for (let glyph = first; glyph <= last; glyph += 1) places.set(glyph, place + glyph - first);
  }
  return places;
}

/** The class of each glyph that has one; the others are of class 0. */
function readClasses(gpos: Buffer, at: number): Map<number, number> {
  const classes = new Map<number, number>();
  if (gpos.readUInt16BE(at) === 1) {
    const first = gpos.readUInt16BE(at + 2);
    const count = gpos.readUInt16BE(at + 4);
    for (let index = 0; index < count; index += 1) {
      classes.set(first + index, gpos.readUInt16BE(at + 6 + index * 2));
    }
    return classes;
  }
  const count = gpos.readUInt16BE(at + 2);
  for (let index = 0; index < count; index += 1) {
    const range = at + 4 + index * 6;
    const last = gpos.readUInt16BE(range + 2);
    for (let glyph = gpos.readUInt16BE(range); glyph <= last; glyph += 1) {
      classes.set(glyph, gpos.readUInt16BE(range + 4));
    }
  }
  return classes;
}

/** One subtable of pairs: format 1 lists each pair, format 2 a table of classes by classes. */
function readPairs(gpos: Buffer, at: number): PairRule | undefined {
  const first = gpos.readUInt16BE(at + 4);
  const second = gpos.readUInt16BE(at + 6);
  if ((first & X_ADVANCE) === 0) return undefined;
  const coverage = readCoverage(gpos, at + gpos.readUInt16BE(at + 2));
  const record = fieldBytes(first) + fieldBytes(second);
  const advance = fieldBytes(first & BEFORE_X_ADVANCE);
  if (gpos.readUInt16BE(at) === 1) {
    const sets = new Map<number, Map<number, number>>();
    for (const [glyph, place] of coverage) {
      const set = at + gpos.readUInt16BE(at + 10 + place * 2);
      const pairs = new Map<number, number>();
      const count = gpos.readUInt16BE(set);
      for (let index = 0; index < count; index += 1) {
        const pair = set + 2 + index * (2 + record);
        pairs.set(gpos.readUInt16BE(pair), gpos.readInt16BE(pair + 2 + advance));
      }
      sets.set(glyph, pairs);
    }
    return (one, other) => sets.get(one)?.get(other);
  }
  const ones = readClasses(gpos, at + gpos.readUInt16BE(at + 8));
  const others = readClasses(gpos, at + gpos.readUInt16BE(at + 10));
  const width = gpos.readUInt16BE(at + 14);
  return (one, other) => {
    if (!coverage.has(one)) return undefined;
    const row = ones.get(one) ?? 0;
    const column = others.get(other) ?? 0;
    return gpos.readInt16BE(at + 16 + (row * width + column) * record + advance);
  };
}

/** The numbers of the lookups the feature `kern` names, in the order they apply. */
function kernLookups(gpos: Buffer): number[] {
  const features = gpos.readUInt16BE(6);
  if (features === 0) return [];
  const found = new Set<number>();
  const count = gpos.readUInt16BE(features);
  for (let index = 0; index < count; index += 1) {
    const record = features + 2 + index * 6;
    if (gpos.toString('latin1', record, record + 4) !== 'kern') continue;
    const feature = features + gpos.readUInt16BE(record + 4);
    const lookups = gpos.readUInt16BE(feature + 2);
    for (let each = 0; each < lookups; each += 1) {
      found.add(gpos.readUInt16BE(feature + 4 + each * 2));
    }
  }
  return [...found].sort((one, other) => one - other);
}

/**
 * How far the second glyph of a pair moves towards the first, in font units, as the feature `kern` of the
 * font's table `GPOS` says; 0 for a font cut without it. In each lookup the first subtable that knows the pair
 * decides.
 */
export function kerningOf(font: Font): (first: number, second: number) => number {
  if (!font.tables.has('GPOS')) return () => 0;
  const gpos = table(font, 'GPOS');
  const list = gpos.readUInt16BE(8);
  const lookups = kernLookups(gpos).map((number): PairRule[] => {
    const lookup = list + gpos.readUInt16BE(list + 2 + number * 2);
    const type = gpos.readUInt16BE(lookup);
    const rules: PairRule[] = [];
    const count = gpos.readUInt16BE(lookup + 4);
    for (let index = 0; index < count; index += 1) {
      let at = lookup + gpos.readUInt16BE(lookup + 6 + index * 2);
      let kind = type;
      if (kind === EXTENSION_LOOKUP) {
        kind = gpos.readUInt16BE(at + 2);
        at += gpos.readUInt32BE(at + 4);
      }
      const rule = kind === PAIR_LOOKUP ? readPairs(gpos, at) : undefined;
      if (rule !== undefined) rules.push(rule);
    }
    return rules;
  });
  return (first, second) => {
    let moved = 0;
    for (const rules of lookups) {
      for (const rule of rules) {
        const by = rule(first, second);
        if (by === undefined) continue;
        moved += by;
        break;
      }
    }
    return moved;
  };
}
