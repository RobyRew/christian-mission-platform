/**
 * What the tools and the tests need to know about the address of a database, without connecting to it.
 */

/**
 * An address that names a socket directory may leave its host out and still carry a user:
 * `postgres://postgres@/postgres?host=/directory`. The driver reads that form; the URL standard does not, so
 * a host is lent to it while it is taken apart and taken back when it is written.
 */
const LENT_HOST = 'host.invalid';

function parse(url: string): { address: URL; lent: boolean } {
  try {
    return { address: new URL(url), lent: false };
  } catch (error) {
    if (!url.includes('@/')) throw error;
    return { address: new URL(url.replace('@/', `@${LENT_HOST}/`)), lent: true };
  }
}

function write({ address, lent }: { address: URL; lent: boolean }): string {
  const written = address.toString();
  return lent ? written.replace(`@${LENT_HOST}/`, '@/') : written;
}

/** The same address, for another database of the same server. */
export function withDatabase(url: string, database: string): string {
  const parsed = parse(url);
  parsed.address.pathname = `/${encodeURIComponent(database)}`;
  return write(parsed);
}

/** The name of the database an address leads to. */
export function databaseOf(url: string): string {
  return decodeURIComponent(parse(url).address.pathname.replace(/^\//, ''));
}

/** The password an address carries, or nothing. */
export function passwordOf(url: string): string | undefined {
  try {
    const { password } = parse(url).address;
    return password === '' ? undefined : decodeURIComponent(password);
  } catch {
    return undefined;
  }
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Whether an address leads to this machine: the loopback address, or a socket directory named with
 * `?host=/directory`. An address without a host is not counted: the environment decides where it leads.
 */
export function isLocalAddress(url: string): boolean {
  let parsed: { address: URL; lent: boolean };
  try {
    parsed = parse(url);
  } catch {
    return false;
  }
  const socket = parsed.address.searchParams.get('host');
  if (socket !== null) return socket.startsWith('/');
  return !parsed.lent && LOOPBACK_HOSTS.has(parsed.address.hostname);
}
