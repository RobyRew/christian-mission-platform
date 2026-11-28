/**
 * The variants an image is re-encoded into (docs/slices/P1-03.md, docs/plan/05-design.md §4): widths and
 * formats, and the name of a published copy. No image library here, so that a page can build a `srcset`
 * from this module.
 */
import { createHash } from 'node:crypto';

/** 1290 and 2560 are the minimum source sizes of a full-bleed slot on phones and on wide screens. */
export const VARIANT_WIDTHS = [320, 640, 960, 1290, 1920, 2560] as const;
export const VARIANT_FORMATS = ['avif', 'webp'] as const;

export type VariantFormat = (typeof VARIANT_FORMATS)[number];

export interface Variant {
  format: VariantFormat;
  width: number;
  height: number;
  /** The size of the encoded file, so that a slot's weight can be checked by the slice that places it. */
  bytes: number;
  /** The name of the published copy in the public store; absent while the image is private. */
  publicName?: string;
}

/**
 * The widths of the ladder not above the source's, ascending: a variant is never wider than its source. A
 * source narrower than the first width gets one variant, at its own width.
 */
export function variantWidths(sourceWidth: number): number[] {
  if (!Number.isInteger(sourceWidth) || sourceWidth <= 0) {
    throw new RangeError('A source width is a whole number above zero');
  }
  const [smallest] = VARIANT_WIDTHS;
  if (sourceWidth < smallest) return [sourceWidth];
  return VARIANT_WIDTHS.filter((width) => width <= sourceWidth);
}

/**
 * The name of a published copy: the first 32 lower-case hexadecimal characters of the SHA-256 of its bytes,
 * a dot and the extension. Equal bytes give equal names, so two assets of one file share one copy.
 */
export function publicName(bytes: Uint8Array, extension: string): string {
  const digest = createHash('sha256').update(bytes).digest('hex');
  return `${digest.slice(0, 32)}.${extension}`;
}
