/**
 * What installs the portal to a home screen (docs/slices/P2-02.md, decisions 9 and 10; OFF-01; docs/plan/
 * 05-design.md §7, "Installed app"): the web app manifest, the icons and the splash pictures.
 *
 * The pictures are drawn here, by code, from the theme's tokens (packages/ui/src/tokens.css): the
 * organisation's orange as the field, the paper of the canvas for the mark, a sun over a line of horizon.
 * No photograph, no file of the repository. A picture is drawn at its first request and kept for the life
 * of the process: it changes only with the tokens, which change only with a new build.
 */
import { crc32, deflateSync } from 'node:zlib';

import { type Locale, translator } from '@platform/i18n';
import tokens from '@platform/ui/tokens.css?raw';

import { PORTAL_HOME } from './nav.ts';

/** A colour as its three channels, 0 to 255. */
export type Rgb = readonly [number, number, number];

/**
 * The colour a token of `css` is written as (`--name: #rrggbb;`), or nothing for a token that is not
 * written there in that form.
 */
export function tokenColour(css: string, name: string): Rgb | undefined {
  const escaped = name.replace(/[-]/g, '\\-');
  const found = new RegExp(`${escaped}:\\s*#([0-9a-fA-F]{6})\\s*;`).exec(css)?.[1];
  if (found === undefined) return undefined;
  return [
    Number.parseInt(found.slice(0, 2), 16),
    Number.parseInt(found.slice(2, 4), 16),
    Number.parseInt(found.slice(4, 6), 16),
  ];
}

/** The colour of a token the theme has to write; a theme without it is a fault of the build. */
function themeColour(name: string): Rgb {
  const colour = tokenColour(tokens, name);
  if (colour === undefined) throw new Error(`The theme writes no colour for ${name}`);
  return colour;
}

