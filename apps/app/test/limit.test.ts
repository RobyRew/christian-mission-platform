import { parseTrustedProxies, type TrustedProxies } from '@platform/core/http/client-address';
import { tooManyRequests } from '@platform/core/http/rate-limit';
import { IDENTITY_PATHS } from '@platform/core/identity';
import { describe, expect, test } from 'vitest';

import {
  CODE_ASK_ALL_LIMIT,
  CODE_ASK_BLOCK_LIMIT,
  CODE_ASK_LIMIT,
  CODE_TRY_ALL_LIMIT,
  CODE_TRY_LIMIT,
  codeBuckets,
  INVITE_ADDRESS_LIMIT,
  INVITE_LIMIT,
  inviteBuckets,
  LargeBodies,
  LINK_ADDRESS_LIMIT,
  LINK_LIMIT,
  linkBuckets,
  SIGN_IN_LIMIT,
  signInBucket,
  takeAsk,
  takeLink,
  takeSignIn,
  takeTry,
  takeTryOfAll,
} from '../src/limit.ts';

// docs/slices/P0-02c.md, part 2, decision 26 and acceptance 39: one in-process bucket for the sign-in and
// the callback, 20 tokens and 20 more an hour, at most 10,000 addresses, keyed by the client's address as
// P0-10 decision 7 reads it with APP_TRUSTED_PROXIES.

const ORIGIN = 'https://app.example.org';
const HOUR_MS = 3_600_000;

/** A clock the test moves by hand, in milliseconds. */
function clock(start = 1_800_000_000_000): { now: () => number; advance: (ms: number) => void } {
  let time = start;
  return {
    now: () => time,
    advance: (ms) => {
      time += ms;
    },
  };
}

/** What the limit reads of a request: the framework's peer address and the request itself. */
function contextOf(
  peer: string,
  options: { path?: string; forwardedFor?: string } = {},
): { clientAddress: string; request: Request } {
  const headers = new Headers();
  if (options.forwardedFor !== undefined) headers.set('x-forwarded-for', options.forwardedFor);
  const path = options.path ?? IDENTITY_PATHS.signIn;
  return { clientAddress: peer, request: new Request(new URL(path, ORIGIN), { headers }) };
}

function trustedOf(text: string): TrustedProxies {
  const parsed = parseTrustedProxies(text);
  if (parsed === null) throw new Error('The trusted proxies of the test are out of form.');
  return parsed;
}

const NONE = trustedOf('');
const PROXY = '10.0.0.2';
const BEHIND_PROXY = trustedOf(PROXY);

