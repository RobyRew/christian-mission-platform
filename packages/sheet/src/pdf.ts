/**
 * Pages as a PDF (docs/slices/P3-04.md, choice 11: the report of a season's money), written with no package
 * but Node's own `zlib` and `crypto`. It writes and does not read.
 *
 * What to know before changing it:
 *
 * - The text is set in Inter, regular and semibold (docs/slices/P4-09.md), embedded in each file as a
 *   TrueType font of its own (`CIDFontType2`, encoding `Identity-H`): a code of the text is the glyph's index
 *   in the font, two bytes. Only the glyphs a document uses are kept in the file it embeds (the others are
 *   emptied, so every index stays where the font has it), with their widths from the font and a `ToUnicode`
 *   map, so that a reader copies and searches the words as they were written. The fonts are cut by
 *   packages/ui/scripts/cut-report-font.ts with the letters of English, Romanian and Spanish.
 * - A character the font has no glyph for is written without its mark when its bare letters are in the font
 *   (`glyphsOf`), else as `?`; a control character is dropped. Nothing is shaped: no kerning, no ligature.
 * - Widths are the fonts' own advances, in thousandths of the size; they are what right-aligned amounts and
 *   wrapped lines are measured by (`textWidth`, `wrapText`), and what the file declares, rounded alike.
 * - Places are in points from the top left of an A4 page, as a page is laid out; the writer turns them into
 *   the PDF's own, from the bottom left.
 * - Each page's drawing is one stream, compressed; the cross-reference table counts bytes, so every part is
 *   written as Latin-1 bytes and measured as such. The file holds no moment of its own: the same pages give
 *   the same bytes (the subset's name is drawn from the glyphs it holds).
 */
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

import { INTER_REGULAR, INTER_SEMIBOLD } from './fonts/inter-report.ts';

/** An A4 page, in points. */
export const PAGE_WIDTH = 595.28;
export const PAGE_HEIGHT = 841.89;

/** A grey from 0 (black) to 1 (white). */
type Grey = number;

export type PdfItem =
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      size: number;
      bold?: boolean | undefined;
      /** `right`: `x` is where the text ends. */
      align?: 'left' | 'right' | undefined;
      grey?: Grey | undefined;
    }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width?: number; grey?: Grey }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; grey: Grey };

export interface PdfPage {
  items: readonly PdfItem[];
}

// ---------------------------------------------------------------------------------------------------------
// The font: the tables of a TrueType file the writer reads
// ---------------------------------------------------------------------------------------------------------

