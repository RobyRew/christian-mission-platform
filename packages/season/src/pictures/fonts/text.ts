/**
 * Texts set as paths for the pictures of a season (docs/slices/P1-21.md, "Layout"): each letter is its outline
 * from the platform's own cuts of Inter, so no font is installed on a server and no text stands in the drawing
 * as text. A text is measured by the same advances and kerning it is drawn with.
 */
import { contoursOf, type Font, kerningOf, readFont } from '@platform/sheet/truetype';

import { INTER_LINE, INTER_NAME, INTER_SMALL } from './inter-pictures.ts';

/** A font as texts are set in it, with how much closer than drawn its letters stand, in parts of the size. */
export interface Face {
  font: Font;
  kern: (first: number, second: number) => number;
  tracking: number;
}

function faceOf(base64: string, name: string, tracking: number): Face {
  const font = readFont(base64, name);
  return { font, kern: kerningOf(font), tracking };
}

export interface Faces {
  /** The season's name, tracked as the site's display text is (`--mp-tracking-display`). */
  name: Face;
  /** The same for a name of more than three lines, whose letters are small and stand wider (`--mp-tracking-heading`). */
  long: Face;
  /** The lines under the name, and the small ones. */
  line: Face;
  small: Face;
}

let faces: Faces | undefined;

/** The faces, read at their first use. */
export function facesRead(): Faces {
  const name = faces?.name ?? faceOf(INTER_NAME, 'Inter-Name', -0.035);
  faces ??= {
    name,
    long: { ...name, tracking: -0.02 },
    line: faceOf(INTER_LINE, 'Inter-Line', -0.02),
    small: faceOf(INTER_SMALL, 'Inter-Small', -0.01),
  };
  return faces;
}

/** The cedilla letters older keyboards type, and the Romanian ones they stand for. */
const COMMA_BELOW: Readonly<Record<string, string>> = { Ş: 'Ș', ş: 'ș', Ţ: 'Ț', ţ: 'ț' };

/** The letters of neighbouring languages with a stroke or without a dot, which Unicode does not take apart. */
const BASE_LETTERS: Readonly<Record<string, string>> = {
  Ł: 'L',
  ł: 'l',
  Đ: 'D',
  đ: 'd',
  Ħ: 'H',
  ħ: 'h',
  Ŧ: 'T',
  ŧ: 't',
  ı: 'i',
};

/** A mark some programs write before a text. It has no width, and the language counts it among the spaces. */
const BYTE_ORDER_MARK = '\ufeff';

/**
 * A text as it can be drawn: composed letters, and each character the font lacks written by its base letter, or
 * left out when the font lacks that too. A text in letters the font has none of comes out empty.
 */
export function drawable(face: Face, text: string): string {
  const known = (character: string): boolean =>
    face.font.glyphOf.has(character.codePointAt(0) ?? 0);
  return Array.from(text.normalize('NFC'), (character) => {
    if (character === BYTE_ORDER_MARK) return '';
    // A thin space stays one, and a space that does not break stays with its words.
    if (/\s/u.test(character)) return known(character) ? character : ' ';
    const letter = COMMA_BELOW[character] ?? character;
    if (known(letter)) return letter;
    const bare = Array.from(
      letter.normalize('NFKD').replace(/\p{M}/gu, ''),
      (part) => BASE_LETTERS[part] ?? part,
    );
    return bare.every(known) ? bare.join('') : '';
  })
    .join('')
    .replace(/ +/g, ' ')
    .trim();
}

function glyphsOf(face: Face, text: string): number[] {
  return Array.from(text, (character) => face.font.glyphOf.get(character.codePointAt(0) ?? 0) ?? 0);
}

/** Each glyph of a line with where it begins, in parts of the size, and the width of the whole. */
function placed(
  face: Face,
  text: string,
): { glyphs: { glyph: number; at: number }[]; width: number } {
  const { font, kern, tracking } = face;
  const glyphs = glyphsOf(face, text);
  let at = 0;
  const places = glyphs.map((glyph, index) => {
    const place = { glyph, at };
    const next = glyphs[index + 1];
    at += (font.advances[glyph] ?? 0) / font.unitsPerEm;
    if (next !== undefined) at += kern(glyph, next) / font.unitsPerEm + tracking;
    return place;
  });
  return { glyphs: places, width: at };
}