describe('the sign-in limit (P0-02c acceptance 39)', () => {
  test('39: holds the figures of decision 26', () => {
    expect(SIGN_IN_LIMIT).toMatchObject({ capacity: 20, maxKeys: 10_000 });
    expect(SIGN_IN_LIMIT.refillPerSecond * 3600).toBeCloseTo(20, 9);
  });

  test('39: the 21st sign-in within an hour from one address is refused, with a time to retry', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 1; index <= 20; index += 1) {
      expect(takeSignIn(contextOf('198.51.100.7'), NONE, bucket).allowed, `sign-in ${index}`).toBe(
        true,
      );
    }
    const refused = takeSignIn(contextOf('198.51.100.7'), NONE, bucket);
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(180);

    const response = tooManyRequests(refused.retryAfterSeconds);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe(String(refused.retryAfterSeconds));
  });

  test('39: the sign-in and the callback take from one bucket', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 1; index <= 10; index += 1) {
      expect(takeSignIn(contextOf('198.51.100.8'), NONE, bucket).allowed).toBe(true);
      const callback = contextOf('198.51.100.8', { path: IDENTITY_PATHS.callback });
      expect(takeSignIn(callback, NONE, bucket).allowed).toBe(true);
    }
    const callback = contextOf('198.51.100.8', { path: IDENTITY_PATHS.callback });
    expect(takeSignIn(callback, NONE, bucket).allowed).toBe(false);
    expect(takeSignIn(contextOf('198.51.100.8'), NONE, bucket).allowed).toBe(false);
  });

  test('39: another address passes when one is refused', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 0; index < 20; index += 1) takeSignIn(contextOf('198.51.100.9'), NONE, bucket);
    expect(takeSignIn(contextOf('198.51.100.9'), NONE, bucket).allowed).toBe(false);
    expect(takeSignIn(contextOf('198.51.100.10'), NONE, bucket).allowed).toBe(true);
    expect(takeSignIn(contextOf('2001:db8:1::5'), NONE, bucket).allowed).toBe(true);
  });

  test('39: twenty more are given an hour, one every three minutes', () => {
    const time = clock();
    const bucket = signInBucket(time.now);
    for (let index = 0; index < 20; index += 1)
      takeSignIn(contextOf('198.51.100.11'), NONE, bucket);
    expect(takeSignIn(contextOf('198.51.100.11'), NONE, bucket).allowed).toBe(false);

    time.advance(180_000);
    expect(takeSignIn(contextOf('198.51.100.11'), NONE, bucket).allowed).toBe(true);
    expect(takeSignIn(contextOf('198.51.100.11'), NONE, bucket).allowed).toBe(false);

    time.advance(HOUR_MS);
    for (let index = 1; index <= 20; index += 1) {
      expect(takeSignIn(contextOf('198.51.100.11'), NONE, bucket).allowed, `after ${index}`).toBe(
        true,
      );
    }
    expect(takeSignIn(contextOf('198.51.100.11'), NONE, bucket).allowed).toBe(false);
  });

  test('39: an IPv6 client is counted by its /64', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 1; index <= 20; index += 1) {
      expect(takeSignIn(contextOf(`2001:db8:2::${index.toString(16)}`), NONE, bucket).allowed).toBe(
        true,
      );
    }
    expect(takeSignIn(contextOf('2001:db8:2::ffff'), NONE, bucket).allowed).toBe(false);
    expect(takeSignIn(contextOf('2001:db8:3::1'), NONE, bucket).allowed).toBe(true);
  });

  test('39: with no trusted proxy, the peer is the address whatever X-Forwarded-For says', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 1; index <= 20; index += 1) {
      const context = contextOf('198.51.100.12', { forwardedFor: `203.0.113.${index}` });
      expect(takeSignIn(context, NONE, bucket).allowed).toBe(true);
    }
    const another = contextOf('198.51.100.12', { forwardedFor: '203.0.113.200' });
    expect(takeSignIn(another, NONE, bucket).allowed).toBe(false);
  });

  test('39: behind a trusted proxy, the last entry of X-Forwarded-For is the address', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 1; index <= 20; index += 1) {
      // The entries left of the last are the client's to write; only the last is the proxy's.
      const context = contextOf(PROXY, { forwardedFor: `192.0.2.${index}, 203.0.113.50` });
      expect(takeSignIn(context, BEHIND_PROXY, bucket).allowed, `request ${index}`).toBe(true);
    }
    const sameClient = contextOf(PROXY, { forwardedFor: '192.0.2.99, 203.0.113.50' });
    expect(takeSignIn(sameClient, BEHIND_PROXY, bucket).allowed).toBe(false);

    const anotherClient = contextOf(PROXY, { forwardedFor: '203.0.113.50, 203.0.113.51' });
    expect(takeSignIn(anotherClient, BEHIND_PROXY, bucket).allowed).toBe(true);

    // The proxy itself is not the address: another client behind it still passes.
    const third = contextOf(PROXY, { forwardedFor: '203.0.113.52' });
    expect(takeSignIn(third, BEHIND_PROXY, bucket).allowed).toBe(true);
  });

  test('39: past 10,000 addresses the oldest is dropped first and starts again full', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 0; index < 20; index += 1)
      takeSignIn(contextOf('198.51.100.13'), NONE, bucket);
    expect(takeSignIn(contextOf('198.51.100.13'), NONE, bucket).allowed).toBe(false);

    // 10,000 other addresses, each once: the refused address is the oldest held, and goes.
    for (let index = 0; index < 10_000; index += 1) {
      const address = `10.${Math.floor(index / 65_536) % 256}.${Math.floor(index / 256) % 256}.${index % 256}`;
      takeSignIn(contextOf(address), NONE, bucket);
    }
    expect(takeSignIn(contextOf('198.51.100.13'), NONE, bucket).allowed).toBe(true);
  });

  test('39: 9,999 other addresses keep the refused one held', () => {
    const bucket = signInBucket(clock().now);
    for (let index = 0; index < 20; index += 1)
      takeSignIn(contextOf('198.51.100.14'), NONE, bucket);
    expect(takeSignIn(contextOf('198.51.100.14'), NONE, bucket).allowed).toBe(false);
    for (let index = 0; index < 9_999; index += 1) {
      const address = `10.${Math.floor(index / 65_536) % 256}.${Math.floor(index / 256) % 256}.${index % 256}`;
      takeSignIn(contextOf(address), NONE, bucket);
    }
    expect(takeSignIn(contextOf('198.51.100.14'), NONE, bucket).allowed).toBe(false);
  });
});

