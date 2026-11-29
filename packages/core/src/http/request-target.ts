/**
 * The normal form of a request target (docs/slices/P0-10.md, decision 1).
 *
 * The target is read as it arrives on the wire: the text between the method and the protocol version,
 * before any software decodes or resolves it. A target outside the normal form is refused before the
 * framework reads it, so that every later reader (the adapter, the framework, the router, a file lookup)
 * sees one spelling of each address and none of them is left to decide what an odd spelling means.
 *
 * The rule, part by part:
 *
 * - The target begins with exactly one `/`. This keeps out the absolute form (`http://host/...`), the
 *   asterisk form (`*`) and a target that begins with `//`, which several readers take for an address on
 *   another host.
 * - The path holds printable ASCII only, with no `\`. Readers disagree on whether `\` separates segments
 *   and on how a raw byte above 0x7E is decoded; a letter outside ASCII arrives escaped instead.
 * - No segment is empty but one trailing slash. Readers disagree on whether `a//b` is `a/b`, so an
 *   address could be checked under one meaning and answered under another. A trailing slash stays
 *   allowed (P-43): the framework answers `/about/` as `/about`.
 * - No segment is `.` or `..`. Those segments are resolved by some readers and not by others, which lets
 *   an address step outside the place it was checked against.
 * - Every `%` is followed by two hex digits that encode a byte of 0x80 or above, and the escaped bytes,
 *   with the letters around them, decode to UTF-8. An escaped ASCII character (an escaped dot, slash,
 *   backslash or letter) is a second spelling of a character that already has one, and some readers
 *   decode it before they split or resolve the path while others decode it after. Only the bytes of
 *   letters outside ASCII need escaping, and their escapes have one meaning only if they are valid UTF-8.
 * - The target holds no control character, raw in the target or escaped in the path. A control character
 *   ends or splits a line for some readers and not for others, and has no place in an address.
 * - The target holds no `#`. A request target has no fragment, and the readers behind this rule cut a
 *   target at one, so `/a#/b` would be a second spelling of `/a`.
 *
 * The query string is not checked beyond control characters and `#`: the route that reads it parses it.
 */

/** A control character: U+0000 to U+001F and U+007F to U+009F. */
function isControl(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** The value of one hex digit, or -1 when `code` is not one. */
function hexValue(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** True when the request target, as it arrives on the wire, is in normal form. */
export function isNormalTarget(target: string): boolean {
  for (let index = 0; index < target.length; index += 1) {
    const code = target.charCodeAt(index);
    if (isControl(code) || code === 0x23) return false;
  }

  const queryStart = target.indexOf('?');
  const path = queryStart === -1 ? target : target.slice(0, queryStart);

  if (!path.startsWith('/') || path.startsWith('//')) return false;

  // The path as bytes: each ASCII character as itself and each escape as the byte it encodes.
  const bytes: number[] = [];
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code < 0x21 || code > 0x7e || code === 0x5c) return false;
    if (code !== 0x25) {
      bytes.push(code);
      continue;
    }
    const high = hexValue(path.charCodeAt(index + 1));
    const low = hexValue(path.charCodeAt(index + 2));
    if (high === -1 || low === -1) return false;
    const byte = high * 16 + low;
    if (byte < 0x80) return false;
    bytes.push(byte);
    index += 2;
  }

  let decoded: string;
  try {
    decoded = utf8.decode(new Uint8Array(bytes));
  } catch {
    return false;
  }
  for (let index = 0; index < decoded.length; index += 1) {
    if (isControl(decoded.charCodeAt(index))) return false;
  }

  const segments = path.slice(1).split('/');
  const last = segments.length - 1;
  for (const [index, segment] of segments.entries()) {
    if (segment === '' && index !== last) return false;
    if (segment === '.' || segment === '..') return false;
  }
  return true;
}
