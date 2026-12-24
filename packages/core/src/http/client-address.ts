/**
 * The client's network address (docs/slices/P0-10.md, decision 7; docs/slices/P0-07.md, decision 12).
 *
 * Behind trusted proxies the client is the rightmost entry of `X-Forwarded-For` that no trusted proxy
 * covers: each proxy appends the address it was reached from, so the entries right of the client are the
 * proxies' own and the ones left of it were written by whoever sent the request and prove nothing. The
 * framework reads the first entry, which is why this repository reads the address itself. A trusted proxy
 * is an exact address or a CIDR range, since a proxy's address on a container network changes when the
 * proxy is recreated.
 */

import { isIP } from 'node:net';

/** The eight 16-bit groups of an IPv6 address, or null when `address` is not one. */
function ipv6Groups(address: string): number[] | null {
  if (isIP(address) !== 6) return null;
  let text = address.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);

  // A dotted IPv4 tail stands for the last two groups.
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [, head = '', a = '0', b = '0', c = '0', d = '0'] = dotted;
    const high = (Number(a) * 256 + Number(b)).toString(16);
    const low = (Number(c) * 256 + Number(d)).toString(16);
    text = `${head}${high}:${low}`;
  }

  const [left = '', right] = text.split('::');
  const leftGroups = left === '' ? [] : left.split(':');
  const rightGroups = right === undefined || right === '' ? [] : right.split(':');
  const missing = 8 - leftGroups.length - rightGroups.length;
  const all = [
    ...leftGroups,
    ...Array<string>(right === undefined ? 0 : missing).fill('0'),
    ...rightGroups,
  ];
  if (all.length !== 8) return null;
  return all.map((group) => Number.parseInt(group, 16));
}

/**
 * An address in one spelling: an IPv4-mapped IPv6 address as its IPv4 address, an IPv6 address in lower
 * case, anything else as given.
 */
function normalise(address: string): string {
  const groups = ipv6Groups(address);
  if (!groups) return address;
  const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (mapped) {
    const high = groups[6] ?? 0;
    const low = groups[7] ?? 0;
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
  }
  return address.toLowerCase();
}

/** What `clientAddress` asks of the trusted proxies: whether an address is one of them. */
export interface TrustedProxies {
  has(address: string): boolean;
}

/**
 * The trusted proxies a setting names, as `parseTrustedProxies` gives them: a set of the entries in one
 * spelling (an exact address, or a network and its prefix), so a reader of the settings sees what was
 * taken. Its `has` answers whether an address lies in one of the entries, not whether a text is a member.
 */
export interface TrustedProxySet extends TrustedProxies, ReadonlySet<string> {
  has(address: string): boolean;
}

/** An address as bits: an IPv4 address as two 16-bit groups (32 bits), an IPv6 address as eight (128). */
interface Bits {
  family: 4 | 6;
  groups: number[];
}

/** A trusted entry: a network's bits and its prefix length (an exact address has the full length). */
interface Range extends Bits {
  prefix: number;
}

/** The bits of an address in its one spelling, or null when `address` is not an address. */
function bitsOf(address: string): Bits | null {
  const spelled = normalise(address);
  if (isIP(spelled) === 4) {
    const [a = 0, b = 0, c = 0, d = 0] = spelled.split('.').map(Number);
    return { family: 4, groups: [a * 256 + b, c * 256 + d] };
  }
  const groups = ipv6Groups(spelled);
  return groups ? { family: 6, groups } : null;
}

/** The mask of the `index`th 16-bit group under a prefix of `prefix` bits. */
function groupMask(prefix: number, index: number): number {
  const bits = Math.min(16, Math.max(0, prefix - 16 * index));
  return bits === 0 ? 0 : (0xffff << (16 - bits)) & 0xffff;
}

/** Whether `bits` lie in `range`, compared group by group under the range's prefix. */
function covers(range: Range, bits: Bits): boolean {
  let groups = bits.groups;
  if (range.family !== bits.family) {
    // An IPv4 address lies in an IPv6 range through its mapped spelling (::ffff:a.b.c.d). An IPv6 address
    // never lies in an IPv4 range: its mapped spelling was already read as IPv4 by `bitsOf`.
    if (bits.family === 6) return false;
    groups = [0, 0, 0, 0, 0, 0xffff, ...bits.groups];
  }
  return range.groups.every(
    (group, index) =>
      ((groups[index] ?? 0) & groupMask(range.prefix, index)) ===
      (group & groupMask(range.prefix, index)),
  );
}

/** A prefix length as written after the slash: digits without a leading zero. */
const PREFIX = /^[1-9]\d{0,2}$/;

/** One entry of the setting as a range, or null when it is neither an address nor a range of one. */
function parseEntry(entry: string): Range | null {
  const slash = entry.indexOf('/');
  const written = slash === -1 ? entry : entry.slice(0, slash);
  const bits = bitsOf(written);
  if (!bits) return null;
  if (slash === -1) return { ...bits, prefix: bits.family === 4 ? 32 : 128 };
  const length = entry.slice(slash + 1);
  if (!PREFIX.test(length)) return null;
  let prefix = Number(length);
  let range: Bits = bits;
  if (bits.family === 4 && isIP(written) === 6) {
    // A range written in the mapped spelling (::ffff:10.0.0.0/104) is the IPv4 range it maps when it lies
    // inside ::ffff:0:0/96, and an IPv6 range otherwise.
    if (prefix >= 96) prefix -= 96;
    else range = { family: 6, groups: ipv6Groups(written) ?? [] };
  }
  if (prefix === 0 || prefix > (range.family === 4 ? 32 : 128)) return null;
  // Bits set beyond the prefix (10.0.0.1/8) are dropped: the range is its network.
  return {
    family: range.family,
    prefix,
    groups: range.groups.map((group, index) => group & groupMask(prefix, index)),
  };
}

