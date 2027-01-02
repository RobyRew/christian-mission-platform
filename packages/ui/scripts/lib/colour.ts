/**
 * Colour arithmetic for the contrast check: reading a colour as CSS writes it, laying a translucent colour
 * over an opaque one the way a browser does (in sRGB), mixing two colours as `color-mix(in oklab, …)` does,
 * and the contrast ratio of WCAG 2.
 */

export interface Colour {
  /** Red, green and blue from 0 to 255. */
  r: number;
  g: number;
  b: number;
  /** Opacity from 0 to 1. */
  a: number;
}

const HEX_SHORT = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const HEX_LONG = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;
const RGB = /^rgb\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)\s*)?\)$/i;
const TRIPLET = /^([\d.]+)\s+([\d.]+)\s+([\d.]+)$/;

function channels(parts: readonly (string | undefined)[], radix?: 16): Colour | undefined {
  const [r, g, b, a] = parts.map((part) => {
    if (part === undefined) return undefined;
    return radix === 16 ? Number.parseInt(part, 16) : Number(part);
  });
  if (r === undefined || g === undefined || b === undefined) return undefined;
  const colour = { r, g, b, a: a ?? 1 };
  const inRange =
    [r, g, b].every((channel) => channel >= 0 && channel <= 255) && colour.a >= 0 && colour.a <= 1;
  return inRange ? colour : undefined;
}

/**
 * Reads `#rgb`, `#rrggbb`, `rgb(r g b)`, `rgb(r g b / a)` and a bare `r g b` triplet. Any other form is an
 * error: a colour the check cannot read is a colour it cannot vouch for.
 */
export function parseColour(value: string): Colour {
  const text = value.trim();
  const short = HEX_SHORT.exec(text);
  const long = HEX_LONG.exec(text);
  const functional = RGB.exec(text) ?? TRIPLET.exec(text);
  let colour: Colour | undefined;
  if (short !== null) {
    colour = channels(
      short.slice(1).map((digit) => digit + digit),
      16,
    );
  } else if (long !== null) {
    colour = channels(long.slice(1), 16);
  } else if (functional !== null) {
    colour = channels(functional.slice(1));
  }
  if (colour === undefined) throw new Error(`not a colour this check can read: ${value}`);
  return colour;
}

/** The same colour at another opacity. */
export function withAlpha(colour: Colour, alpha: number): Colour {
  return { ...colour, a: alpha };
}

/** `top`, which may be translucent, laid over the opaque `bottom`. */
export function over(top: Colour, bottom: Colour): Colour {
  const blend = (above: number, below: number): number => above * top.a + below * (1 - top.a);
  return { r: blend(top.r, bottom.r), g: blend(top.g, bottom.g), b: blend(top.b, bottom.b), a: 1 };
}

function toLinear(channel: number): number {
  const share = channel / 255;
  return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
}

function fromLinear(light: number): number {
  const share = light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, share * 255));
}

/** Relative luminance of an opaque colour, from 0 (black) to 1 (white). */
export function luminance(colour: Colour): number {
  return 0.2126 * toLinear(colour.r) + 0.7152 * toLinear(colour.g) + 0.0722 * toLinear(colour.b);
}

/** The contrast ratio of two opaque colours, from 1 to 21. */
export function contrastRatio(one: Colour, other: Colour): number {
  const lighter = Math.max(luminance(one), luminance(other));
  const darker = Math.min(luminance(one), luminance(other));
  return (lighter + 0.05) / (darker + 0.05);
}

type Triple = readonly [number, number, number];

function toOklab(colour: Colour): Triple {
  const r = toLinear(colour.r);
  const g = toLinear(colour.g);
  const b = toLinear(colour.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([lightness, greenRed, blueYellow]: Triple): Colour {
  const l = (lightness + 0.3963377774 * greenRed + 0.2158037573 * blueYellow) ** 3;
  const m = (lightness - 0.1055613458 * greenRed - 0.0638541728 * blueYellow) ** 3;
  const s = (lightness - 0.0894841775 * greenRed - 1.291485548 * blueYellow) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: 1,
  };
}

/** `color-mix(in oklab, one share, other)` for two opaque colours; `share` is from 0 to 1. */
export function mixOklab(one: Colour, other: Colour, share: number): Colour {
  const [l1, a1, b1] = toOklab(one);
  const [l2, a2, b2] = toOklab(other);
  const blend = (first: number, second: number): number => first * share + second * (1 - share);
  return fromOklab([blend(l1, l2), blend(a1, a2), blend(b1, b2)]);
}

/** How far two opaque colours are from each other in OKLab, which is about as far as an eye sees them. */
export function distanceOklab(one: Colour, other: Colour): number {
  const from = toOklab(other);
  return Math.hypot(...toOklab(one).map((part, axis) => part - (from[axis] ?? 0)));
}

/** An opaque colour as `#rrggbb`. */
export function toHex(colour: Colour): string {
  const pair = (channel: number): string => Math.round(channel).toString(16).padStart(2, '0');
  return `#${pair(colour.r)}${pair(colour.g)}${pair(colour.b)}`;
}