/** The width of a line of drawable text at `size`. */
export function widthOf(face: Face, text: string, size: number): number {
  return placed(face, text).width * size;
}

const rounded = (value: number): string => String(Math.round(value * 100) / 100);

/** A line of drawable text as the data of one SVG path, its baseline at `y`. */
export function linePath(face: Face, text: string, x: number, y: number, size: number): string {
  const scale = size / face.font.unitsPerEm;
  let data = '';
  for (const { glyph, at } of placed(face, text).glyphs) {
    const left = x + at * size;
    const point = (from: { x: number; y: number }): string =>
      `${rounded(left + from.x * scale)} ${rounded(y - from.y * scale)}`;
    for (const contour of contoursOf(face.font, glyph)) {
      // The curves are quadratic: between two points off the curve stands one on it, halfway, that the font
      // leaves out. A contour is drawn from one of its points on the curve.
      const middle = (one: { x: number; y: number }, other: { x: number; y: number }) => ({
        x: (one.x + other.x) / 2,
        y: (one.y + other.y) / 2,
        on: true,
      });
      const first = contour.findIndex((each) => each.on);
      const last = contour.at(-1);
      const [zero] = contour;
      if (last === undefined || zero === undefined) continue;
      const points =
        first < 0
          ? [middle(last, zero), ...contour]
          : [...contour.slice(first), ...contour.slice(0, first)];
      const [start] = points;
      if (start === undefined) continue;
      data += `M${point(start)}`;
      for (let index = 1; index < points.length; index += 1) {
        const here = points[index];
        if (here === undefined) continue;
        if (here.on) {
          data += `L${point(here)}`;
          continue;
        }
        const next = points[index + 1] ?? start;
        data += `Q${point(here)} ${point(next.on ? next : middle(here, next))}`;
        if (next.on) index += 1;
      }
      data += 'Z';
    }
  }
  return data;
}

// ---------------------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------------------

/** A short word in small letters ("de", "în", "the") belongs to the word after it: a line that ends in one costs this. */
const LOOSE_END = 0.35;

function endsLoose(word: string): boolean {
  return word.length <= 3 && /^\p{Ll}+$/u.test(word);
}

/**
 * The words in as few lines as `width` takes, and of all such ways the one with the most even lines; null when a
 * word alone is wider.
 */
function evenLines(
  face: Face,
  words: readonly string[],
  size: number,
  width: number,
): string[] | null {
  /** The best way to set the words from `from` on, by that index: how many lines, what it costs, where it breaks. */
  const best: ({ lines: number; cost: number; end: number } | undefined)[] = [];
  best[words.length] = { lines: 0, cost: 0, end: words.length };
  for (let from = words.length - 1; from >= 0; from -= 1) {
    for (let end = from + 1; end <= words.length; end += 1) {
      const wide = widthOf(face, words.slice(from, end).join(' '), size);
      if (wide > width) break;
      const rest = best[end];
      if (rest === undefined) continue;
      const slack = 1 - wide / width;
      const loose = end < words.length && endsLoose(words[end - 1] ?? '') ? LOOSE_END : 0;
      const way = { lines: rest.lines + 1, cost: rest.cost + slack * slack + loose, end };
      const held = best[from];
      if (
        held === undefined ||
        way.lines < held.lines ||
        (way.lines === held.lines && way.cost < held.cost)
      ) {
        best[from] = way;
      }
    }
  }
  if (best[0] === undefined) return null;
  const lines: string[] = [];
  for (let from = 0; from < words.length;) {
    const end = best[from]?.end ?? words.length;
    lines.push(words.slice(from, end).join(' '));
    from = end;
  }
  return lines;
}

/** The words with each one wider than `width` broken into pieces that are not. */
function broken(face: Face, words: readonly string[], size: number, width: number): string[] {
  return words.flatMap((word) => {
    const pieces: string[] = [];
    let piece = '';
    for (const character of word) {
      if (piece !== '' && widthOf(face, piece + character, size) > width) {
        pieces.push(piece);
        piece = '';
      }
      piece += character;
    }
    return [...pieces, piece];
  });
}

export interface SetText {
  size: number;
  lines: string[];
}

/** One way of setting a text: a size, and the most lines it may take at that size. */
export interface Step {
  size: number;
  lines: number;
}