/** The eight groups of an IPv6 address in the short spelling: the longest run of zero groups as `::`. */
function spellIpv6(groups: readonly number[]): string {
  let start = -1;
  let length = 0;
  for (let index = 0; index < groups.length; index += 1) {
    let run = 0;
    while (groups[index + run] === 0) run += 1;
    if (run > length && run > 1) {
      start = index;
      length = run;
    }
  }
  const hex = groups.map((group) => group.toString(16));
  if (start === -1) return hex.join(':');
  return `${hex.slice(0, start).join(':')}::${hex.slice(start + length).join(':')}`;
}

/** A range in one spelling: its network's address, then the prefix when it is not the full length. */
function spell(range: Range): string {
  const address =
    range.family === 4
      ? range.groups.flatMap((group) => [group >> 8, group & 0xff]).join('.')
      : spellIpv6(range.groups);
  const full = range.family === 4 ? 32 : 128;
  return range.prefix === full ? address : `${address}/${String(range.prefix)}`;
}

/** The set `parseTrustedProxies` gives: the entries' spellings as members, the ranges behind `has`. */
class RangeSet extends Set<string> implements TrustedProxySet {
  readonly #ranges: readonly Range[];

  constructor(ranges: readonly Range[]) {
    super();
    this.#ranges = ranges;
    for (const range of ranges) super.add(spell(range));
  }

  override has(address: string): boolean {
    const bits = bitsOf(address);
    return bits !== null && this.#ranges.some((range) => covers(range, bits));
  }
}

/**
 * The trusted proxies a setting names: entries separated by commas, the spaces around an entry dropped,
 * each an IPv4 or IPv6 address or a CIDR range of either. An empty text trusts nothing. Null when an entry
 * is neither, is empty, or is a range of prefix 0, which would trust every address.
 */
export function parseTrustedProxies(text: string): TrustedProxySet | null {
  if (text === '') return new RangeSet([]);
  const ranges: Range[] = [];
  for (const entry of text.split(',')) {
    const range = parseEntry(entry.trim());
    if (!range) return null;
    ranges.push(range);
  }
  return new RangeSet(ranges);
}

/**
 * The client's address. When the socket's peer is not trusted, the peer, whatever the header says. When
 * it is, the entries of `X-Forwarded-For` are read from the right: the first one that is an address and is
 * not trusted is the client. An entry that is not an address was not written by a trusted proxy and ends
 * the reading; the client is then the entry right of it (the nearest hop read), or the peer when there is
 * none. When every entry is trusted, the leftmost one; with no header, the peer.
 */
export function clientAddress(
  peer: string,
  forwardedFor: string | null,
  trusted: TrustedProxies,
): string {
  const client = normalise(peer);
  if (!trusted.has(peer) && !trusted.has(client)) return client;
  if (forwardedFor === null) return client;
  const entries = forwardedFor.split(',');
  let nearest: string | null = null;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = (entries[index] ?? '').trim();
    if (isIP(entry) === 0) return nearest ?? client;
    const address = normalise(entry);
    if (!trusted.has(entry) && !trusted.has(address)) return address;
    nearest = address;
  }
  return nearest ?? client;
}

/** How much of an IPv6 address a limit counts it by: a subscriber's network, or the block a server is given. */
export type NetworkPrefix = 64 | 48;

/**
 * The key a limit counts an address under: an IPv4 address as itself, an IPv6 address by its /64, since
 * one subscriber is usually given a whole /64 and could otherwise change address at every request. A limit
 * that a rented server with thousands of /64 would pass takes a second bucket by the /48.
 */
export function addressKey(address: string, prefix: NetworkPrefix = 64): string {
  const client = normalise(address);
  const groups = ipv6Groups(client);
  if (!groups) return client;
  return `${groups
    .slice(0, prefix / 16)
    .map((group) => group.toString(16))
    .join(':')}::/${String(prefix)}`;
}

/** The key of a request whose peer the framework cannot give: such requests share one bucket. */
export const UNKNOWN_PEER = 'unknown';

/** What `limitKey` reads of a request: the framework's peer address and the request's headers. */
export interface LimitContext {
  readonly clientAddress: string;
  readonly request: Request;
}

/**
 * The socket's peer as the framework gives it, or `null` when it has none to give. The framework reads
 * no forwarded header for it here: a service trusts no host in its configuration, so its `clientAddress`
 * is the peer.
 */
function peerOf(context: LimitContext): string | null {
  try {
    const peer = context.clientAddress;
    return typeof peer === 'string' && peer !== '' ? peer : null;
  } catch {
    // The framework throws when its adapter gives no address for a request.
    return null;
  }
}

/**
 * The key a limit counts a request under (docs/slices/P0-02c.md, part 2, ruling 3): its client's address
 * as `clientAddress` reads it from the peer and `X-Forwarded-For` behind `trusted`, an IPv6 address by its
 * /64, or by the `prefix` asked for; `UNKNOWN_PEER` when the framework gives no peer. `app` and `web` both read it here.
 */
export function limitKey(
  context: LimitContext,
  trusted: TrustedProxies,
  prefix: NetworkPrefix = 64,
): string {
  const peer = peerOf(context);
  if (peer === null) return UNKNOWN_PEER;
  const client = clientAddress(peer, context.request.headers.get('x-forwarded-for'), trusted);
  return addressKey(client, prefix);
}
