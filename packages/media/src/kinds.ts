/**
 * The kinds of file the platform accepts, decided from a file's first bytes against an allowlist
 * (docs/slices/P1-03.md, docs/plan/04-security-privacy.md §2). Refused on purpose: SVG, which can carry
 * script; GIF; HEIC, which the prebuilt image library does not decode; and anything else. A later kind is an
 * entry added here by the slice that needs it. The limits are rules of the platform, not settings.
 */

export type Kind = 'image' | 'pdf' | 'audio';

export type MediaContentType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'image/avif'
  | 'application/pdf'
  | 'audio/mpeg'
  | 'audio/mp4';

/** 25 MiB: a phone's photograph fits with room to spare. */
export const MAX_IMAGE_BYTES = 26_214_400;
/** 50 megapixels: a 48-megapixel photograph fits; a larger header is refused before it is decoded. */
export const MAX_IMAGE_PIXELS = 50_000_000;
/** 20 MiB. */
export const MAX_PDF_BYTES = 20_971_520;
/** 30 MiB: a song of several minutes at a high bit rate (docs/slices/P2-05.md, choice 5). */
export const MAX_AUDIO_BYTES = 31_457_280;
/** How many of a file's first bytes `sniff` reads. */
export const SNIFF_BYTES = 32;

export const KINDS: Readonly<
  Record<Kind, { contentTypes: readonly MediaContentType[]; maxBytes: number }>
> = Object.freeze({
  image: Object.freeze({
    contentTypes: Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const),
    maxBytes: MAX_IMAGE_BYTES,
  }),
  pdf: Object.freeze({
    contentTypes: Object.freeze(['application/pdf'] as const),
    maxBytes: MAX_PDF_BYTES,
  }),
  // A song's recording (docs/slices/P2-05.md, choice 5): kept private, served after a permission check.
  audio: Object.freeze({
    contentTypes: Object.freeze(['audio/mpeg', 'audio/mp4'] as const),
    maxBytes: MAX_AUDIO_BYTES,
  }),
});

type Extension = 'jpg' | 'png' | 'webp' | 'avif' | 'pdf' | 'mp3' | 'm4a';

const EXTENSIONS: Readonly<Record<MediaContentType, Extension>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'application/pdf': 'pdf',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
};

/** True when `head` holds the bytes of `signature` at `offset`. */
function holds(head: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (head.length < offset + signature.length) return false;
  return signature.every((byte, index) => head[offset + index] === byte);
}

function ascii(text: string): number[] {
  return Array.from(text, (character) => character.charCodeAt(0));
}

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = ascii('RIFF');
const WEBP = ascii('WEBP');
const FTYP = ascii('ftyp');
const PDF = ascii('%PDF-');
const AVIF_BRANDS = [ascii('avif'), ascii('avis')];
const ID3 = ascii('ID3');
/** The major brands of an audio file in an MP4 container, as a phone or an encoder writes it. */
const AUDIO_BRANDS = [ascii('M4A '), ascii('M4B ')];

/**
 * The first frame of an MPEG audio stream of layer III (an MP3 without a tag): eleven bits of sync, a
 * version that is not the reserved one, and the layer bits of layer III. A JPEG's second byte fails the sync.
 */
function isMpegFrame(head: Uint8Array): boolean {
  const first = head[0];
  const second = head[1];
  if (first !== 0xff || second === undefined) return false;
  return (second & 0xe0) === 0xe0 && (second & 0x18) !== 0x08 && (second & 0x06) === 0x02;
}
const IMAGE_FILE_BRANDS = [ascii('mif1'), ascii('msf1')];

/**
 * An ISO media file whose `ftyp` box names AVIF: the major brand `avif` or `avis`, or the major brand `mif1`
 * or `msf1` with `avif` or `avis` among the compatible brands. A compatible brand counts only when it lies
 * whole inside both the box, whose size is the first four bytes, and the head.
 */
function isAvif(head: Uint8Array): boolean {
  if (!holds(head, 4, FTYP)) return false;
  if (AVIF_BRANDS.some((brand) => holds(head, 8, brand))) return true;
  if (!IMAGE_FILE_BRANDS.some((brand) => holds(head, 8, brand))) return false;
  // The size is read as unsigned. A size of 0 (to the end of the file) or 1 (a 64-bit size after the type)
  // gives a box that holds no compatible brand inside the head, which is refused: an AVIF file is not
  // written that way.
  const boxSize =
    (((head[0] ?? 0) << 24) >>> 0) +
    ((head[1] ?? 0) << 16) +
    ((head[2] ?? 0) << 8) +
    (head[3] ?? 0);
  const end = Math.min(boxSize, head.length);
  // After the size, the type, the major brand and the minor version come the compatible brands.
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    const brand = head.subarray(offset, offset + 4);
    if (AVIF_BRANDS.some((avif) => holds(brand, 0, avif))) return true;
  }
  return false;
}

/** The kind and type of a file from its first bytes, or `null` when they are of no accepted type. */
export function sniff(head: Uint8Array): { kind: Kind; contentType: MediaContentType } | null {
  const bytes = head.subarray(0, SNIFF_BYTES);
  if (holds(bytes, 0, JPEG)) return { kind: 'image', contentType: 'image/jpeg' };
  if (holds(bytes, 0, PNG)) return { kind: 'image', contentType: 'image/png' };
  if (holds(bytes, 0, RIFF) && holds(bytes, 8, WEBP))
    return { kind: 'image', contentType: 'image/webp' };
  if (isAvif(bytes)) return { kind: 'image', contentType: 'image/avif' };
  if (holds(bytes, 0, PDF)) return { kind: 'pdf', contentType: 'application/pdf' };
  if (holds(bytes, 0, ID3) || isMpegFrame(bytes))
    return { kind: 'audio', contentType: 'audio/mpeg' };
  if (holds(bytes, 4, FTYP) && AUDIO_BRANDS.some((brand) => holds(bytes, 8, brand))) {
    return { kind: 'audio', contentType: 'audio/mp4' };
  }
  return null;
}

/** The extension a file of this type is named with. */
export function extensionOf(contentType: MediaContentType): Extension {
  return EXTENSIONS[contentType];
}

/**
 * The `accept` attribute of a file input for these kinds: their content types, kinds in the order given and
 * each kind's types in the order of `KINDS`. A kind named twice is listed once.
 */
export function acceptAttribute(kinds: readonly Kind[]): string {
  return [...new Set(kinds.flatMap((kind) => KINDS[kind].contentTypes))].join(',');
}
