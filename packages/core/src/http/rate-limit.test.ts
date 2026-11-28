import { describe, expect, test } from 'vitest';

import { TokenBucket, tooManyRequests } from './rate-limit.ts';

// The clock is a number of milliseconds that the test moves by hand.
function clock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
}

describe('TokenBucket', () => {
  test('allows as many takes at one moment as its capacity and refuses the next', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1, maxKeys: 10, now: time.now });
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(true);
    const refused = bucket.take('a');
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThan(0);
  });

  test('allows a take again once the time it named has passed', () => {
    const time = clock();
    const bucket = new TokenBucket({
      capacity: 3,
      refillPerSecond: 0.5,
      maxKeys: 10,
      now: time.now,
    });
    for (let i = 0; i < 3; i += 1) bucket.take('a');
    const refused = bucket.take('a');
    expect(refused.allowed).toBe(false);
    time.advance(refused.retryAfterSeconds * 1000);
    expect(bucket.take('a').allowed).toBe(true);
  });

  test('stays refused while less than the time for one token has passed', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1, maxKeys: 10, now: time.now });
    for (let i = 0; i < 3; i += 1) bucket.take('a');
    time.advance(900);
    expect(bucket.take('a').allowed).toBe(false);
    time.advance(100);
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
  });

  test('refills by the time that passed and never beyond its capacity', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 3, refillPerSecond: 1, maxKeys: 10, now: time.now });
    for (let i = 0; i < 3; i += 1) bucket.take('a');
    time.advance(2000);
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
    time.advance(3_600_000);
    for (let i = 0; i < 3; i += 1) expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
  });

  test('does not spend a token on a take it refuses', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 1, maxKeys: 10, now: time.now });
    expect(bucket.take('a').allowed).toBe(true);
    for (let i = 0; i < 5; i += 1) expect(bucket.take('a').allowed).toBe(false);
    time.advance(1000);
    expect(bucket.take('a').allowed).toBe(true);
  });

  test('takes as many tokens as the cost and refuses a cost beyond what is left', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 5, refillPerSecond: 1, maxKeys: 10, now: time.now });
    expect(bucket.take('a', 3).allowed).toBe(true);
    expect(bucket.take('a', 3).allowed).toBe(false);
    expect(bucket.take('a', 2).allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
  });

  test('takes one token when no cost is given', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 2, refillPerSecond: 1, maxKeys: 10, now: time.now });
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a', 1).allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
  });

  test('shares no bucket between two keys', () => {
    const time = clock();
    const bucket = new TokenBucket({ capacity: 1, refillPerSecond: 1, maxKeys: 10, now: time.now });
    expect(bucket.take('a').allowed).toBe(true);
    expect(bucket.take('a').allowed).toBe(false);
    expect(bucket.take('b').allowed).toBe(true);
    expect(bucket.take('b').allowed).toBe(false);
  });

  test('drops the least recently used key when it holds more than maxKeys', () => {
    const time = clock();
    const bucket = new TokenBucket({
      capacity: 2,
      refillPerSecond: 0.001,
      maxKeys: 2,
      now: time.now,
    });
    bucket.take('a');
    bucket.take('b');
    bucket.take('a');
    bucket.take('c');
    // 'b' was the least recently used and starts again with a full bucket.
    expect(bucket.take('b').allowed).toBe(true);
    expect(bucket.take('b').allowed).toBe(true);
    expect(bucket.take('b').allowed).toBe(false);
  });

  test('keeps the key that was used last when another is dropped', () => {
    const time = clock();
    const bucket = new TokenBucket({
      capacity: 2,
      refillPerSecond: 0.001,
      maxKeys: 2,
      now: time.now,
    });
    bucket.take('a');
    bucket.take('b');
    bucket.take('a');
    bucket.take('c');
    // 'a' stayed, with the two tokens it already spent.
    expect(bucket.take('a').allowed).toBe(false);
  });

  test('holds as many keys as maxKeys without dropping any', () => {
    const time = clock();
    const bucket = new TokenBucket({
      capacity: 1,
      refillPerSecond: 0.001,
      maxKeys: 3,
      now: time.now,
    });
    bucket.take('a');
    bucket.take('b');
    bucket.take('c');
    expect(bucket.take('a').allowed).toBe(false);
    expect(bucket.take('b').allowed).toBe(false);
    expect(bucket.take('c').allowed).toBe(false);
  });

  test('tells a longer wait for a slower refill', () => {
    const time = clock();
    const fast = new TokenBucket({ capacity: 1, refillPerSecond: 10, maxKeys: 10, now: time.now });
    const slow = new TokenBucket({ capacity: 1, refillPerSecond: 0.1, maxKeys: 10, now: time.now });
    fast.take('a');
    slow.take('a');
    expect(slow.take('a').retryAfterSeconds).toBeGreaterThan(fast.take('a').retryAfterSeconds);
  });
});

describe('tooManyRequests', () => {
  test('answers 429 with Retry-After in whole seconds', () => {
    const response = tooManyRequests(7);
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('7');
  });

  test.each([0, 0.2, 0.9, 1])('gives a Retry-After of at least 1 for %s', (seconds) => {
    expect(tooManyRequests(seconds).headers.get('Retry-After')).toBe('1');
  });

  test('gives a Retry-After that is a whole number for a fraction', () => {
    expect(tooManyRequests(2.4).headers.get('Retry-After')).toMatch(/^[1-9][0-9]*$/);
  });
});
