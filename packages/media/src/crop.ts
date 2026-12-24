/**
 * Where a photograph is cut for a picture drawn over it (docs/slices/P1-21.md, "The photograph"). No image library
 * here: numbers in and numbers out, so the composition and its tests take it without one.
 */
import type { Variant } from './variants.ts';

/** A part of a picture, in pixels from its upper left corner. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** How much closer than it has to a photograph may be taken, so that what the eye goes to is not under the words. */
export const CLOSEST = 2;
const CLOSER_BY = 0.05;
/** The fewest pixels of the photograph to one of the picture it is taken closer at: with fewer it looks soft. */
const LEAST_SCALE = 0.8;

/**
 * The copy a frame is filled from: the narrowest that covers it after the crop, the closest one included, else the
 * widest there is, which is then enlarged. Null without a copy.
 */
export function coveringCopy<T extends Size>(copies: readonly T[], frame: Size): T | null {
  const sorted = [...copies].sort((one, other) => one.width - other.width);
  const covers = sorted.find(
    (copy) => copy.width >= frame.width * CLOSEST && copy.height >= frame.height * CLOSEST,
  );
  return covers ?? sorted.at(-1) ?? null;
}

/** The WebP copies among an image's variants: the ones a picture is drawn from. */
export function webpCopies(variants: readonly Variant[]): Variant[] {
  return variants.filter((variant) => variant.format === 'webp');
}

const between = (least: number, value: number, most: number): number =>
  Math.min(Math.max(value, least), most);

/**
 * The part of a clear area, around its middle, a point counts as well placed in: a small one, since the people the
 * eye goes to reach further down than the point.
 */
const WELL_PLACED = 0.25;

/**
 * The part of a photograph of size `photo` that fills `frame`, in the photograph's own pixels: as much of it as
 * the frame's proportion takes, placed so that `focus`, the point the eye goes to, comes to the middle of
 * `clear`, the part of the frame no words cover, as far as the photograph reaches. Where that leaves the point at
 * the edge of the clear part or behind the words, the photograph is taken closer, by `CLOSEST` at most and never
 * so far that it would look soft. `frame` and `clear` are in the same pixels, those of the picture. Whole pixels,
 * inside the photograph, at least one each way.
 */
export function cropFor(options: {
  photo: Size;
  focus: { x: number; y: number };
  frame: Box;
  clear: Box;
}): Box {
  const { photo, focus, frame, clear } = options;
  const whole = Math.min(photo.width / frame.width, photo.height / frame.height);
  /** The middle of the clear part, from the frame's corner. */
  const middle = {
    x: clear.left + clear.width / 2 - frame.left,
    y: clear.top + clear.height / 2 - frame.top,
  };
  const cut = (closer: number): { box: Box; off: number } => {
    /** The photograph's pixels to one of the picture's. */
    const scale = whole / closer;
    const width = between(1, Math.round(frame.width * scale), photo.width);
    const height = between(1, Math.round(frame.height * scale), photo.height);
    const box = {
      left: between(0, Math.round(focus.x - middle.x * scale), photo.width - width),
      top: between(0, Math.round(focus.y - middle.y * scale), photo.height - height),
      width,
      height,
    };
    // How far the point falls from that middle, 1 being the edge of the clear part.
    const across = Math.abs((focus.x - box.left) / scale - middle.x) / (clear.width / 2);
    const down = Math.abs((focus.y - box.top) / scale - middle.y) / (clear.height / 2);
    return { box, off: Math.max(across, down) };
  };
  let best = cut(1);
  const furthest = Math.min(CLOSEST, Math.max(1, whole / LEAST_SCALE));
  const most = Math.floor((furthest - 1) / CLOSER_BY + 1e-9);
  for (let step = 1; best.off > WELL_PLACED && step <= most; step += 1) {
    const closer = cut(1 + step * CLOSER_BY);
    if (closer.off < best.off) best = closer;
  }
  return best.box;
}
