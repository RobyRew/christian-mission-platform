// The one rule for the address of a link in a page (docs/slices/P1-04.md, decision 8): an `https:` address
// or a path of the site, and nothing else. It imports only the limits, which import nothing, so the browser
// and the server run the same code.

import { HREF_MAX } from './limits.ts';

/** `https://` at the start, in any case: the only scheme a link may have. */
const HTTPS = /^https:\/\//i;

/**
 * A path of the site: `/`, not followed by a second `/` or a `\` (which a browser reads as the start of
 * another host), then letters, digits and `-._~/?#=&%+` only.
 */
const SITE_PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?#=&%+]*$/;

/** True when the text holds a space or a control character, which no address of a link holds. */
function hasSpaceOrControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit <= 0x20 || (unit >= 0x7f && unit <= 0x9f)) return true;
  }
  return false;
}

/** The number of code points of `value`. */
function codePoints(value: string): number {
  return Array.from(value).length;
}

/**
 * Checks the address of a link. The value is trimmed; an `https:` address with a host and without a user
 * name or password comes back as `URL` writes it, a path of the site as written. Anything else (`http:`,
 * `javascript:`, `data:`, `mailto:`, `tel:`, a protocol-relative `//host`, an empty value, a value longer
 * than `HREF_MAX` characters, before or after `URL` writes it) is refused with `link`.
 */
export function safeHref(value: string): { href: string } | { error: 'link' } {
  const trimmed = value.trim();
  // A value of more UTF-16 units than twice the limit holds more code points than the limit.
  if (trimmed === '' || trimmed.length > HREF_MAX * 2 || codePoints(trimmed) > HREF_MAX) {
    return { error: 'link' };
  }
  if (hasSpaceOrControl(trimmed)) return { error: 'link' };

  if (trimmed.startsWith('/')) {
    return SITE_PATH.test(trimmed) ? { href: trimmed } : { error: 'link' };
  }

  if (!HTTPS.test(trimmed)) return { error: 'link' };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { error: 'link' };
  }
  if (url.protocol !== 'https:' || url.hostname === '') return { error: 'link' };
  if (url.username !== '' || url.password !== '') return { error: 'link' };
  if (url.href.length > HREF_MAX) return { error: 'link' };
  return { href: url.href };
}
