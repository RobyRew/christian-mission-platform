import { describe, expect, test } from 'vitest';

import { addressKey, clientAddress } from './client-address.ts';

const TRUSTED: ReadonlySet<string> = new Set(['10.0.0.1', '10.0.0.2']);

describe('clientAddress for a peer that is not trusted', () => {
  test('gives the peer, whatever X-Forwarded-For says', () => {
    expect(clientAddress('203.0.113.9', '198.51.100.7', TRUSTED)).toBe('203.0.113.9');
    expect(clientAddress('203.0.113.9', '198.51.100.7, 10.0.0.1', TRUSTED)).toBe('203.0.113.9');
    expect(clientAddress('203.0.113.9', '10.0.0.1', TRUSTED)).toBe('203.0.113.9');
    expect(clientAddress('203.0.113.9', null, TRUSTED)).toBe('203.0.113.9');
  });

  test('gives the peer when no proxy is trusted at all', () => {
    expect(clientAddress('10.0.0.1', '198.51.100.7', new Set())).toBe('10.0.0.1');
  });

  test('does not trust an address that only looks like a trusted one', () => {
    expect(clientAddress('10.0.0.10', '198.51.100.7', TRUSTED)).toBe('10.0.0.10');
    expect(clientAddress('10.0.0.', '198.51.100.7', TRUSTED)).toBe('10.0.0.');
  });
});

describe('clientAddress for a trusted peer', () => {
  test('gives the only entry of X-Forwarded-For', () => {
    expect(clientAddress('10.0.0.1', '198.51.100.7', TRUSTED)).toBe('198.51.100.7');
  });

  test('gives the last entry, not the first', () => {
    expect(clientAddress('10.0.0.1', '192.0.2.99, 198.51.100.7', TRUSTED)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.2', '192.0.2.1, 192.0.2.2, 198.51.100.7', TRUSTED)).toBe(
      '198.51.100.7',
    );
  });

  test('gives the last entry when the entries have no space between them', () => {
    expect(clientAddress('10.0.0.1', '192.0.2.99,198.51.100.7', TRUSTED)).toBe('198.51.100.7');
  });

  test('trims the spaces around the entry', () => {
    expect(clientAddress('10.0.0.1', '  198.51.100.7  ', TRUSTED)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.1', '192.0.2.99 ,  198.51.100.7 ', TRUSTED)).toBe('198.51.100.7');
  });

  test('gives an IPv6 entry as written', () => {
    expect(clientAddress('10.0.0.1', '192.0.2.99, 2001:db8::7', TRUSTED)).toBe('2001:db8::7');
  });

  test('gives the peer when there is no X-Forwarded-For', () => {
    expect(clientAddress('10.0.0.1', null, TRUSTED)).toBe('10.0.0.1');
  });

  test('gives the peer when X-Forwarded-For is empty', () => {
    expect(clientAddress('10.0.0.1', '', TRUSTED)).toBe('10.0.0.1');
  });

  test('gives the last entry when the trusted peer is an IPv6 address', () => {
    expect(clientAddress('fd00::1', '198.51.100.7', new Set(['fd00::1']))).toBe('198.51.100.7');
  });
});

// A peer or an entry in the IPv4-mapped IPv6 spelling is the IPv4 address it maps, also for a set of
// exact addresses, whose `has` knows one spelling only.
describe('clientAddress and the IPv4-mapped spelling, with a set of exact addresses', () => {
  test('a peer in the mapped spelling of a trusted address is trusted', () => {
    expect(clientAddress('::ffff:10.0.0.1', '198.51.100.7', TRUSTED)).toBe('198.51.100.7');
  });

  test('an entry in the mapped spelling of a trusted address is read past', () => {
    expect(clientAddress('10.0.0.1', '198.51.100.7, ::ffff:10.0.0.2', TRUSTED)).toBe(
      '198.51.100.7',
    );
  });

  test('the client entry is given in its one spelling', () => {
    expect(clientAddress('10.0.0.1', '::ffff:198.51.100.7', TRUSTED)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.1', '192.0.2.99, 2001:DB8::7', TRUSTED)).toBe('2001:db8::7');
  });
});

describe('addressKey', () => {
  test('gives two IPv4 addresses different keys and one address the same key', () => {
    expect(addressKey('198.51.100.7')).not.toBe(addressKey('198.51.100.8'));
    expect(addressKey('198.51.100.7')).not.toBe(addressKey('198.51.101.7'));
    expect(addressKey('198.51.100.7')).toBe(addressKey('198.51.100.7'));
  });

  test('gives two addresses of one IPv6 /64 the same key', () => {
    expect(addressKey('2001:db8:1:2::1')).toBe(addressKey('2001:db8:1:2::2'));
    expect(addressKey('2001:db8:1:2::1')).toBe(addressKey('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    expect(addressKey('2001:db8:1:2:0:0:0:1')).toBe(addressKey('2001:db8:1:2:abcd:1234:5678:9abc'));
  });

  test('gives two addresses of different IPv6 /64 networks different keys', () => {
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:3::1'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:2:2::1'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db9:1:2::1'));
    expect(addressKey('2001:db8:1:2::1')).not.toBe(addressKey('2001:db8:1:1::1'));
  });

  test('reads a compressed and an expanded form of one address as the same', () => {
    expect(addressKey('2001:db8::1')).toBe(addressKey('2001:0db8:0000:0000:0000:0000:0000:0001'));
    expect(addressKey('2001:db8::1')).toBe(addressKey('2001:0db8:0:0:0:0:0:2'));
  });

  test('reads the letters of an IPv6 address in either case as the same', () => {
    expect(addressKey('2001:DB8:ABCD:1::1')).toBe(addressKey('2001:db8:abcd:1::1'));
  });

  test('gives a compressed address in the first 64 bits its own network', () => {
    expect(addressKey('2001:db8::1')).not.toBe(addressKey('2001:db8:0:1::1'));
    expect(addressKey('2001:db8::1')).toBe(addressKey('2001:db8:0:0:1::1'));
  });

  test('gives an IPv4 address and an IPv6 network different keys', () => {
    expect(addressKey('198.51.100.7')).not.toBe(addressKey('2001:db8:1:2::1'));
  });
});

describe('clientAddress for a trusted peer whose last entry is no address', () => {
  const trusted = new Set(['10.0.0.1']);

  // What a proxy appends is an address. Anything else in that place was not written by it.
  test.each(['203.0.113.9, unknown', '203.0.113.9, <script>', '203.0.113.9, ', '203.0.113.9,', ''])(
    'gives the peer for %j',
    (forwardedFor) => {
      expect(clientAddress('10.0.0.1', forwardedFor, trusted)).toBe('10.0.0.1');
    },
  );
});
