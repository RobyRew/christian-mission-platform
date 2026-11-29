/**
 * What counts as the origin of a service in a setting: `https://host[:port]`, or `http://` on the machine
 * itself, where a local test server is reached without encryption.
 */

/** Hosts that name the machine itself. */
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

function parse(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** True for an address over HTTPS, or over HTTP on the machine itself. */
function isEncryptedOrLocal(url: URL): boolean {
  return (
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname))
  );
}

/** True for `https://host[:port]`, or `http://` on the loopback interface, with nothing after the host. */
export function isOrigin(value: string): boolean {
  const url = parse(value);
  if (!url) return false;
  const bare =
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '' &&
    url.username === '' &&
    url.password === '';
  return isEncryptedOrLocal(url) && bare;
}

/**
 * True when a service's origin, as its setting is written, is `https`. The setting is read as `isOrigin`
 * reads it, so that a scheme in capitals or a space before it does not read as plain HTTP.
 */
export function isSecureOrigin(value: string | undefined): boolean {
  if (value === undefined) return false;
  return parse(value)?.protocol === 'https:';
}

/** True for an address a page may load a script from: encrypted or local, without a user name or password. */
export function isScriptAddress(value: string): boolean {
  const url = parse(value);
  return url !== null && isEncryptedOrLocal(url) && url.username === '' && url.password === '';
}