/** What the writer knows of one font, read once from its file. */
interface Font {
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

/** The tables a TrueType font needs to be drawn, and the ones its file may carry for its instructions. */
const KEPT_TABLES = [
  'OS/2',
  'cmap',
  'cvt ',
  'fpgm',
  'glyf',
  'head',
  'hhea',
  'hmtx',
  'loca',
  'maxp',
  'name',
  'post',
  'prep',
];

function table(font: Pick<Font, 'bytes' | 'tables'>, tag: string): Buffer {
  const place = font.tables.get(tag);
  if (place === undefined) throw new Error(`The report font has no table ${tag}`);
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
  if (format4 === undefined) throw new Error('The report font has no Unicode map');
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
function readFont(base64: string, name: string): Font {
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

let fonts: { regular: Font; bold: Font } | undefined;

/** The two fonts, read at their first use. */
function fontsRead(): { regular: Font; bold: Font } {
  fonts ??= {
    regular: readFont(INTER_REGULAR, 'Inter-Regular'),
    bold: readFont(INTER_SEMIBOLD, 'Inter-SemiBold'),
  };
  return fonts;
}

function fontOf(bold: boolean): Font {
  const read = fontsRead();
  return bold ? read.bold : read.regular;
}

// ---------------------------------------------------------------------------------------------------------
// Characters as glyphs, and their widths
// ---------------------------------------------------------------------------------------------------------

/** A glyph and the text it stands for, for the map that turns it back into words. */
export interface Glyph {
  glyph: number;
  text: string;
}

/**
 * A text as the glyphs of the font (bold or not): a character the font lacks without its mark when its bare
 * letters are in the font, else `?`; a control character is dropped.
 */
export function glyphsOf(text: string, bold = false): Glyph[] {
  const font = fontOf(bold);
  const glyphs: Glyph[] = [];
  const question = font.glyphOf.get(0x3f) ?? 0;
  for (const character of text) {
    if (/\p{Cc}/u.test(character)) continue;
    const direct = font.glyphOf.get(character.codePointAt(0) ?? 0);
    if (direct !== undefined) {
      glyphs.push({ glyph: direct, text: character });
      continue;
    }
    const bare = Array.from(character.normalize('NFD').replace(/\p{M}/gu, ''));
    const folded = bare.map((each) => font.glyphOf.get(each.codePointAt(0) ?? 0));
    if (bare.length > 0 && folded.every((glyph) => glyph !== undefined)) {
      for (const [index, glyph] of folded.entries())
        glyphs.push({ glyph, text: bare[index] ?? '' });
    } else {
      glyphs.push({ glyph: question, text: '?' });
    }
  }
  return glyphs;
}

/** A glyph's advance in thousandths of the size, rounded as the file declares it. */
function advanceOf(font: Font, glyph: number): number {
  return Math.round(((font.advances[glyph] ?? 0) * 1000) / font.unitsPerEm);
}

/** The width of a text in points at `size`. */
export function textWidth(text: string, size: number, bold = false): number {
  const font = fontOf(bold);
  let thousandths = 0;
  for (const { glyph } of glyphsOf(text, bold)) thousandths += advanceOf(font, glyph);
  return (thousandths * size) / 1000;
}

/** A text broken at its spaces into lines no wider than `width`; a word wider than that stands alone. */
export function wrapText(text: string, size: number, width: number, bold = false): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter((each) => each !== '')) {
      const tried = line === '' ? word : `${line} ${word}`;
      if (line !== '' && textWidth(tried, size, bold) > width) {
        lines.push(line);
        line = word;
      } else {
        line = tried;
      }
    }
    lines.push(line);
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------------------
// The font a document embeds: its glyphs alone
// ---------------------------------------------------------------------------------------------------------

/** The flags of a component of a composite glyph that the subset reads. */
const ARGS_ARE_WORDS = 0x0001;
const HAS_SCALE = 0x0008;
const MORE_COMPONENTS = 0x0020;
const HAS_X_AND_Y_SCALE = 0x0040;
const HAS_TWO_BY_TWO = 0x0080;

/** The glyphs a composite glyph is drawn from. */
function componentsOf(outline: Buffer): number[] {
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

/** The used glyphs and every glyph they are drawn from, `.notdef` among them. */
function glyphsKept(font: Font, used: ReadonlySet<number>): Set<number> {
  const glyf = table(font, 'glyf');
  const kept = new Set<number>();
  const waiting = [0, ...used];
  for (let glyph = waiting.pop(); glyph !== undefined; glyph = waiting.pop()) {
    if (kept.has(glyph)) continue;
    kept.add(glyph);
    const [start, end] = font.outlines[glyph] ?? [0, 0];
    for (const part of componentsOf(glyf.subarray(start, end))) {
      if (!kept.has(part)) waiting.push(part);
    }
  }
  return kept;
}

/** The sum of a table as TrueType counts it: its bytes as 32-bit words, padded with zeros. */
function checksum(bytes: Buffer): number {
  let sum = 0;
  for (let at = 0; at < bytes.length; at += 4) {
    const word =
      ((bytes[at] ?? 0) << 24) |
      ((bytes[at + 1] ?? 0) << 16) |
      ((bytes[at + 2] ?? 0) << 8) |
      (bytes[at + 3] ?? 0);
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum;
}

function padded(bytes: Buffer): Buffer {
  const extra = (4 - (bytes.length % 4)) % 4;
  return extra === 0 ? bytes : Buffer.concat([bytes, Buffer.alloc(extra)]);
}

/**
 * The font's file holding the outlines of `kept` alone: every other glyph is emptied, so that each keeps its
 * index; the table of places is written long, and `post` keeps no glyph name.
 */
function subsetFile(font: Font, kept: ReadonlySet<number>): Buffer {
  const glyf = table(font, 'glyf');
  const outlines: Buffer[] = [];
  const loca = Buffer.alloc((font.numGlyphs + 1) * 4);
  let offset = 0;
  for (let glyph = 0; glyph < font.numGlyphs; glyph += 1) {
    loca.writeUInt32BE(offset, glyph * 4);
    if (!kept.has(glyph)) continue;
    const [start, end] = font.outlines[glyph] ?? [0, 0];
    const outline = padded(Buffer.from(glyf.subarray(start, end)));
    outlines.push(outline);
    offset += outline.length;
  }
  loca.writeUInt32BE(offset, font.numGlyphs * 4);

  const head = Buffer.from(table(font, 'head'));
  head.writeUInt32BE(0, 8);
  head.writeInt16BE(1, 50);
  const post = Buffer.from(table(font, 'post').subarray(0, 32));
  post.writeUInt32BE(0x00030000, 0);

  const written = new Map<string, Buffer>();
  for (const tag of KEPT_TABLES) {
    if (!font.tables.has(tag)) continue;
    if (tag === 'glyf') written.set(tag, Buffer.concat(outlines));
    else if (tag === 'loca') written.set(tag, loca);
    else if (tag === 'head') written.set(tag, head);
    else if (tag === 'post') written.set(tag, post);
    else written.set(tag, Buffer.from(table(font, tag)));
  }

  const count = written.size;
  const power = 2 ** Math.floor(Math.log2(count));
  const directory = Buffer.alloc(12 + count * 16);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(count, 4);
  directory.writeUInt16BE(power * 16, 6);
  directory.writeUInt16BE(Math.log2(power), 8);
  directory.writeUInt16BE(count * 16 - power * 16, 10);
  const bodies: Buffer[] = [];
  let at = directory.length;
  let headAt = 0;
  for (const [index, [tag, body]] of [...written.entries()].entries()) {
    const record = 12 + index * 16;
    directory.write(tag, record, 'latin1');
    directory.writeUInt32BE(checksum(body), record + 4);
    directory.writeUInt32BE(at, record + 8);
    directory.writeUInt32BE(body.length, record + 12);
    if (tag === 'head') headAt = at;
    const placed = padded(body);
    bodies.push(placed);
    at += placed.length;
  }
  const file = Buffer.concat([directory, ...bodies]);
  file.writeUInt32BE((0xb1b0afba - checksum(file)) >>> 0, headAt + 8);
  return file;
}

/** Six capital letters naming a subset, drawn from its glyphs, as a PDF names an embedded subset. */
function subsetTag(font: Font, kept: ReadonlySet<number>): string {
  const digest = createHash('sha256')
    .update(`${font.name}:${[...kept].sort((a, b) => a - b).join(',')}`)
    .digest();
  return Array.from(digest.subarray(0, 6), (byte) => String.fromCharCode(65 + (byte % 26))).join(
    '',
  );
}

/** A text as UTF-16BE in hexadecimal, as a `ToUnicode` map and a hexadecimal string write it. */
function utf16Hex(text: string): string {
  let hex = '';
  for (let index = 0; index < text.length; index += 1) {
    hex += text.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function glyphHex(glyph: number): string {
  return glyph.toString(16).toUpperCase().padStart(4, '0');
}

/** The map from each glyph a document uses back to the text it stands for. */
function toUnicode(texts: ReadonlyMap<number, string>): string {
  const lines = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
  ];
  const entries = [...texts.entries()].sort(([a], [b]) => a - b);
  for (let start = 0; start < entries.length; start += 100) {
    const block = entries.slice(start, start + 100);
    lines.push(`${String(block.length)} beginbfchar`);
    for (const [glyph, text] of block) lines.push(`<${glyphHex(glyph)}> <${utf16Hex(text)}>`);
    lines.push('endbfchar');
  }
  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return lines.join('\n');
}

/** The widths a CID font declares: runs of consecutive glyphs, each with its widths. */
function widthsArray(font: Font, glyphs: readonly number[]): string {
  const sorted = [...glyphs].sort((a, b) => a - b);
  const parts: string[] = [];
  let run: number[] = [];
  let first = -1;
  for (const glyph of sorted) {
    if (run.length > 0 && glyph !== first + run.length) {
      parts.push(`${String(first)} [${run.join(' ')}]`);
      run = [];
    }
    if (run.length === 0) first = glyph;
    run.push(advanceOf(font, glyph));
  }
  if (run.length > 0) parts.push(`${String(first)} [${run.join(' ')}]`);
  return `[${parts.join(' ')}]`;
}

// ---------------------------------------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------------------------------------

/** A number as a PDF writes it: at most two decimals, no exponent. */
function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isFinite(rounded) ? String(rounded) : '0';
}

/** The glyphs used by each font of a document, with the text of each. */
interface Used {
  regular: Map<number, string>;
  bold: Map<number, string>;
}

function drawing(page: PdfPage, used: Used): string {
  const parts: string[] = [];
  for (const item of page.items) {
    switch (item.kind) {
      case 'rect':
        parts.push(
          `${num(item.grey)} g ${num(item.x)} ${num(PAGE_HEIGHT - item.y - item.height)} ` +
            `${num(item.width)} ${num(item.height)} re f 0 g`,
        );
        break;
      case 'line':
        parts.push(
          `${num(item.grey ?? 0)} G ${num(item.width ?? 0.5)} w ${num(item.x1)} ${num(PAGE_HEIGHT - item.y1)} m ` +
            `${num(item.x2)} ${num(PAGE_HEIGHT - item.y2)} l S 0 G`,
        );
        break;
      case 'text': {
        const bold = item.bold === true;
        const glyphs = glyphsOf(item.text, bold);
        const texts = bold ? used.bold : used.regular;
        for (const { glyph, text } of glyphs) if (!texts.has(glyph)) texts.set(glyph, text);
        const x = item.align === 'right' ? item.x - textWidth(item.text, item.size, bold) : item.x;
        parts.push(
          `BT ${num(item.grey ?? 0)} g /${bold ? 'F2' : 'F1'} ${num(item.size)} Tf ` +
            `${num(x)} ${num(PAGE_HEIGHT - item.y)} Td <${glyphs.map((each) => glyphHex(each.glyph)).join('')}> Tj ET 0 g`,
        );
        break;
      }
    }
  }
  return parts.join('\n');
}

/** The objects of one embedded font, from `first` on: the font, its CID font, descriptor, file and map. */
function fontObjects(font: Font, texts: ReadonlyMap<number, string>, first: number): Buffer[] {
  const latin = (value: string): Buffer => Buffer.from(value, 'latin1');
  const scale = (units: number): string => num((units * 1000) / font.unitsPerEm);
  const kept = glyphsKept(font, new Set(texts.keys()));
  const name = `${subsetTag(font, kept)}+${font.name}`;
  const file = subsetFile(font, kept);
  const packedFile = deflateSync(file);
  const map = deflateSync(Buffer.from(toUnicode(texts), 'latin1'));
  const [cid, descriptor, fontFile, unicode] = [first + 1, first + 2, first + 3, first + 4];
  const stemV = Math.round(10 + (220 * (font.weight - 50)) / 900);
  return [
    latin(
      `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H ` +
        `/DescendantFonts [${String(cid)} 0 R] /ToUnicode ${String(unicode)} 0 R >>`,
    ),
    latin(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} ` +
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ' +
        `/FontDescriptor ${String(descriptor)} 0 R /DW ${String(advanceOf(font, 0))} ` +
        `/W ${widthsArray(font, [...texts.keys()])} /CIDToGIDMap /Identity >>`,
    ),
    latin(
      `<< /Type /FontDescriptor /FontName /${name} /Flags 32 ` +
        `/FontBBox [${font.box.map(scale).join(' ')}] /ItalicAngle 0 /Ascent ${scale(font.ascent)} ` +
        `/Descent ${scale(font.descent)} /CapHeight ${scale(font.capHeight)} /StemV ${String(stemV)} ` +
        `/FontFile2 ${String(fontFile)} 0 R >>`,
    ),
    Buffer.concat([
      latin(
        `<< /Length ${String(packedFile.length)} /Length1 ${String(file.length)} /Filter /FlateDecode >>\nstream\n`,
      ),
      packedFile,
      latin('\nendstream'),
    ]),
    Buffer.concat([
      latin(`<< /Length ${String(map.length)} /Filter /FlateDecode >>\nstream\n`),
      map,
      latin('\nendstream'),
    ]),
  ];
}

/** The bytes of the pages as a PDF, its title in its information. At least one page is written. */
export function writePdf(
  pages: readonly PdfPage[],
  info: { title: string },
): Uint8Array<ArrayBuffer> {
  const drawn = pages.length === 0 ? [{ items: [] }] : pages;
  const text = (value: string): Buffer => Buffer.from(value, 'latin1');
  const used: Used = { regular: new Map(), bold: new Map() };
  const streams = drawn.map((page) => deflateSync(Buffer.from(drawing(page, used), 'latin1')));

  // 1 the catalogue, 2 the pages, 3 the information, then five objects per font used, then two per page.
  const objects: Buffer[] = [];
  const named: string[] = [];
  let next = 4;
  const fontParts: Buffer[] = [];
  for (const [resource, bold] of [
    ['F1', false],
    ['F2', true],
  ] as const) {
    const texts = bold ? used.bold : used.regular;
    if (texts.size === 0) continue;
    named.push(`/${resource} ${String(next)} 0 R`);
    fontParts.push(...fontObjects(fontOf(bold), texts, next));
    next += 5;
  }
  const pageIds = drawn.map((_, index) => next + index * 2);
  objects.push(text('<< /Type /Catalog /Pages 2 0 R >>'));
  objects.push(
    text(
      `<< /Type /Pages /Kids [${pageIds.map((id) => `${String(id)} 0 R`).join(' ')}] ` +
        `/Count ${String(drawn.length)} >>`,
    ),
  );
  objects.push(text(`<< /Title <FEFF${utf16Hex(info.title)}> >>`));
  objects.push(...fontParts);
  for (const [index, stream] of streams.entries()) {
    const id = pageIds[index] ?? 0;
    objects.push(
      text(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(PAGE_WIDTH)} ${num(PAGE_HEIGHT)}] ` +
          `/Resources << /Font << ${named.join(' ')} >> >> /Contents ${String(id + 1)} 0 R >>`,
      ),
    );
    objects.push(
      Buffer.concat([
        text(`<< /Length ${String(stream.length)} /Filter /FlateDecode >>\nstream\n`),
        stream,
        text('\nendstream'),
      ]),
    );
  }

  const chunks: Buffer[] = [text('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(offset);
    const whole = Buffer.concat([text(`${String(index + 1)} 0 obj\n`), body, text('\nendobj\n')]);
    chunks.push(whole);
    offset += whole.length;
  }
  const xref = [
    'xref',
    `0 ${String(objects.length + 1)}`,
    '0000000000 65535 f ',
    ...offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${String(objects.length + 1)} /Root 1 0 R /Info 3 0 R >>`,
    'startxref',
    String(offset),
    '%%EOF',
    '',
  ].join('\n');
  chunks.push(text(xref));
  const whole = Buffer.concat(chunks);
  const bytes = new Uint8Array(whole.length);
  bytes.set(whole);
  return bytes;
}
