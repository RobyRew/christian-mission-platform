/**
 * Old addresses and the paths they lead to (docs/slices/P1-15.md, decision 12). The content tool reduces the
 * `from` of each entry of a bundle with `redirectSource` and checks its `to` with `isRedirectTarget`; the
 * public site's middleware reduces the address of a request the same way, looks it up in the stored map
 * and checks the target again before it answers with it. Migration 0025 holds the same rules as checks of
 * the table `redirect`.
 */

/** The query parameters an old address on `/` keeps: the short forms of the old site's pages and posts. */
export const REDIRECT_QUERY_KEYS = ['p', 'page_id'] as const;

/** The longest source, in code points, as the table's check counts them. */
export const REDIRECT_SOURCE_MAX = 500;

/** A path of the site with an optional query, in lower case, as the table's check writes it. */
export const REDIRECT_TARGET = /^\/[a-z0-9/-]*(\?[a-z0-9_=&-]*)?$/;

/** The query parameters a target may name: the language, the season and the kind of resource. */
export const REDIRECT_TARGET_QUERY_KEYS = ['lang', 'season', 'kind'] as const;

/** The value a kept query parameter carries: digits, at most twelve, as the table's check allows. */
const QUERY_DIGITS = /^[0-9]{1,12}$/;

/** One pair of a target's query: a name of the closed list and a value that is not empty. */
const TARGET_PAIR = /^([a-z]+)=([a-z0-9_-]+)$/;

/** Whether a text holds a control character, U+0000 to U+001F or U+007F to U+009F, which the table refuses. */
function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** The number of code points in a text, as PostgreSQL's `length` counts the characters of a `text`. */
function codePoints(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    count += 1;
    // The high half of a surrogate pair and the low half after it are one code point.
    const code = text.charCodeAt(index);
    const next = text.charCodeAt(index + 1);
    if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) index += 1;
  }
  return count;
}

/** The path percent-decoded as UTF-8, or `null` when an escape is malformed or decodes to no UTF-8. */
function decodePath(pathname: string): string | null {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

/** The path without its trailing slashes; `/` stays `/`. */
function withoutTrailingSlash(path: string): string {
  let end = path.length;
  while (end > 1 && path.charAt(end - 1) === '/') end -= 1;
  return path.slice(0, end);
}

/**
 * The query an old address on `/` keeps: the one parameter of `REDIRECT_QUERY_KEYS` that carries digits,
 * written without leading zeros, or `''` when there is none or more than one. A value of zeros names no
 * page, and the table's check takes no number below 1, so it is not a candidate. Every other parameter is
 * ignored; two candidates name two pages, and the address is read as `/`.
 */
function keptQuery(search: URLSearchParams): string {
  const found: string[] = [];
  for (const key of REDIRECT_QUERY_KEYS) {
    for (const value of search.getAll(key)) {
      if (!QUERY_DIGITS.test(value)) continue;
      const number = value.replace(/^0+(?=[0-9])/, '');
      if (number !== '0') found.push(`${key}=${number}`);
    }
  }
  return found.length === 1 ? `?${found.join('')}` : '';
}

/**
 * An old address reduced to the form the map is keyed by (decision 12): the path percent-decoded as UTF-8,
 * in NFC, in lower case, without its trailing slash (`/` stays `/`), at most `REDIRECT_SOURCE_MAX` code
 * points; for the path `/` only, one parameter of `REDIRECT_QUERY_KEYS` with a value of digits. `null` for
 * a path that does not begin with `/`, does not decode, holds a control character or a `?`, or is too long.
 */
export function redirectSource(pathname: string, search: URLSearchParams): string | null {
  if (!pathname.startsWith('/')) return null;
  const decoded = decodePath(pathname);
  if (decoded === null) return null;
  // Lower case after NFC, and NFC again: a letter whose lower case is two code points is composed back
  // where a composed form exists, so one address has one spelling.
  const path = withoutTrailingSlash(decoded.normalize('NFC').toLowerCase().normalize('NFC'));
  if (hasControl(path) || path.includes('?')) return null;
  if (codePoints(path) > REDIRECT_SOURCE_MAX) return null;
  return path === '/' ? `/${keptQuery(search)}` : path;
}

/** Whether a target's query, the text after its `?`, names each parameter of the closed list at most once. */
function isTargetQuery(query: string): boolean {
  const names = new Set<string>();
  for (const pair of query.split('&')) {
    const match = TARGET_PAIR.exec(pair);
    const name = match?.[1];
    if (name === undefined) return false;
    if (!(REDIRECT_TARGET_QUERY_KEYS as readonly string[]).includes(name)) return false;
    if (names.has(name)) return false;
    names.add(name);
  }
  return true;
}

/**
 * Whether a value is a target a redirect may lead to (decision 12): a path of the site matching
 * `REDIRECT_TARGET`, never beginning with `//`, whose query, when it has one, names only
 * `REDIRECT_TARGET_QUERY_KEYS`, each once and with a value.
 */
export function isRedirectTarget(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!REDIRECT_TARGET.test(value) || value.startsWith('//')) return false;
  const queryStart = value.indexOf('?');
  return queryStart === -1 || isTargetQuery(value.slice(queryStart + 1));
}

/** The path of a target, without its query. */
export function redirectTargetPath(target: string): string {
  const queryStart = target.indexOf('?');
  return queryStart === -1 ? target : target.slice(0, queryStart);
}
