/**
 * The drawing of a season's picture as one SVG made of paths (docs/slices/P1-21.md, "The pictures"): where each line
 * of `pictureLines` stands, and what is drawn behind it. The worker alone imports this module. A picture over a
 * photograph is the SVG with an opening the photograph shows through; `drawPicture` of `@platform/media/process`
 * lays one over the other and writes the JPEG.
 *
 * Every line is measured before anything is drawn, and the shapes take the room the words leave: a long name makes
 * the sun smaller, never the name shorter.
 */
import { createHash } from 'node:crypto';

import type { Box } from '@platform/media/crop';

import {
  capHeight,
  depthOf,
  drawable,
  type Face,
  facesRead,
  fitText,
  indentOf,
  leadingOf,
  linePath,
  type SetText,
  steps,
  tryText,
  widthOf,
} from './fonts/text.ts';
import { PICTURE_FORMATS, type PictureFormat, type PictureStyle } from './formats.ts';
import { qrModules, QUIET_MODULES } from './qr.ts';
import type { PictureLine } from './words.ts';

// theme-lint-allow-start: an SVG drawn for a file reads no custom property; a test compares each with tokens.css
/** The colours of a picture, by the token each is written from. */
export const COLOURS = {
  /** `--ground`, the canvas. */
  ground: '#fbf8f3',
  /** `--ink`. */
  ink: '#1d1d1f',
  /** `--mp-brand`. */
  brand: '#f8981d',
  /** `--panel`: the tile a code is read on. */
  panel: '#ffffff',
} as const;
// theme-lint-allow-end

type Colour = string;

