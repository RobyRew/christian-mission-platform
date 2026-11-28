/**
 * What the tools and the tests need to know about the address of a database, without connecting to it.
 *
 * Where an address leads, which database it names and which password it carries are read with the driver's
 * own reader of addresses (`pg-connection-string`, the one `pg` connects with), not with a second reading of
 * the text. The two readings differ: the driver lets a `host` or a `password` given as a parameter of the
 * query win over the one before the path, and counts the last of several parameters with one name. A check
 * that read the address another way could be passed by an address the driver then takes somewhere else
 * (docs/slices/P0-03b.md, P-67).
 *
 * The driver's reader opens the certificate files an address names (`sslcert`, `sslkey`, `sslrootcert`), so
 * reading such an address reads those files, as connecting with it would.
 */
import { parse as readAsDriver } from 'pg-connection-string';

type Read = ReturnType<typeof readAsDriver>;

/**
 * Why the driver could not read an address, said in words of this file's own: what the driver throws is
 * not passed on, since an error of the URL standard's reader carries the text it was given.
 */
function problemOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  // A failure of the file system has a code such as ENOENT: a certificate file the address names.
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) {
    return `a certificate file it names could not be opened (${code})`;
  }
  if (error instanceof URIError) return 'an escape in it is malformed';
  return 'it is not an address the driver reads';
}

/** What the driver reads in an address, or why it cannot read it. */
function driverReads(url: string): { read: Read } | { problem: string } {
  try {
    return { read: readAsDriver(url) };
  } catch (error) {
    return { problem: problemOf(error) };
  }
}

function read(url: string): Read | undefined {
  const outcome = driverReads(url);
  return 'read' in outcome ? outcome.read : undefined;
}

/** Why the driver cannot read an address, without any part of the address; nothing when it can. */
export function addressProblem(url: string): string | undefined {
  const outcome = driverReads(url);
  return 'problem' in outcome ? outcome.problem : undefined;
}

/**
 * An address that names a socket directory may leave its host out and still carry a user:
 * `postgres://postgres@/postgres?host=/directory`. The driver reads that form; the URL standard does not, so
 * a host is lent to it while it is taken apart and taken back when it is written.
 */
const LENT_HOST = 'host.invalid';

/** A new error each time: the one the URL standard's reader throws carries the whole text, password included. */
function unreadable(): Error {
  return new Error('The address of the database cannot be taken apart to write another into it');
}

function parse(url: string): { address: URL; lent: boolean } {
  if (URL.canParse(url)) return { address: new URL(url), lent: false };
  const lent = url.replace('@/', `@${LENT_HOST}/`);
  if (!url.includes('@/') || !URL.canParse(lent)) throw unreadable();
  return { address: new URL(lent), lent: true };
}

function write({ address, lent }: { address: URL; lent: boolean }): string {
  const written = address.toString();
  return lent ? written.replace(`@${LENT_HOST}/`, '@/') : written;
}

/**
 * The same address, for another database of the same server. A name the driver would read back as another
 * one (it leaves an escaped `/`, `?` or `#` of a path as it is) is refused, and so are an empty name, with
 * which the driver would choose a database itself, and an address whose path is not its database: the
 * address written is the one a caller connects to.
 */
export function withDatabase(url: string, database: string): string {
  const parsed = parse(url);
  parsed.address.pathname = `/${encodeURIComponent(database)}`;
  const written = write(parsed);
  if (database === '' || databaseOf(written) !== database) {
    throw new Error('The name of the database cannot be written into this address');
  }
  return written;
}

/** The name of the database the driver reads in an address; empty when the address names none. */
export function databaseOf(url: string): string {
  return read(url)?.database ?? '';
}

/** The password the driver reads in an address, or nothing. */
export function passwordOf(url: string): string | undefined {
  const password = read(url)?.password;
  return password === undefined || password === '' ? undefined : password;
}

/** The loopback names, as the driver gives a host: an IPv6 address without its brackets. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * Whether an address leads to this machine: its host, as the driver reads it, is the loopback address or a
 * socket directory. An address that names no host is not counted: the driver then takes the host from its
 * environment (`PGHOST`), which says nothing here.
 */
export function isLocalAddress(url: string): boolean {
  const host = read(url)?.host;
  if (host === undefined || host === null || host === '') return false;
  return host.startsWith('/') || LOOPBACK_HOSTS.has(host);
}
