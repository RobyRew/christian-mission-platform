// P0-07 acceptance 7: clientAddress with trusted CIDR ranges, read from the right (decision 12).
import { describe, expect, test } from 'vitest';

import { clientAddress, parseTrustedProxies } from './client-address.ts';
import type { TrustedProxies } from './client-address.ts';

// Parses a list the test expects to be taken; a null answer fails the test with the text that gave it.
function parse(text: string): TrustedProxies {
  const trusted = parseTrustedProxies(text);
  if (trusted === null) {
    throw new Error(`parseTrustedProxies refused ${JSON.stringify(text)}`);
  }
  return trusted;
}

// The edge network's subnet and a content-delivery range, as a staging deployment would trust them.
const EDGE_AND_CDN = parse('172.18.0.0/16, 198.18.0.0/15');

describe('acceptance 7: the forged leftmost entry', () => {
  test('7.1 a forged leftmost entry is ignored and the rightmost untrusted entry is the client', () => {
    expect(clientAddress('172.18.0.3', '192.0.2.66, 203.0.113.9', EDGE_AND_CDN)).toBe(
      '203.0.113.9',
    );
    expect(clientAddress('172.18.0.3', '192.0.2.66, 192.0.2.67, 203.0.113.9', EDGE_AND_CDN)).toBe(
      '203.0.113.9',
    );
  });
});

describe('acceptance 7: trusted hops in a range', () => {
  test('7.2 behind two trusted hops in ranges the visitor is returned', () => {
    // peer = Traefik on the edge subnet; the last entry = the content-delivery edge; before it, the visitor.
    expect(clientAddress('172.18.0.3', '203.0.113.9, 198.19.4.20', EDGE_AND_CDN)).toBe(
      '203.0.113.9',
    );
    expect(
      clientAddress('172.18.0.3', '192.0.2.66, 203.0.113.9, 198.19.4.20, 172.18.5.1', EDGE_AND_CDN),
    ).toBe('203.0.113.9');
  });

  test('7.2b an address just outside a trusted range is the client', () => {
    expect(clientAddress('172.18.0.3', '203.0.113.9, 172.19.0.1', EDGE_AND_CDN)).toBe('172.19.0.1');
    expect(clientAddress('172.18.0.3', '203.0.113.9, 198.20.0.1', EDGE_AND_CDN)).toBe('198.20.0.1');
  });
});

describe('acceptance 7: an untrusted peer', () => {
  test('7.3 an untrusted peer is the client whatever the header says', () => {
    expect(clientAddress('203.0.113.50', '198.51.100.7', EDGE_AND_CDN)).toBe('203.0.113.50');
    expect(clientAddress('203.0.113.50', '198.51.100.7, 172.18.0.9', EDGE_AND_CDN)).toBe(
      '203.0.113.50',
    );
    expect(clientAddress('172.19.0.1', '198.51.100.7', EDGE_AND_CDN)).toBe('172.19.0.1');
    expect(clientAddress('203.0.113.50', null, EDGE_AND_CDN)).toBe('203.0.113.50');
  });
});

describe('acceptance 7: the end of the reading', () => {
  test('7.4 every entry trusted gives the leftmost entry', () => {
    expect(clientAddress('172.18.0.3', '172.18.0.7, 198.18.0.1', EDGE_AND_CDN)).toBe('172.18.0.7');
    expect(clientAddress('172.18.0.3', '172.18.0.7', EDGE_AND_CDN)).toBe('172.18.0.7');
  });

  test('7.5 an entry that is not an address ends the reading at the nearest hop read', () => {
    expect(
      clientAddress('172.18.0.3', '203.0.113.9, not-an-address, 172.18.0.7', EDGE_AND_CDN),
    ).toBe('172.18.0.7');
    expect(
      clientAddress('172.18.0.3', '203.0.113.9, unknown, 198.18.0.1, 172.18.0.7', EDGE_AND_CDN),
    ).toBe('198.18.0.1');
  });

  test('7.5b an entry that is not an address as the rightmost entry gives the peer', () => {
    expect(clientAddress('172.18.0.3', '203.0.113.9, unknown', EDGE_AND_CDN)).toBe('172.18.0.3');
    expect(clientAddress('172.18.0.3', '203.0.113.9, 10.0.0.0/8', EDGE_AND_CDN)).toBe('172.18.0.3');
  });

  test('7.5c an untrusted entry right of the one that is not an address is the client', () => {
    expect(clientAddress('172.18.0.3', 'unknown, 203.0.113.9, 172.18.0.7', EDGE_AND_CDN)).toBe(
      '203.0.113.9',
    );
  });

  test('7.6 no header gives the peer', () => {
    expect(clientAddress('172.18.0.3', null, EDGE_AND_CDN)).toBe('172.18.0.3');
  });
});