/** `share` of the second colour in the first, both as `#rrggbb`. */
function mix(one: Colour, other: Colour, share: number): Colour {
  const channel = (at: number): string =>
    Math.round(
      Number.parseInt(one.slice(at, at + 2), 16) * (1 - share) +
        Number.parseInt(other.slice(at, at + 2), 16) * share,
    )
      .toString(16)
      .padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

// ---------------------------------------------------------------------------------------------------------
// Measures ("Layout")
// ---------------------------------------------------------------------------------------------------------

interface Measures {
  margin: number;
  /** Kept free of words at the top and at the foot. */
  top: number;
  foot: number;
  mark: number;
  organisation: number;
  /** From the mark to the name. */
  gap: number;
  /** The sizes of the name: the first and the last at which it takes three lines, then the smallest. */
  name: readonly [number, number, number];
  photoName: readonly [number, number, number];
  /** Days and place. */
  facts: number;
}

const TALL = { margin: 80, mark: 56, organisation: 32 } as const;

const MEASURES: Readonly<Record<PictureFormat, Measures>> = {
  link: {
    margin: 64,
    top: 64,
    foot: 64,
    mark: 44,
    organisation: 26,
    gap: 40,
    name: [84, 48, 26],
    photoName: [76, 44, 26],
    facts: 0,
  },
  story: {
    ...TALL,
    top: 250,
    foot: 340,
    gap: 84,
    name: [140, 64, 36],
    photoName: [112, 56, 36],
    facts: 52,
  },
  post: {
    ...TALL,
    top: 80,
    foot: 80,
    gap: 68,
    name: [140, 64, 36],
    photoName: [112, 56, 36],
    facts: 52,
  },
  square: {
    ...TALL,
    top: 80,
    foot: 80,
    gap: 52,
    name: [116, 64, 36],
    photoName: [96, 56, 36],
    facts: 44,
  },
};

const STATE = 40;
const ADDRESS = 36;
/** The tile of a code, and the corners of what is drawn. */
const TILE = 200;
const TILE_CORNER = 28;
/** The smallest size the days and the place step down to, and then an organisation's name. */
const FACT_LEAST = 36;
/** The size of the days and the place at most, as a part of the name's. */
const FACT_SHARE = 0.94;
const ORGANISATION_LEAST = 20;
/**
 * The lines of a name, close together as the site's largest text, and those of a name of more than three lines;
 * `leadingOf` opens them where letters meet.
 */
const NAME_LEADING = 0.94;
const LONG_LEADING = 1.12;
const FACT_LEADING = 1.24;
/** How much larger the mark is on the organisation's card. */
const CARD_MARK = 1.8;

/** A name set as large as it fits: three lines, then six at the last size and below it. */
function setName(
  text: string,
  width: number,
  [from, to, least]: readonly [number, number, number],
): SetText & { face: Face; leading: number } {
  const { name, long } = facesRead();
  const short = tryText(name, text, width, steps(from, to, 3));
  const face = short === null ? long : name;
  const set = short ?? fitText(long, text, width, steps(to, least, 6));
  const tight = short === null ? LONG_LEADING : NAME_LEADING;
  return { ...set, face, leading: leadingOf(face, set.lines, tight) };
}

// ---------------------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------------------

/** A block of lines at its place: the baseline of the first, and the distance to the next. */
interface Block extends SetText {
  face: Face;
  x: number;
  baseline: number;
  leading: number;
}

function heightOf(size: number, leading: number, count: number): number {
  return Math.max(0, count - 1) * size * leading;
}

function lastBaseline(block: Block): number {
  return block.baseline + heightOf(block.size, block.leading, block.lines.length);
}

function blockWidth(block: Block): number {
  return Math.max(0, ...block.lines.map((line) => widthOf(block.face, line, block.size)));
}

function drawBlock(block: Block, colour: Colour): string {
  const data = block.lines
    .map((line, index) =>
      linePath(
        block.face,
        line,
        // Each line begins with its ink at the margin, whatever space its first letter keeps before it.
        block.x - indentOf(block.face, line) * block.size,
        block.baseline + index * block.size * block.leading,
        block.size,
      ),
    )
    .join('');
  return `<path d="${data}" fill="${colour}"/>`;
}

/** The ink of each line as a box, for what must not touch it. */
function boxesOf(block: Block): Box[] {
  const height = capHeight(block.face) * block.size;
  return block.lines.map((line, index) => {
    const baseline = block.baseline + index * block.size * block.leading;
    return {
      left: block.x,
      top: baseline - height,
      width: widthOf(block.face, line, block.size),
      height: height + depthOf(block.face, line) * block.size,
    };
  });
}

type Lines = Partial<Record<PictureLine, string>>;

/** The name under the mark, and the days and the place under the name: what is read first. */
interface Heading {
  mark: { x: number; y: number; side: number };
  /** Beside the mark; null on the organisation's card, where the name is the organisation's own. */
  organisation: Block | null;
  name: Block | null;
  facts: Block[];
  /** Where the ink of the last line ends. */
  bottom: number;
}

/** The blocks of a heading, from the top down. */
function blocksOf({ organisation, name, facts }: Heading): Block[] {
  return [organisation, name, ...facts].filter((block) => block !== null);
}

/** The organisation's name beside the mark. */
function organisationOf(
  text: string,
  measures: Measures,
  at: { x: number; y: number; width: number },
): Block {
  const { small: face } = facesRead();
  const { mark: side } = measures;
  const beside = side * 1.3;
  const set = fitText(
    face,
    text,
    at.width - beside,
    steps(measures.organisation, ORGANISATION_LEAST, 1),
  );
  return {
    ...set,
    face,
    x: at.x + beside,
    leading: 1.2,
    // The capitals stand in the middle of the mark; a second line, at the smallest size, grows both ways.
    baseline:
      at.y +
      (side + capHeight(face) * set.size) / 2 -
      heightOf(set.size, 1.2, set.lines.length) / 2,
  };
}

function headingOf(
  lines: Lines,
  measures: Measures,
  at: {
    x: number;
    y: number;
    width: number;
    name: readonly [number, number, number];
    /** The width of the days and the place, where it is not the name's. */
    facts?: number;
    /** The height the name stands around; without it the name follows the mark. */
    middle?: number;
  },
): Heading {
  const faces = facesRead();
  // Without a season the organisation is what the picture is about: a larger mark, and its name as the headline.
  const alone = lines.name === undefined;
  const side = alone ? measures.mark * CARD_MARK : measures.mark;
  let bottom = at.y + side;
  const heading: Heading = {
    mark: { x: at.x, y: at.y, side },
    organisation: alone ? null : organisationOf(lines.organisation ?? '', measures, at),
    name: null,
    facts: [],
    bottom,
  };
  const headline = lines.name ?? lines.organisation;
  if (headline !== undefined) {
    const set = setName(headline, at.width, at.name);
    const { face, size, leading } = set;
    const tall = capHeight(face) * size + heightOf(size, leading, set.lines.length);
    const gap =
      at.middle === undefined
        ? measures.gap
        : Math.max(measures.gap, at.middle - tall / 2 - bottom);
    const name: Block = { ...set, x: at.x, baseline: bottom + gap + capHeight(face) * size };
    heading.name = name;
    // What follows stands clear of the last line's tails, and as far under a line without them.
    const tail = Math.max(depthOf(face, set.lines.at(-1) ?? ''), 0.14);
    bottom = lastBaseline(name) + (tail + 0.02) * size + 27;
  }
  // The days and the place are one thing to read: of one size, under that of the name.
  const across = at.facts ?? at.width;
  const largest = Math.min(measures.facts, (heading.name?.size ?? measures.facts) * FACT_SHARE);
  const texts = [lines.when, lines.place].filter((text) => text !== undefined);
  const shared = steps(measures.facts, FACT_LEAST, 1).find(
    (step) =>
      step.size <= largest &&
      texts.every((text) => tryText(faces.line, text, across, [step]) !== null),
  ) ?? { size: FACT_LEAST, lines: 1 };
  for (const text of texts) {
    const set = fitText(faces.line, text, across, [shared]);
    const height = capHeight(faces.line) * set.size;
    const first = heading.facts.length === 0;
    const block: Block = {
      ...set,
      face: faces.line,
      x: at.x,
      leading: FACT_LEADING,
      baseline: bottom + height + (first ? 0 : set.size * (FACT_LEADING - 0.727 - 0.2)),
    };
    heading.facts.push(block);
    bottom = lastBaseline(block) + set.size * 0.2;
  }
  heading.bottom = bottom;
  return heading;
}

/** The state line and the address at the foot, and the code beside them. */
interface Foot {
  blocks: Block[];
  tile: { x: number; y: number; modules: boolean[][] } | null;
  /** Where the first line begins, and the first of all with the tile. */
  words: number;
  top: number;
}

function footOf(
  lines: Lines,
  code: string | null,
  size: { width: number; height: number },
  measures: Measures,
): Foot {
  const faces = facesRead();
  const bottom = size.height - measures.foot;
  const modules = code === null ? null : qrModules(code);
  const tile =
    modules === null ? null : { x: size.width - measures.margin - TILE, y: bottom - TILE, modules };
  const width = size.width - 2 * measures.margin - (tile === null ? 0 : TILE + 48);
  const blocks: Block[] = [];
  let baseline = bottom - ADDRESS * 0.2;
  let top = bottom;
  const stack = (face: Face, set: SetText, leading: number, under: number) => {
    baseline -= heightOf(set.size, leading, set.lines.length);
    blocks.unshift({ ...set, face, x: measures.margin, leading, baseline });
    top = baseline - capHeight(face) * set.size;
    baseline -= under;
  };
  if (lines.address !== undefined) {
    const set = fitText(faces.small, lines.address, width, steps(ADDRESS, ORGANISATION_LEAST, 1));
    stack(faces.small, set, 1.2, ADDRESS * 0.727 + STATE * 0.62);
  }
  if (lines.state !== undefined) {
    stack(faces.line, fitText(faces.line, lines.state, width, [{ size: STATE, lines: 2 }]), 1.2, 0);
  }
  return { blocks, tile, words: top, top: Math.min(top, tile?.y ?? top) };
}

// ---------------------------------------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------------------------------------

const px = (value: number): string => String(Math.round(value * 10) / 10);

function circle(x: number, y: number, radius: number, colour: Colour): string {
  return `<circle cx="${px(x)}" cy="${px(y)}" r="${px(radius)}" fill="${colour}"/>`;
}

function rectangle(box: Box, corner: number, colour: Colour): string {
  return (
    `<rect x="${px(box.left)}" y="${px(box.top)}" width="${px(box.width)}" height="${px(box.height)}"` +
    ` rx="${px(corner)}" fill="${colour}"/>`
  );
}

/**
 * The platform's icon: a sun whose lower part is hidden under the horizon, and the horizon as a bar, by the
 * numbers of `isMark` (packages/ui/src/icons.ts), in a square with its corners.
 */
function drawMark(at: { x: number; y: number; side: number }, field: Colour, mark: Colour): string {
  const { x, y, side } = at;
  const radius = 0.25 * side;
  const half = Math.sqrt(0.25 ** 2 - 0.04 ** 2) * side;
  const horizon = y + 0.595 * side;
  const middle = x + 0.5 * side;
  return (
    rectangle({ left: x, top: y, width: side, height: side }, side * 0.225, field) +
    `<path fill="${mark}" d="M${px(middle - half)} ${px(horizon)}A${px(radius)} ${px(radius)} 0 1 1 ` +
    `${px(middle + half)} ${px(horizon)}ZM${px(x + 0.24 * side)} ${px(y + 0.645 * side)}` +
    `h${px(0.52 * side)}v${px(0.05 * side)}h${px(-0.52 * side)}z"/>`
  );
}

/** A code on its white tile, with the light border a reader needs. */
function drawTile(tile: { x: number; y: number; modules: boolean[][] }): string {
  const unit = TILE / (tile.modules.length + 2 * QUIET_MODULES);
  const at = (index: number): string =>
    String(Math.round((index + QUIET_MODULES) * unit * 1000) / 1000);
  let data = '';
  for (const [row, line] of tile.modules.entries()) {
    for (let column = 0; column < line.length; column += 1) {
      if (line[column] !== true) continue;
      const first = column;
      while (line[column + 1] === true) column += 1;
      data += `M${at(first)} ${at(row)}H${at(column + 1)}V${at(row + 1)}H${at(first)}z`;
    }
  }
  return (
    rectangle(
      { left: tile.x, top: tile.y, width: TILE, height: TILE },
      TILE_CORNER,
      COLOURS.panel,
    ) +
    `<path transform="translate(${px(tile.x)} ${px(tile.y)})" shape-rendering="crispEdges"` +
    ` fill="${COLOURS.ink}" d="${data}"/>`
  );
}

/** The numbers a season's own shapes come from: the digest of its id, each from 0 to 1, the same every time. */
function numbersOf(seed: string): (index: number) => number {
  const digest = createHash('sha256').update(seed).digest();
  return (index) => (digest[index % digest.length] ?? 0) / 255;
}

interface Wave {
  base: number;
  height: number;
  length: number;
  phase: number;
}

/** How high the wave stands at `x`: a long swell with a shorter one riding on it. */
function waveAt(wave: Wave, x: number): number {
  const turn = (2 * Math.PI * x) / wave.length + wave.phase;
  return (
    wave.base - wave.height * (0.76 * Math.sin(turn) + 0.24 * Math.sin(turn * 1.83 + wave.phase))
  );
}

/** The wave filled down to the foot of the picture. */
function drawWave(wave: Wave, size: { width: number; height: number }, colour: Colour): string {
  const pieces = 16;
  const step = size.width / pieces;
  // The slope by a small difference: with it the pieces meet without a corner.
  const slope = (x: number): number => (waveAt(wave, x + 0.5) - waveAt(wave, x - 0.5)) * (step / 3);
  let data = `M0 ${px(size.height)}V${px(waveAt(wave, 0))}`;
  for (let index = 0; index < pieces; index += 1) {
    const from = index * step;
    const to = from + step;
    data +=
      `C${px(from + step / 3)} ${px(waveAt(wave, from) + slope(from))} ` +
      `${px(to - step / 3)} ${px(waveAt(wave, to) - slope(to))} ${px(to)} ${px(waveAt(wave, to))}`;
  }
  return `<path d="${data}V${px(size.height)}Z" fill="${colour}"/>`;
}

/** The distance from a point to a box; 0 inside it. */
function distanceTo(box: Box, x: number, y: number): number {
  const dx = Math.max(box.left - x, 0, x - (box.left + box.width));
  const dy = Math.max(box.top - y, 0, y - (box.top + box.height));
  return Math.hypot(dx, dy);
}

/** The colours of the sun over the water, from the ground up. */
interface Evening {
  ground: Colour;
  /** What the ground is tinted with around the sun, from the outermost ring in; none on the canvas. */
  rings: readonly number[];
  /** The part of the ground in the orange of each wave, the furthest first. */
  waves: readonly [number, number, number];
}

const DAY: Evening = { ground: COLOURS.ground, rings: [], waves: [0.76, 0.5, 0.22] };
const NIGHT: Evening = { ground: COLOURS.ink, rings: [0.045, 0.1, 0.17], waves: [0.5, 0.7, 0.86] };

/** The columns two waves are compared at. */
const COLUMNS = 48;

/**
 * Three waves one before the other, the furthest first, none coming closer to the next than a part of `step`, so
 * that each is seen along the whole width; the nearest stays above `foot`.
 */
function wavesOf(options: {
  width: number;
  step: number;
  foot: number;
  number: (index: number) => number;
}): Wave[] {
  const { width, step, foot, number } = options;
  const across = Array.from({ length: COLUMNS + 1 }, (_, index) => (index / COLUMNS) * width);
  const waves: Wave[] = [];
  for (let index = 0; index < 3; index += 1) {
    const before = waves.at(-1);
    const wave: Wave = {
      base: 0,
      height: step * (0.5 + index * 0.1),
      length: width * (1.5 - index * 0.2 + number(index) * 0.35),
      // Each is a part of a turn behind the last, so that a crest stands over a trough.
      phase:
        before === undefined
          ? number(3) * 2 * Math.PI
          : before.phase + Math.PI * (0.45 + number(index + 3) * 0.5),
    };
    if (before !== undefined) {
      const least = Math.min(...across.map((x) => waveAt(wave, x) - waveAt(before, x)));
      wave.base += step * 0.46 - least;
    }
    waves.push(wave);
  }
  const [, , nearest] = waves;
  if (nearest === undefined) return waves;
  const lowest = Math.max(...across.map((x) => waveAt(nearest, x)));
  return waves.map((wave) => ({ ...wave, base: wave.base + foot - lowest }));
}

/**
 * The sun over three waves in the room between the last word of the heading and the first of the foot: the waves lie
 * under the foot, and the sun is as large as the words leave it.
 */
function drawSea(options: {
  size: { width: number; height: number };
  measures: Measures;
  evening: Evening;
  words: readonly Box[];
  bottom: number;
  foot: number;
  number: (index: number) => number;
}): string {
  const { size, measures, evening, words, bottom, foot, number } = options;
  const { width, height } = size;
  const room = Math.max(0, foot - bottom);
  const step = Math.min(height * (height < width ? 0.05 : 0.06), Math.max(20, room * 0.19));
  const waves = wavesOf({ width, step, foot: foot - 32, number });
  const [furthest] = waves;
  if (furthest === undefined) return '';
  const least = width * (height < width ? 0.1 : 0.17);
  let radius = Math.min(width * 0.31, height * 0.32);
  let x = 0;
  let y = 0;
  const place = (): void => {
    x = width - measures.margin - radius;
    y = waveAt(furthest, x) + radius * 0.04;
  };
  const isClear = (space: number): boolean =>
    words.every((box) => distanceTo(box, x, y) >= radius + space);
  place();
  while (!isClear(40) && radius > least) {
    radius -= 2;
    place();
  }
  // No room for a whole half: the sun goes down behind the waves as far as the words ask.
  while (!isClear(26) && y - radius < waveAt(furthest, x)) y += 2;
  const rings = evening.rings.map((share, index) =>
    circle(x, y, radius * (2.3 - index * 0.42), mix(evening.ground, COLOURS.brand, share)),
  );
  const drawn = waves.map((wave, index) =>
    drawWave(wave, size, mix(COLOURS.brand, evening.ground, evening.waves[index] ?? 0)),
  );
  return [...rings, circle(x, y, radius, COLOURS.brand), ...drawn].join('');
}

// ---------------------------------------------------------------------------------------------------------
// The pictures
// ---------------------------------------------------------------------------------------------------------

export interface PictureArt {
  width: number;
  height: number;
  svg: string;
  /**
   * For a photograph: the part of the picture it covers, and the part of that which no panel covers, where the
   * crop puts what the eye goes to.
   */
  photo: { frame: Box; clear: Box } | null;
  /** The lines as they are set, from the top down, each with the box its letters fill. */
  texts: { text: string; box: Box }[];
}

/** What one of the two compositions gives. */
interface Drawn extends Pick<PictureArt, 'svg' | 'photo'> {
  blocks: Block[];
}

export interface Composition {
  style: PictureStyle;
  format: PictureFormat;
  /** `pictureLines` of the season. */
  lines: Lines;
  /** What the curves are drawn from: the season's id. */
  seed: string;
  /** The address of the code; null for a picture without one. */
  code: string | null;
}

/** The mark, the organisation, the name and the facts, in the colours of the ground they stand on. */
function drawHeading(
  heading: Heading,
  colours: { words: Colour; field: Colour; mark: Colour },
): string {
  return [
    drawMark(heading.mark, colours.field, colours.mark),
    ...blocksOf(heading).map((block) => drawBlock(block, colours.words)),
  ].join('');
}

function drawFoot(foot: Foot, words: Colour): string {
  return (
    foot.blocks.map((block) => drawBlock(block, words)).join('') +
    (foot.tile === null ? '' : drawTile(foot.tile))
  );
}

/** Waves, plain and night: the name at the top, the shape under it, the foot upon the shape. */
function composeDrawn(of: Composition & { style: Exclude<PictureStyle, 'photo'> }): Drawn {
  const { format, lines, style } = of;
  const size = PICTURE_FORMATS[format];
  const measures = MEASURES[format];
  const wide = format === 'link';
  const heading = headingOf(lines, measures, {
    x: measures.margin,
    y: measures.top,
    width: wide ? size.width * 0.62 : size.width - 2 * measures.margin,
    name: measures.name,
    ...(wide ? { middle: size.height * 0.44 } : {}),
  });
  const foot = footOf(lines, of.code, size, measures);
  const blocks = [...blocksOf(heading), ...foot.blocks];
  const whole: Box = { left: 0, top: 0, ...size };
  if (style === 'plain') {
    const { tile } = foot;
    const x = tile === null ? size.width * 0.84 : tile.x + TILE / 2;
    const y = tile === null ? foot.top - size.height * 0.02 : tile.y + TILE / 2;
    const rings = [0.1, 0.2, 0.32].map((share, index) =>
      circle(x, y, size.width * (0.86 - index * 0.25), mix(COLOURS.brand, COLOURS.ground, share)),
    );
    const svg = [
      rectangle(whole, 0, COLOURS.brand),
      ...rings,
      drawHeading(heading, { words: COLOURS.ink, field: COLOURS.ground, mark: COLOURS.brand }),
      drawFoot(foot, COLOURS.ink),
    ].join('');
    return { svg, blocks, photo: null };
  }
  const night = style === 'night';
  const evening = night ? NIGHT : DAY;
  const ink = night ? COLOURS.ground : COLOURS.ink;
  const svg = [
    rectangle(whole, 0, evening.ground),
    drawSea({
      size,
      measures,
      evening,
      words: blocksOf(heading).flatMap(boxesOf),
      bottom: heading.bottom,
      // The nearest wave carries the foot; it may pass behind the upper part of a code's tile.
      foot: wide ? size.height - 40 : Math.min(foot.words, foot.top + TILE * 0.4),
      number: numbersOf(of.seed),
    }),
    drawHeading(heading, { words: ink, field: COLOURS.brand, mark: COLOURS.ground }),
    drawFoot(foot, ink),
  ].join('');
  return { svg, blocks, photo: null };
}

/** The space between a photograph and the edge, and its corners. */
const INSET = { link: 20, story: 32, post: 32, square: 32 } as const;
const FRAME_CORNER = { link: 32, story: 52, post: 52, square: 48 } as const;

/** The photograph in its frame, with the panel of the canvas cut into its lower left corner. */
function composePhoto(of: Composition): Drawn {
  const { format, lines } = of;
  const size = PICTURE_FORMATS[format];
  const measures = MEASURES[format];
  const wide = format === 'link';
  const inset = INSET[format];
  const corner = FRAME_CORNER[format];
  const pad = wide ? 40 : 46;
  // The strip of the photograph beside the panel keeps at least this width.
  const strip = wide ? size.width * 0.4 : size.width * 0.17;
  const most = size.width - inset - strip - pad - measures.margin;
  const foot = footOf(lines, of.code, size, measures);
  const place = {
    x: measures.margin,
    width: most,
    name: measures.photoName,
    ...(foot.tile === null ? {} : { facts: foot.tile.x - 40 - measures.margin }),
  };
  // Set once from the top to learn its height, then again where it ends above the foot.
  const tight = { ...measures, gap: wide ? 30 : 38 };
  const trial = headingOf(lines, tight, { ...place, y: 0 });
  const end = wide ? size.height - measures.foot : foot.words - 46;
  let y = end - trial.bottom;
  if (foot.tile !== null && trial.name !== null) {
    // The facts stand beside the code; a name wide enough to reach it stands above it.
    const reaches = trial.name.x + blockWidth(trial.name) > foot.tile.x - 40;
    const under = y + lastBaseline(trial.name) + trial.name.size * 0.24 - (foot.tile.y - 30);
    if (reaches && under > 0) y -= under;
  }
  const heading = headingOf(lines, tight, { ...place, y });
  const widest = Math.max(...blocksOf(heading).map((block) => block.x + blockWidth(block)));
  const panel = {
    top: heading.mark.y - pad,
    right: Math.max(widest + pad, size.width * (wide ? 0.42 : 0.56)),
  };
  const right = size.width - inset;
  const beneath = heading.name === null ? heading.bottom : lastBaseline(heading.name) + 24;
  const low = wide ? size.height - inset : (foot.tile?.y ?? beneath + 36) - 36;
  const arc = (x: number, y: number, sweep: 0 | 1): string =>
    `A${px(corner)} ${px(corner)} 0 0 ${String(sweep)} ${px(x)} ${px(y)}`;
  const opening =
    `M${px(inset + corner)} ${px(inset)}H${px(right - corner)}${arc(right, inset + corner, 1)}` +
    `V${px(low - corner)}${arc(right - corner, low, 1)}H${px(panel.right + corner)}` +
    `${arc(panel.right, low - corner, 1)}V${px(panel.top + corner)}` +
    `${arc(panel.right - corner, panel.top, 0)}H${px(inset + corner)}` +
    `${arc(inset, panel.top - corner, 1)}V${px(inset + corner)}${arc(inset + corner, inset, 1)}Z`;
  const frame: Box = { left: inset, top: inset, width: right - inset, height: low - inset };
  const above: Box = { ...frame, height: panel.top - inset };
  const beside: Box = { ...frame, left: panel.right, width: right - panel.right };
  const areaOf = (box: Box): number => box.width * box.height;
  return {
    svg:
      `<path fill-rule="evenodd" fill="${COLOURS.ground}" d="M0 0H${String(size.width)}` +
      `V${String(size.height)}H0Z${opening}"/>` +
      (format === 'story'
        ? wavesOf({
            width: size.width,
            step: 46,
            foot: size.height - 90,
            number: numbersOf(of.seed),
          })
            .map((wave, index) =>
              drawWave(wave, size, mix(COLOURS.brand, COLOURS.ground, DAY.waves[index] ?? 0)),
            )
            .join('')
        : '') +
      drawHeading(heading, { words: COLOURS.ink, field: COLOURS.brand, mark: COLOURS.ground }) +
      drawFoot(foot, COLOURS.ink),
    blocks: [...blocksOf(heading), ...foot.blocks],
    photo: { frame, clear: areaOf(above) >= areaOf(beside) ? above : beside },
  };
}

/**
 * The lines of which a letter can be drawn. One written in letters the font lacks altogether is as one the season
 * does not have: without a name the organisation takes its place, where an empty headline would stand.
 */
function withLetters(lines: Lines): Lines {
  const { small } = facesRead();
  return Object.fromEntries(
    Object.entries(lines).filter(([, text]) => drawable(small, text) !== ''),
  );
}

/** The picture as an SVG of its format's size, and where its photograph lies. */
export function composePicture(asked: Composition): PictureArt {
  const of: Composition = { ...asked, lines: withLetters(asked.lines) };
  const { width, height } = PICTURE_FORMATS[of.format];
  const { style } = of;
  const drawn = style === 'photo' ? composePhoto(of) : composeDrawn({ ...of, style });
  return {
    width,
    height,
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"` +
      ` viewBox="0 0 ${String(width)} ${String(height)}">${drawn.svg}</svg>`,
    photo: drawn.photo,
    texts: drawn.blocks.flatMap((block) => {
      const boxes = boxesOf(block);
      return block.lines.flatMap((text, index) => {
        const box = boxes[index];
        return box === undefined ? [] : [{ text, box }];
      });
    }),
  };
}

/** Whether every letter of a text can be drawn as it is written; a test asks it of the platform's own words. */
export function isDrawable(text: string): boolean {
  return drawable(facesRead().small, text) === text;
}