/** The colour as the manifest writes it, `#rrggbb`. */
export function hexOf(colour: Rgb): string {
  return `#${colour.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

/** The three colours the pictures and the manifest use. */
export interface InstallColours {
  /** The field of the icon: the organisation's orange (`--mp-brand`). */
  field: Rgb;
  /** The mark, and the ground of the splash: the canvas (`--ground`). */
  paper: Rgb;
}

export function installColours(): InstallColours {
  return { field: themeColour('--mp-brand'), paper: themeColour('--ground') };
}

// ---------------------------------------------------------------------------------------------------------
// The pictures
// ---------------------------------------------------------------------------------------------------------

/**
 * Whether the point (`x`, `y`) of the unit square of an icon is the mark: a sun whose lower part is hidden
 * under the horizon, and the horizon as a bar. Everything of it lies inside the circle of radius 0.4 at the
 * centre, which a mask of any shape keeps (the "safe zone" of a maskable icon).
 */
export function isMark(x: number, y: number): boolean {
  const sun = (x - 0.5) ** 2 + (y - 0.555) ** 2 <= 0.25 ** 2 && y <= 0.595;
  const horizon = x >= 0.24 && x <= 0.76 && y >= 0.645 && y <= 0.695;
  return sun || horizon;
}

/** Whether (`x`, `y`) of the unit square lies inside a square with rounded corners of radius `r`. */
function inRounded(x: number, y: number, r: number): boolean {
  const dx = Math.max(r - x, 0, x - (1 - r));
  const dy = Math.max(r - y, 0, y - (1 - r));
  return dx * dx + dy * dy <= r * r;
}

/** How a picture is laid out: its size, its ground, and where the icon stands on it. */
export interface Layout {
  width: number;
  height: number;
  ground: Rgb;
  /** The icon's square: its left and top edges and its side, in pixels. */
  icon: { left: number; top: number; side: number; corner: number };
}

/** The samples a pixel is read at, on each axis: sixteen in all, so that the edges are smooth. */
const SAMPLES = 4;

/** The mean of colours, each counted as many times as its samples. */
function blend(parts: readonly (readonly [Rgb, number])[]): Rgb {
  const total = parts.reduce((sum, [, count]) => sum + count, 0);
  const channel = (index: 0 | 1 | 2): number =>
    Math.round(parts.reduce((sum, [colour, count]) => sum + colour[index] * count, 0) / total);
  return [channel(0), channel(1), channel(2)];
}

/** The pixels of a picture laid out as `layout`, as rows of RGB bytes. */
export function drawPixels(layout: Layout, colours: InstallColours): Uint8Array {
  const { width, height, ground, icon } = layout;
  const pixels = new Uint8Array(width * height * 3);
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      let colour: Rgb = ground;
      const inside =
        column >= icon.left - 1 &&
        column <= icon.left + icon.side &&
        row >= icon.top - 1 &&
        row <= icon.top + icon.side;
      if (inside) {
        let field = 0;
        let mark = 0;
        for (let sy = 0; sy < SAMPLES; sy += 1) {
          for (let sx = 0; sx < SAMPLES; sx += 1) {
            const x = (column + (sx + 0.5) / SAMPLES - icon.left) / icon.side;
            const y = (row + (sy + 0.5) / SAMPLES - icon.top) / icon.side;
            if (x < 0 || x > 1 || y < 0 || y > 1 || !inRounded(x, y, icon.corner)) continue;
            if (isMark(x, y)) mark += 1;
            else field += 1;
          }
        }
        colour = blend([
          [colours.field, field],
          [colours.paper, mark],
          [ground, SAMPLES * SAMPLES - field - mark],
        ]);
      }
      const at = (row * width + column) * 3;
      pixels[at] = colour[0];
      pixels[at + 1] = colour[1];
      pixels[at + 2] = colour[2];
    }
  }
  return pixels;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG file of `width` by `height` RGB pixels, eight bits a channel, no interlace. */
export function encodePng(width: number, height: number, pixels: Uint8Array): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    // Filter type 0 for each row: the bytes as they are.
    raw[row * (stride + 1)] = 0;
    raw.set(pixels.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

/** An icon: the field fills the square, the mark in its middle. */
function iconLayout(side: number, colours: InstallColours): Layout {
  return {
    width: side,
    height: side,
    ground: colours.field,
    icon: { left: 0, top: 0, side, corner: 0 },
  };
}

/** A splash picture: the canvas, and the icon with rounded corners in its middle, a quarter of its width. */
function splashLayout(width: number, height: number, colours: InstallColours): Layout {
  const side = Math.round(width / 4);
  return {
    width,
    height,
    ground: colours.paper,
    icon: {
      left: Math.round((width - side) / 2),
      top: Math.round((height - side) / 2),
      side,
      corner: 0.225,
    },
  };
}

/** A splash picture of an iPhone screen held upright: its size in points and its pixel ratio. */
export interface Screen {
  width: number;
  height: number;
  ratio: 2 | 3;
}

/**
 * The iPhone screens a splash picture is drawn for (the review widths of 05 §10 among them). A screen not
 * listed starts on the manifest's background colour.
 */
export const SPLASH_SCREENS: readonly Screen[] = [
  { width: 375, height: 667, ratio: 2 },
  { width: 375, height: 812, ratio: 3 },
  { width: 390, height: 844, ratio: 3 },
  { width: 393, height: 852, ratio: 3 },
  { width: 402, height: 874, ratio: 3 },
  { width: 414, height: 896, ratio: 2 },
  { width: 414, height: 896, ratio: 3 },
  { width: 428, height: 926, ratio: 3 },
  { width: 430, height: 932, ratio: 3 },
  { width: 440, height: 956, ratio: 3 },
];

/** The name of the splash picture of `screen`, as `/icons/[icon]` serves it. */
export function splashName(screen: Screen): string {
  return `splash-${String(screen.width * screen.ratio)}x${String(screen.height * screen.ratio)}.png`;
}

/** The media query a splash picture's link carries: the screen it is drawn for, held upright. */
export function splashMedia(screen: Screen): string {
  // theme-lint-allow-start: a media query of a screen's size in CSS pixels, which no token can name
  return (
    `(device-width: ${String(screen.width)}px) and (device-height: ${String(screen.height)}px) ` +
    `and (-webkit-device-pixel-ratio: ${String(screen.ratio)}) and (orientation: portrait)`
  );
  // theme-lint-allow-end
}

/** The pictures `/icons/[icon]` serves, by name: each its layout. */
const PICTURES: ReadonlyMap<string, (colours: InstallColours) => Layout> = new Map([
  ['icon-192.png', (colours: InstallColours) => iconLayout(192, colours)],
  ['icon-512.png', (colours: InstallColours) => iconLayout(512, colours)],
  ['apple-touch-icon.png', (colours: InstallColours) => iconLayout(180, colours)],
  ...SPLASH_SCREENS.map(
    (screen) =>
      [
        splashName(screen),
        (colours: InstallColours) =>
          splashLayout(screen.width * screen.ratio, screen.height * screen.ratio, colours),
      ] as const,
  ),
]);

/** Whether `/icons/[icon]` serves a picture of this name. */
export function isPictureName(name: string | undefined): name is string {
  return name !== undefined && PICTURES.has(name);
}

const drawn = new Map<string, Buffer>();

/** The PNG file of the picture `name`, drawn at its first request; nothing for a name not served. */
export function pictureOf(name: string): Buffer | undefined {
  const known = drawn.get(name);
  if (known !== undefined) return known;
  const layoutOf = PICTURES.get(name);
  if (layoutOf === undefined) return undefined;
  const colours = installColours();
  const layout = layoutOf(colours);
  const file = encodePng(layout.width, layout.height, drawPixels(layout, colours));
  drawn.set(name, file);
  return file;
}

// ---------------------------------------------------------------------------------------------------------
// The manifest
// ---------------------------------------------------------------------------------------------------------

/** The address the installed portal starts at and is known by. */
export const START_PATH = PORTAL_HOME;

/** The longest short name a home screen shows under an icon without cutting it. */
const SHORT_NAME_MOST = 12;

/**
 * The web app manifest of the portal in `locale`, for the organisation `organisation` (`ORG_NAME`): its
 * names, the address it starts at, standalone display, the colours of the canvas, and the icons.
 */
export function manifestOf(organisation: string, locale: Locale): Record<string, unknown> {
  const t = translator(locale);
  const colours = installColours();
  const name = t('portal.install.name', { organisation });
  // Counted as a reader sees letters: a letter with its accents is one.
  const letters = [
    ...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(organisation),
  ];
  const short = letters.length <= SHORT_NAME_MOST ? organisation : t('portal.name');
  return {
    id: START_PATH,
    name,
    short_name: short,
    description: t('portal.install.description'),
    lang: locale,
    dir: 'ltr',
    start_url: START_PATH,
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: hexOf(colours.paper),
    theme_color: hexOf(colours.paper),
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      // The same pictures as masked icons: the mark lies inside the safe zone (`isMark`).
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
