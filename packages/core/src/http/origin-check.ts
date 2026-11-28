/**
 * The origin check of every state-changing request (docs/slices/P0-10.md, decision 5), which replaces
 * the framework's own: behind the reverse proxy the framework compares against the address the proxy
 * reached, not the one the browser used.
 *
 * Answers: `pass`; `no-origin` when neither `Origin` nor `Referer` is sent; `origin` when the origin sent
 * is not the service's or cannot be read; `host` when the host the request arrived for is not the
 * service's host.
 */

import { isOrigin } from '../origin.ts';

export type OriginAnswer = 'pass' | 'no-origin' | 'origin' | 'host';

/** Methods that change nothing, which a page may send from anywhere (a link, an image). */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/** `host` or `host:port`, with a name, an IPv4 address or a bracketed IPv6 address. */
const HOST_FORM = /^(?:[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/;

function parse(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/**
 * The origin an `Origin` header names, or null when the header is not an origin: `null`, a value that
 * does not parse, or one with a path, a query, a fragment or a user name.
 */
function originOfOriginHeader(value: string): URL | null {
  if (value.endsWith('/')) return null;
  const url = parse(value);
  if (!url || url.origin === 'null') return null;
  return url.href === `${url.origin}/` ? url : null;
}

/** The origin of a `Referer` header, which carries a whole address, or null when it does not parse. */
function originOfReferer(value: string): URL | null {
  const url = parse(value);
  return url && url.origin !== 'null' ? url : null;
}

function sameOrigin(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.hostname === b.hostname && a.port === b.port;
}

/** True when the host header value names the expected origin's host and port. */
function sameHost(value: string, expected: URL): boolean {
  if (!HOST_FORM.test(value)) return false;
  const url = parse(`${expected.protocol}//${value}`);
  return url !== null && url.hostname === expected.hostname && url.port === expected.port;
}

/** Checks a request against the service's configured origin. `GET` and `HEAD` always pass. */
export function checkOrigin(
  request: { method: string; headers: Headers },
  origin: string,
): OriginAnswer {
  if (!isOrigin(origin)) throw new TypeError('the configured origin is not an origin');
  if (SAFE_METHODS.has(request.method)) return 'pass';
  const expected = new URL(origin);
  const { headers } = request;

  const originHeader = headers.get('origin');
  const referer = headers.get('referer');
  let sent: URL | null;
  if (originHeader !== null) sent = originOfOriginHeader(originHeader);
  else if (referer !== null) sent = originOfReferer(referer);
  else return 'no-origin';
  if (!sent || !sameOrigin(sent, expected)) return 'origin';

  // Headers joins repeated fields with a comma, and a list of hosts names no single host.
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  if (host === null || host.includes(',') || !sameHost(host, expected)) return 'host';
  return 'pass';
}
