/**
 * The client's network address (docs/slices/P0-10.md, decision 7).
 *
 * Behind a trusted proxy the client is the last entry of `X-Forwarded-For`, the one that proxy appended.
 * Earlier entries were written by whoever sent the request and prove nothing; the framework reads the
 * first one, which is why this repository reads the address itself.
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

/**
 * The client's address. When the socket's peer is one of the trusted proxies, the last entry of
 * `X-Forwarded-For`; when that entry is missing or is not an address, the peer. Otherwise the peer,
 * whatever the header says.
 */
export function clientAddress(
  peer: string,
  forwardedFor: string | null,
  trusted: ReadonlySet<string>,
): string {
  const client = normalise(peer);
  if (!trusted.has(peer) && !trusted.has(client)) return client;
  if (forwardedFor === null) return client;
  const last = forwardedFor.split(',').at(-1)?.trim() ?? '';
  return isIP(last) === 0 ? client : normalise(last);
}

/**
 * The key a limit counts an address under: an IPv4 address as itself, an IPv6 address by its /64, since
 * one subscriber is usually given a whole /64 and could otherwise change address at every request.
 */
export function addressKey(address: string): string {
  const client = normalise(address);
  const groups = ipv6Groups(client);
  if (!groups) return client;
  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(':')}::/64`;
}