// docs/hardening.md, review H4, P2-15.2 and its second round: the links' bucket counted by address and token
// alone, so one address could send any number of requests to /feeds/<token>.ics or /unsubscribe?t=<token>,
// each with a token it made up. A budget by address for every token together now bounds them, and the budget
// by address and token stays.
describe('the limit of the linked addresses (P2-15.2, second round)', () => {
  test('holds its figures: 120 an hour per address and token, 3,000 an hour per address', () => {
    expect(LINK_LIMIT).toMatchObject({ capacity: 120, maxKeys: 10_000 });
    expect(LINK_LIMIT.refillPerSecond * 3600).toBeCloseTo(120, 9);
    expect(LINK_ADDRESS_LIMIT).toMatchObject({ capacity: 3_000, maxKeys: 10_000 });
    expect(LINK_ADDRESS_LIMIT.refillPerSecond * 3600).toBeCloseTo(3_000, 9);
  });

  test('one address sending a new token each time is refused past the budget of the address', () => {
    const time = clock();
    const buckets = linkBuckets(time.now);
    const peer = contextOf('198.51.100.61', { path: '/unsubscribe' });
    for (let index = 1; index <= LINK_ADDRESS_LIMIT.capacity; index += 1) {
      expect(
        takeLink(peer, NONE, buckets, `made-up-${String(index)}`).allowed,
        `token ${index}`,
      ).toBe(true);
    }
    const refused = takeLink(peer, NONE, buckets, 'made-up-once-more');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    // Another address is not touched, and the address's budget comes back with time.
    expect(takeLink(contextOf('198.51.100.62'), NONE, buckets, 'made-up-1').allowed).toBe(true);
    time.advance(HOUR_MS);
    expect(takeLink(peer, NONE, buckets, 'made-up-after-an-hour').allowed).toBe(true);
  });

  test('one token past its own budget is refused without spending the budget of the address', () => {
    const buckets = linkBuckets(clock().now);
    const peer = contextOf('198.51.100.63');
    for (let index = 1; index <= LINK_LIMIT.capacity; index += 1) {
      expect(takeLink(peer, NONE, buckets, 'one-feed').allowed, `request ${index}`).toBe(true);
    }
    for (let index = 1; index <= 1_000; index += 1) {
      expect(takeLink(peer, NONE, buckets, 'one-feed').allowed).toBe(false);
    }
    // 120 taken from the address so far: another person's feed through it still has the rest.
    let passed = 0;
    for (let index = 1; index <= LINK_ADDRESS_LIMIT.capacity; index += 1) {
      if (takeLink(peer, NONE, buckets, `feed-${String(index % 25)}`).allowed) passed += 1;
    }
    expect(passed).toBe(LINK_ADDRESS_LIMIT.capacity - LINK_LIMIT.capacity);
  });
});

// docs/hardening.md, review H6, P1-S5.5: the page of an invitation's link is limited by address and token,
// and by address, in buckets of its own; the page takes one more for a wrong typed address.
describe('the limit of the page of an invitation (H6, P1-S5.5)', () => {
  test('holds its figures: 20 an hour per address and token, 300 an hour per address', () => {
    expect(INVITE_LIMIT).toMatchObject({ capacity: 20, maxKeys: 10_000 });
    expect(INVITE_LIMIT.refillPerSecond * 3600).toBeCloseTo(20, 9);
    expect(INVITE_ADDRESS_LIMIT).toMatchObject({ capacity: 300, maxKeys: 10_000 });
    expect(INVITE_ADDRESS_LIMIT.refillPerSecond * 3600).toBeCloseTo(300, 9);
  });

  test('one link from one address is refused past 20, another link from it is not, nor the links of feeds', () => {
    const time = clock();
    const invites = inviteBuckets(time.now);
    const links = linkBuckets(time.now);
    const peer = contextOf('198.51.100.71', { path: '/invite/x' });
    for (let index = 1; index <= INVITE_LIMIT.capacity; index += 1) {
      expect(takeLink(peer, NONE, invites, 'one-invitation').allowed, `request ${index}`).toBe(
        true,
      );
    }
    const refused = takeLink(peer, NONE, invites, 'one-invitation');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(takeLink(peer, NONE, invites, 'another-invitation').allowed).toBe(true);
    // The links' buckets are apart: the address's feeds are not held by its invitation's tries.
    expect(takeLink(peer, NONE, links, 'one-invitation').allowed).toBe(true);
    time.advance(HOUR_MS);
    expect(takeLink(peer, NONE, invites, 'one-invitation').allowed).toBe(true);
  });

  test('made-up tokens from one address are refused past 300', () => {
    const invites = inviteBuckets(clock().now);
    const peer = contextOf('198.51.100.72', { path: '/invite/x' });
    for (let index = 1; index <= INVITE_ADDRESS_LIMIT.capacity; index += 1) {
      expect(takeLink(peer, NONE, invites, `made-up-${String(index)}`).allowed).toBe(true);
    }
    expect(takeLink(peer, NONE, invites, 'made-up-once-more').allowed).toBe(false);
  });
});

