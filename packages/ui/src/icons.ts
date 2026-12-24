/**
 * The platform's own icon, drawn by code from the theme's tokens (packages/ui/src/tokens.css): the
 * organisation's orange as the field, the paper of the canvas for the mark, a sun over a line of horizon.
 * No photograph, no file of the repository (docs/slices/P2-02.md, decision 9).
 *
 * The portal installs with it (apps/app/src/portal/install.ts, which also draws its splash pictures here), and
 * the public site shows it in a browser's tab (docs/slices/P1-21.md, "Link previews").
 */
import { crc32, deflateSync } from 'node:zlib';

import tokens from './tokens.css?raw';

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
export function iconLayout(side: number, colours: InstallColours): Layout {
  return {
    width: side,
    height: side,
    ground: colours.field,
    icon: { left: 0, top: 0, side, corner: 0 },
  };
}

/** The PNG file of a picture laid out by `layoutOf`, in the colours of the theme. */
export function drawPicture(layoutOf: (colours: InstallColours) => Layout): Buffer {
  const colours = installColours();
  const layout = layoutOf(colours);
  return encodePng(layout.width, layout.height, drawPixels(layout, colours));
}

/** The icons a site offers a browser and a phone, by the name `/icons/[icon]` serves: the side of each. */
export const SITE_ICONS: ReadonlyMap<string, number> = new Map([
  ['icon-192.png', 192],
  ['apple-touch-icon.png', 180],
]);

const siteIcons = new Map<string, Buffer>();

/** The PNG file of a site's icon, drawn at its first request; nothing for a name that is none of them. */
export function siteIcon(name: string | undefined): Buffer | undefined {
  const side = name === undefined ? undefined : SITE_ICONS.get(name);
  if (name === undefined || side === undefined) return undefined;
  let file = siteIcons.get(name);
  if (file === undefined) {
    file = drawPicture((colours) => iconLayout(side, colours));
    siteIcons.set(name, file);
  }
  return file;
}