/** The steps from one size down to another, 4 px at a time and the last one among them, each of `lines` lines. */
export function steps(from: number, to: number, lines: number): Step[] {
  const sizes: Step[] = [];
  for (let size = from; size > to; size -= 4) sizes.push({ size, lines });
  return [...sizes, { size: to, lines }];
}

function wordsOf(face: Face, text: string): string[] {
  return drawable(face, text)
    .split(' ')
    .filter((word) => word !== '');
}

/** A text set at the first step it fits; null when it fits none. */
export function tryText(
  face: Face,
  text: string,
  width: number,
  ways: readonly Step[],
): SetText | null {
  const words = wordsOf(face, text);
  for (const { size, lines: most } of ways) {
    const lines = evenLines(face, words, size, width);
    if (lines !== null && lines.length <= most) return { size, lines };
  }
  return null;
}

/**
 * A text set at the first step it fits. Past the last step nothing is cut: the text takes as many lines as it
 * needs at the last size, and a word wider than the line is broken.
 */
export function fitText(face: Face, text: string, width: number, ways: readonly Step[]): SetText {
  const fitted = tryText(face, text, width, ways);
  if (fitted !== null) return fitted;
  const words = wordsOf(face, text);
  const size = ways.at(-1)?.size ?? 0;
  const lines = evenLines(face, broken(face, words, size, width), size, width);
  return { size, lines: lines ?? words };
}

// ---------------------------------------------------------------------------------------------------------
// The space between lines
// ---------------------------------------------------------------------------------------------------------

/** A contour of a line as the box around it, in parts of the size, upwards from the baseline. */
interface InkBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function inkOf(face: Face, line: string): InkBox[] {
  const em = face.font.unitsPerEm;
  return placed(face, line).glyphs.flatMap(({ glyph, at }) =>
    contoursOf(face.font, glyph).map((contour) => ({
      left: at + Math.min(...contour.map((point) => point.x)) / em,
      right: at + Math.max(...contour.map((point) => point.x)) / em,
      top: Math.max(...contour.map((point) => point.y)) / em,
      bottom: Math.min(...contour.map((point) => point.y)) / em,
    })),
  );
}

/** The least space between the ink of two lines, and how far beside a letter still counts as under it. */
const CLEAR_BETWEEN = 0.085;
const CLEAR_BESIDE = 0.05;

/**
 * The distance between the baselines of a block of lines, in parts of the size: `tight`, or what the letters
 * that meet ask for. The comma of a Ț over a tall letter, or a hat under a tail, opens the whole block evenly;
 * lines whose tails fall into gaps stay tight.
 */
export function leadingOf(face: Face, lines: readonly string[], tight: number): number {
  let leading = tight;
  // As the lines are drawn: each with its ink at the margin.
  const inks = lines.map((line) => {
    const indent = indentOf(face, line);
    return inkOf(face, line).map((box) => ({
      ...box,
      left: box.left - indent,
      right: box.right - indent,
    }));
  });
  for (const [index, under] of inks.entries()) {
    for (const above of inks[index - 1] ?? []) {
      for (const below of under) {
        const meet =
          above.left - CLEAR_BESIDE < below.right && below.left - CLEAR_BESIDE < above.right;
        if (meet) leading = Math.max(leading, below.top - above.bottom + CLEAR_BETWEEN);
      }
    }
  }
  return leading;
}

/** A mark over a letter stands above this height, in parts of the size. */
const MARKS_FROM = 0.6;

/**
 * How far from its place the ink of a line begins, in parts of the size: a letter's own space before it. The hat
 * of an Î, wider than its letter, does not count.
 */
export function indentOf(face: Face, line: string): number {
  const ink = inkOf(face, line)
    .filter((box) => box.bottom < MARKS_FROM)
    .map((box) => box.left);
  return ink.length === 0 ? 0 : Math.min(...ink);
}

/** How far the ink of a line reaches under its baseline, in parts of the size. */
export function depthOf(face: Face, line: string): number {
  return Math.max(0, ...inkOf(face, line).map((box) => -box.bottom));
}

/** The height of a capital, in parts of the size. */
export function capHeight(face: Face): number {
  return face.font.capHeight / face.font.unitsPerEm;
}