// docs/slices/P1-19.md, rule 4: a budget by network address and in all, for asking for a code and for trying one.
describe('the limits of the codes (P1-19, rule 4)', () => {
  const from = (peer: string) => contextOf(peer, { path: '/applications' });

  test('one address asks for 40 at once and 40 more an hour, and tries 100', () => {
    const time = clock();
    const buckets = codeBuckets(time.now);
    const ask = (peer = '192.0.2.1') => takeAsk(from(peer), NONE, buckets);
    for (let asked = 0; asked < CODE_ASK_LIMIT.capacity; asked += 1) {
      expect(ask().allowed).toBe(true);
    }
    const refused = ask();
    expect(refused.allowed).toBe(false);
    expect(refused.all).toBeUndefined();
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
    // Trying is counted apart, and so is another address.
    for (let tried = 0; tried < CODE_TRY_LIMIT.capacity; tried += 1) {
      expect(takeTry(from('192.0.2.1'), NONE, buckets).allowed).toBe(true);
    }
    expect(takeTry(from('192.0.2.1'), NONE, buckets).allowed).toBe(false);
    expect(ask('192.0.2.2').allowed).toBe(true);
    time.advance(HOUR_MS);
    expect(ask().allowed).toBe(true);
  });

  test('all addresses together ask for 500 at once and try 3,000, whoever they are, and it is said which was empty', () => {
    const buckets = codeBuckets(clock().now);
    const peers = (taken: number): string =>
      `10.1.${String(Math.floor(taken / 250))}.${String(taken % 250)}`;
    for (let taken = 0; taken < CODE_ASK_ALL_LIMIT.capacity; taken += 1) {
      expect(takeAsk(from(peers(taken)), NONE, buckets).allowed).toBe(true);
    }
    expect(takeAsk(from('10.9.9.9'), NONE, buckets)).toMatchObject({ allowed: false, all: true });
    for (let taken = 0; taken < CODE_TRY_ALL_LIMIT.capacity; taken += 1) {
      expect(takeTryOfAll(buckets).allowed).toBe(true);
    }
    expect(takeTryOfAll(buckets)).toMatchObject({ allowed: false, all: true });
  });

  test('a try by itself takes nothing from the budget of everyone', () => {
    const buckets = codeBuckets(clock().now);
    for (let tried = 0; tried <= CODE_TRY_ALL_LIMIT.capacity; tried += 1) {
      takeTry(
        from(`10.2.${String(Math.floor(tried / 250))}.${String(tried % 250)}`),
        NONE,
        buckets,
      );
    }
    expect(takeTryOfAll(buckets).allowed).toBe(true);
  });

  test('the networks of one /48 ask for 120 together, and leave the budget of everyone to the others', () => {
    const buckets = codeBuckets(clock().now);
    let asked = 0;
    for (let network = 0; network < 1_000; network += 1) {
      const peer = `2001:db8:7:${network.toString(16)}::1`;
      if (takeAsk(from(peer), NONE, buckets).allowed) asked += 1;
    }
    expect(asked).toBe(CODE_ASK_BLOCK_LIMIT.capacity);
    expect(takeAsk(from('2001:db8:8::1'), NONE, buckets).allowed).toBe(true);
    expect(takeAsk(from('192.0.2.9'), NONE, buckets).allowed).toBe(true);
  });
});

// docs/slices/P1-19.md, rule 10: the bodies that bring files are read into memory whole.
describe('the large bodies a process holds at once', () => {
  test('one from an address, and no more bytes in all than there is room for', () => {
    const bodies = new LargeBodies(100);
    const first = bodies.hold('a', 60);
    expect(first).toBeDefined();
    expect(bodies.hold('a', 10)).toBeUndefined();
    expect(bodies.hold('b', 41)).toBeUndefined();
    expect(bodies.hold('b', 40)).toBeDefined();
    first?.();
    first?.();
    expect(bodies.hold('a', 60)).toBeDefined();
    expect(bodies.hold('c', 1)).toBeUndefined();
  });

  // docs/hardening.md, review H7, files: a recording may be larger than the room, and was not to be refused for ever.
  test('one larger than the room is taken alone, and nothing beside it', () => {
    const bodies = new LargeBodies(100);
    const small = bodies.hold('a', 1);
    expect(bodies.hold('b', 101)).toBeUndefined();
    small?.();
    const large = bodies.hold('b', 101);
    expect(large).toBeDefined();
    expect(bodies.hold('a', 1)).toBeUndefined();
    large?.();
    expect(bodies.hold('a', 100)).toBeDefined();
  });
});