describe('acceptance 7: one spelling for IPv4-mapped IPv6 addresses', () => {
  const RANGE = parse('10.0.0.0/8');

  test('7.7 an IPv4 range covers the mapped spelling of an address in it', () => {
    expect(RANGE.has('::ffff:10.1.2.3')).toBe(true);
    expect(RANGE.has('10.1.2.3')).toBe(true);
    expect(clientAddress('::ffff:10.1.2.3', '198.51.100.7', RANGE)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.1', '198.51.100.7, ::ffff:10.200.0.1', RANGE)).toBe(
      '198.51.100.7',
    );
  });

  test('7.7b an IPv4 range does not cover the mapped spelling of an address outside it', () => {
    expect(RANGE.has('::ffff:11.0.0.1')).toBe(false);
    expect(RANGE.has('::ffff:9.255.255.255')).toBe(false);
    expect(clientAddress('10.0.0.1', '198.51.100.7, ::ffff:11.0.0.1', RANGE)).not.toBe(
      '198.51.100.7',
    );
  });
});

// "After the review: part 1", ruling 15: the three rules between the two families a change could break
// unseen, since every other test keeps an address and its range in one family.
describe('ruling 15: an address of one family and a range of the other', () => {
  test('7.7c a native IPv6 address is in no IPv4 range, even one whose last 32 bits fall in it', () => {
    // ::a00:1 is 10.0.0.1 in the IPv4-compatible spelling; 64:ff9b::a00:1 is 10.0.0.1 behind NAT64.
    // Neither is an IPv4-mapped address, so neither is read as 10.0.0.1.
    const range = parse('10.0.0.0/8');
    expect(range.has('::a00:1')).toBe(false);
    expect(range.has('::10.0.0.1')).toBe(false);
    expect(range.has('64:ff9b::a00:1')).toBe(false);
    expect(clientAddress('10.0.0.1', '198.51.100.7, ::a00:1', range)).toBe('::a00:1');
    expect(clientAddress('10.0.0.1', '198.51.100.7, 64:ff9b::a00:1', range)).toBe('64:ff9b::a00:1');
    expect(clientAddress('::a00:1', '198.51.100.7', range)).toBe('::a00:1');
  });

  test('7.7d an IPv4 address lies in an IPv6 range that holds the mapped block', () => {
    // ::/80 holds ::ffff:0:0/96, so it covers every IPv4 address through its mapped spelling.
    const wide = parse('::/80');
    expect(wide.has('1.2.3.4')).toBe(true);
    expect(wide.has('::ffff:1.2.3.4')).toBe(true);
    expect(wide.has('2001:db8::1')).toBe(false);
    expect(clientAddress('1.2.3.4', '198.51.100.7', wide)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.1', '198.51.100.7, 1.2.3.4', wide)).toBe('198.51.100.7');
    // ::ffff:0:0/95 holds the mapped block too; ::/96 lies beside it and holds none of it.
    expect(parse('::ffff:0:0/95').has('1.2.3.4')).toBe(true);
    expect(parse('::/96').has('1.2.3.4')).toBe(false);
  });

  test('7.7e a range inside ::ffff:0:0/96 covers the IPv4 range it maps and nothing else', () => {
    const tens = parse('::ffff:10.0.0.0/104');
    expect(tens.has('10.1.2.3')).toBe(true);
    expect(tens.has('::ffff:10.255.255.255')).toBe(true);
    expect(tens.has('11.0.0.1')).toBe(false);
    expect(tens.has('9.255.255.255')).toBe(false);
    expect(clientAddress('10.0.0.1', '198.51.100.7, 10.200.0.1', tens)).toBe('198.51.100.7');

    const documentation = parse('::ffff:c000:200/120');
    expect(documentation.has('192.0.2.200')).toBe(true);
    expect(documentation.has('192.0.3.1')).toBe(false);

    const upperHalf = parse('::ffff:128.0.0.0/97');
    expect(upperHalf.has('128.0.0.1')).toBe(true);
    expect(upperHalf.has('127.255.255.255')).toBe(false);

    const one = parse('::ffff:192.0.2.1/128');
    expect(one.has('192.0.2.1')).toBe(true);
    expect(one.has('192.0.2.2')).toBe(false);
  });

  test('7.7f the mapped spelling of a range of prefix 0 is refused', () => {
    // ::ffff:0:0/96 is every IPv4 address, as 0.0.0.0/0 is.
    expect(parseTrustedProxies('::ffff:0:0/96')).toBeNull();
    expect(parseTrustedProxies('::ffff:0.0.0.0/96')).toBeNull();
    expect(parseTrustedProxies('::ffff:10.0.0.0/96')).toBeNull();
    expect(parseTrustedProxies('10.0.0.1, ::ffff:0:0/96')).toBeNull();
  });
});

describe('acceptance 7: IPv6 ranges by their bits', () => {
  test('7.8 a /64 covers its interface identifiers and nothing past them', () => {
    const range = parse('2001:db8:1:2::/64');
    expect(range.has('2001:db8:1:2::1')).toBe(true);
    expect(range.has('2001:db8:1:2:ffff:ffff:ffff:ffff')).toBe(true);
    expect(range.has('2001:db8:1:3::')).toBe(false);
    expect(range.has('2001:db8:1:1:ffff:ffff:ffff:ffff')).toBe(false);
    expect(clientAddress('2001:db8:1:2::10', '2001:db8:9::7', range)).toBe('2001:db8:9::7');
  });

  test('7.8b a /56 that does not fall on a group edge covers half a group', () => {
    const range = parse('2001:db8:ab:cd00::/56');
    expect(range.has('2001:db8:ab:cd00::1')).toBe(true);
    expect(range.has('2001:db8:ab:cdff:ffff:ffff:ffff:ffff')).toBe(true);
    expect(range.has('2001:db8:ab:ce00::')).toBe(false);
    expect(range.has('2001:db8:ab:ccff:ffff:ffff:ffff:ffff')).toBe(false);
  });

  test('7.8c IPv6 is compared in lower case', () => {
    const range = parse('2001:DB8:AB:CD00::/56');
    expect(range.has('2001:db8:ab:cd12::1')).toBe(true);
    expect(range.has('2001:DB8:AB:CD12::1')).toBe(true);
    expect(range.has('2001:DB8:AB:CE00::1')).toBe(false);
  });

  test('7.9 a /32 and a /128 are one address', () => {
    const range = parse('192.0.2.10/32, 2001:db8::5/128');
    expect(range.has('192.0.2.10')).toBe(true);
    expect(range.has('192.0.2.11')).toBe(false);
    expect(range.has('192.0.2.9')).toBe(false);
    expect(range.has('2001:db8::5')).toBe(true);
    expect(range.has('2001:db8::4')).toBe(false);
    expect(range.has('2001:db8::6')).toBe(false);
  });
});

describe('acceptance 7: parseTrustedProxies', () => {
  test('7.10 spaces around entries are dropped', () => {
    const trusted = parse('  10.0.0.1 ,   172.18.0.0/16  ,2001:db8::/32 ');
    expect(trusted.has('10.0.0.1')).toBe(true);
    expect(trusted.has('172.18.200.4')).toBe(true);
    expect(trusted.has('2001:db8:ffff::1')).toBe(true);
    expect(trusted.has('10.0.0.2')).toBe(false);
  });

  test('7.11 an exact address beside a range trusts that address alone', () => {
    const trusted = parse('192.0.2.1, 172.18.0.0/16');
    expect(trusted.has('192.0.2.1')).toBe(true);
    expect(trusted.has('192.0.2.2')).toBe(false);
    expect(trusted.has('172.18.0.1')).toBe(true);
    expect(clientAddress('192.0.2.1', '203.0.113.9, 172.18.0.7', trusted)).toBe('203.0.113.9');
    expect(clientAddress('192.0.2.2', '203.0.113.9', trusted)).toBe('192.0.2.2');
  });

  test("7.12 '' gives a list that trusts nothing", () => {
    const trusted = parse('');
    expect(trusted.has('10.0.0.1')).toBe(false);
    expect(trusted.has('::1')).toBe(false);
    expect(clientAddress('10.0.0.1', '198.51.100.7', trusted)).toBe('10.0.0.1');
  });

  test('7.13 a host name is refused', () => {
    expect(parseTrustedProxies('proxy.example.org')).toBeNull();
    expect(parseTrustedProxies('10.0.0.1, proxy.example.org')).toBeNull();
  });

  test('7.14 an empty entry is refused', () => {
    expect(parseTrustedProxies('10.0.0.1,,10.0.0.2')).toBeNull();
    expect(parseTrustedProxies('10.0.0.1,')).toBeNull();
    expect(parseTrustedProxies(', 10.0.0.1')).toBeNull();
    expect(parseTrustedProxies('10.0.0.1,  ,10.0.0.2')).toBeNull();
  });

  test("7.15 a prefix past the family's length is refused", () => {
    expect(parseTrustedProxies('10.0.0.0/33')).toBeNull();
    expect(parseTrustedProxies('2001:db8::/129')).toBeNull();
    expect(parseTrustedProxies('10.0.0.1, 10.0.0.0/33')).toBeNull();
  });

  test('7.16 a prefix of 0 is refused', () => {
    expect(parseTrustedProxies('0.0.0.0/0')).toBeNull();
    expect(parseTrustedProxies('::/0')).toBeNull();
    expect(parseTrustedProxies('10.0.0.0/0')).toBeNull();
  });

  test('7.17 a range with a second slash is refused', () => {
    expect(parseTrustedProxies('10.0.0.0/8/8')).toBeNull();
    expect(parseTrustedProxies('2001:db8::/32/64')).toBeNull();
  });

  test('7.17b the edges of the prefixes are taken', () => {
    expect(parseTrustedProxies('10.0.0.0/1')).not.toBeNull();
    expect(parseTrustedProxies('10.0.0.1/32')).not.toBeNull();
    expect(parseTrustedProxies('::/1')).not.toBeNull();
    expect(parseTrustedProxies('2001:db8::1/128')).not.toBeNull();
  });
});

describe('acceptance 7: a Set of exact addresses', () => {
  test('7.18 a Set of exact addresses still works as the third argument', () => {
    const trusted: ReadonlySet<string> = new Set(['10.0.0.1', 'fd00::1']);
    expect(clientAddress('10.0.0.1', '192.0.2.66, 198.51.100.7', trusted)).toBe('198.51.100.7');
    expect(clientAddress('fd00::1', '198.51.100.7, 10.0.0.1', trusted)).toBe('198.51.100.7');
    expect(clientAddress('10.0.0.2', '198.51.100.7', trusted)).toBe('10.0.0.2');
    expect(clientAddress('10.0.0.1', null, trusted)).toBe('10.0.0.1');
  });
});
