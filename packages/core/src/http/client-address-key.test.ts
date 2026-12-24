/**
 * The key a limit counts a request under (docs/slices/P0-02c.md, part 2, ruling 3; the lead's ruling 13):
 * `limitKey`, which `app`'s sign-in limit and `web`'s forms both read. When the framework cannot give the
 * socket's peer (its getter throws, as Astro's does when the adapter gives no address, or it gives an
 * empty text), the request is keyed as `UNKNOWN_PEER`, whatever `X-Forwarded-For` says. Every address is
 * from the documentation ranges.
 */
import { describe, expect, test } from 'vitest';

import {
  type LimitContext,
  limitKey,
  parseTrustedProxies,
  type TrustedProxies,
  UNKNOWN_PEER,
} from './client-address.ts';

const ORIGIN = 'https://app.example.org';
const PROXY = '10.0.0.2';

function trustedOf(text: string): TrustedProxies {
  const parsed = parseTrustedProxies(text);
  if (parsed === null) throw new Error('The trusted proxies of the test are out of form.');
  return parsed;
}

const NONE = trustedOf('');
/** The one proxy trusted: with a peer, the last entry of `X-Forwarded-For` would be read. */
const BEHIND_PROXY = trustedOf(PROXY);

function requestWith(forwardedFor?: string): Request {
  const headers = new Headers();
  if (forwardedFor !== undefined) headers.set('x-forwarded-for', forwardedFor);
  return new Request(new URL('/auth/sign-in', ORIGIN), { headers });
}

describe('the /48 of an address', () => {
  test('holds every /64 a server is given, and an IPv4 address stays itself', () => {
    const wide = (peer: string): string => limitKey(givenPeer(peer), NONE, 48);
    expect(wide('2001:db8:1:1::1')).toBe('2001:db8:1::/48');
    expect(wide('2001:db8:1:ffff::1')).toBe(wide('2001:db8:1:1::1'));
    expect(wide('2001:db8:2:1::1')).not.toBe(wide('2001:db8:1:1::1'));
    expect(limitKey(givenPeer('2001:db8:1:1::1'), NONE)).toBe('2001:db8:1:1::/64');
    expect(wide('192.0.2.1')).toBe('192.0.2.1');
  });
});

/** A context whose peer getter throws, as the framework's does when the adapter gives no address. */
function throwingPeer(forwardedFor?: string): LimitContext {
  const request = requestWith(forwardedFor);
  return {
    get clientAddress(): string {
      throw new Error('clientAddress is not available in this environment');
    },
    request,
  };
}

/** A context whose peer is `peer` as the framework gives it; a value of another type through a cast. */
function givenPeer(peer: unknown, forwardedFor?: string): LimitContext {
  return { clientAddress: peer, request: requestWith(forwardedFor) } as LimitContext;
}

describe('limitKey with a peer the framework cannot give (ruling 13)', () => {
  test('the key of the unknown peer is its own word', () => {
    expect(UNKNOWN_PEER).toBe('unknown');
  });

  test('a peer getter that throws keys the request as unknown', () => {
    expect(limitKey(throwingPeer(), NONE)).toBe(UNKNOWN_PEER);
    expect(limitKey(throwingPeer(), BEHIND_PROXY)).toBe(UNKNOWN_PEER);
  });

  test('an empty peer keys the request as unknown', () => {
    expect(limitKey(givenPeer(''), NONE)).toBe(UNKNOWN_PEER);
    expect(limitKey(givenPeer(''), BEHIND_PROXY)).toBe(UNKNOWN_PEER);
  });

  test('a peer that is no text keys the request as unknown', () => {
    for (const peer of [undefined, null, 0]) {
      expect(limitKey(givenPeer(peer), NONE), String(peer)).toBe(UNKNOWN_PEER);
    }
  });

  test('without a peer, X-Forwarded-For is not read, behind a trusted proxy or not', () => {
    const header = '192.0.2.7, 203.0.113.50';
    expect(limitKey(throwingPeer(header), NONE)).toBe(UNKNOWN_PEER);
    expect(limitKey(throwingPeer(header), BEHIND_PROXY)).toBe(UNKNOWN_PEER);
    expect(limitKey(givenPeer('', header), BEHIND_PROXY)).toBe(UNKNOWN_PEER);
  });

  test('the requests without a peer share one key, and none of them shares a peer’s', () => {
    const keys = new Set([
      limitKey(throwingPeer(), NONE),
      limitKey(throwingPeer('203.0.113.9'), BEHIND_PROXY),
      limitKey(givenPeer(''), NONE),
    ]);
    expect([...keys]).toEqual([UNKNOWN_PEER]);
    expect(limitKey(givenPeer('198.51.100.7'), NONE)).not.toBe(UNKNOWN_PEER);
  });

  test('a peer that is given is keyed by its address: the cases above are not keyed as unknown for want of one', () => {
    expect(limitKey(givenPeer('198.51.100.7'), NONE)).toBe('198.51.100.7');
    expect(limitKey(givenPeer('::ffff:198.51.100.8'), NONE)).toBe('198.51.100.8');
    expect(limitKey(givenPeer('2001:db8:4::1'), NONE)).toBe('2001:db8:4:0::/64');
    expect(limitKey(givenPeer(PROXY, '192.0.2.7, 203.0.113.50'), BEHIND_PROXY)).toBe(
      '203.0.113.50',
    );
    expect(limitKey(givenPeer('198.51.100.9', '203.0.113.50'), NONE)).toBe('198.51.100.9');
  });
});
