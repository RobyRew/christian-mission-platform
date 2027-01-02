/**
 * The headers of every answer that carries a file (docs/slices/P1-03.md, docs/plan/04-security-privacy.md
 * §2). The routes that serve files come with the slices that show them and use these. Each answer carries
 * `nosniff` and a policy under which the file, opened from either origin, runs nothing; a PDF is always an
 * attachment, published or not.
 */
import { type MediaAsset } from './assets.ts';
import { extensionOf, type Kind, type MediaContentType } from './kinds.ts';
import { type VariantFormat } from './variants.ts';

const NOSNIFF = 'nosniff';
const POLICY = "default-src 'none'; sandbox";

/** How long any cache may keep a file of the public store: what is withdrawn leaves it within the hour. */
const PUBLIC_CACHE = 'public, max-age=3600';

/** Every character outside printable ASCII, and the four that would end or escape a quoted value. */
const UNSAFE_IN_FALLBACK = /[^\x20-\x7e]|["\\;%]/u;

/** The characters RFC 5987 lets stand unencoded in an extended value. */
const ATTR_CHAR = /[A-Za-z0-9!#$&+\-.^_`|~]/;

/** The ASCII name of a file, each character it cannot hold as it is replaced by `_`. */
function fallbackOf(name: string): string {
  return Array.from(name, (character) =>
    UNSAFE_IN_FALLBACK.test(character) ? '_' : character,
  ).join('');
}

/** The name as RFC 5987 writes it: its UTF-8 bytes, each one that is not an attribute character as `%XX`. */
function extendedOf(name: string): string {
  const bytes = new TextEncoder().encode(name);
  let encoded = '';
  for (const byte of bytes) {
    const character = String.fromCharCode(byte);
    encoded +=
      byte < 0x80 && ATTR_CHAR.test(character)
        ? character
        : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return encoded;
}

/**
 * A `Content-Disposition` value as RFC 6266 and RFC 5987 ask: an ASCII `filename` for clients that read only
 * that, then `filename*` with the name in UTF-8. Neither holds a carriage return, a line feed, or a raw quote
 * or semicolon of the name.
 */
function disposition(type: 'attachment' | 'inline', name: string): string {
  // A lone surrogate has no UTF-8 form; it is written as U+FFFD, as the database would store it.
  const wellFormed = name.toWellFormed();
  return `${type}; filename="${fallbackOf(wellFormed)}"; filename*=UTF-8''${extendedOf(wellFormed)}`;
}

/**
 * The headers of a private file, served by `app` after a permission check: always an attachment, never
 * kept by a cache. The original is offered under the asset's name (`<id>.<extension>` when it has none), a
 * variant under `<id>-<width>.<format>`.
 */
export function privateFileHeaders(
  asset: Pick<MediaAsset, 'id' | 'contentType' | 'name'>,
  variant?: { format: VariantFormat; width: number },
): Record<string, string> {
  const contentType = variant === undefined ? asset.contentType : `image/${variant.format}`;
  let name: string;
  if (variant !== undefined) name = `${asset.id}-${String(variant.width)}.${variant.format}`;
  else if (asset.name !== null && asset.name !== '') name = asset.name;
  else name = `${asset.id}.${extensionOf(asset.contentType)}`;
  return {
    'Content-Type': contentType,
    'Content-Disposition': disposition('attachment', name),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': NOSNIFF,
    'Content-Security-Policy': POLICY,
  };
}

/**
 * The headers of a published copy: kept for an hour by any cache (docs/hardening.md, review H7, files: it was a
 * year). Its name is its content, so no copy is ever a wrong one, but a file taken off the site leaves the public
 * store alone: a cache in front of the site, or a browser, goes on giving the copy it holds for as long as this
 * header lets it. An image is shown inline; a PDF is an attachment, offered under `name` when one is given.
 */
export function publicFileHeaders(file: {
  contentType: MediaContentType;
  kind: Kind;
  name?: string | null;
}): Record<string, string> {
  let contentDisposition: string;
  if (file.kind === 'image') contentDisposition = 'inline';
  else if (file.name !== undefined && file.name !== null && file.name !== '') {
    contentDisposition = disposition('attachment', file.name);
  } else contentDisposition = 'attachment';
  return {
    'Content-Type': file.contentType,
    'Content-Disposition': contentDisposition,
    'Cache-Control': PUBLIC_CACHE,
    'X-Content-Type-Options': NOSNIFF,
    'Content-Security-Policy': POLICY,
  };
}

/**
 * The headers of a drawn picture of a season (docs/slices/P1-21.md, "Serving a picture"): shown inline, and kept
 * for an hour as every published copy is, so that a picture withdrawn with its photograph leaves an edge cache
 * within the hour. Its name is its content too, so no copy is ever a wrong one.
 */
export function pictureFileHeaders(): Record<string, string> {
  return {
    'Content-Type': 'image/jpeg',
    'Content-Disposition': 'inline',
    'Cache-Control': PUBLIC_CACHE,
    'X-Content-Type-Options': NOSNIFF,
    'Content-Security-Policy': POLICY,
  };
}
