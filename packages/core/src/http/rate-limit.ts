/**
 * The in-process limit (docs/slices/P0-10.md, decision 8): a token bucket per key, with a bound on the
 * number of keys held, the least recently used key dropped first.
 *
 * The bucket keeps no timer: each take refills the key's tokens for the time passed since its last
 * take, read from `now()` in milliseconds. A dropped key starts again full, so the bound trades a little
 * leniency toward old keys for memory that cannot grow without end.
 */

export interface TokenBucketOptions {
  /** Tokens a full bucket holds: the burst a key may send at once. */
  capacity: number;
  /** Tokens added back each second, up to the capacity. */
  refillPerSecond: number;
  /** Keys held at most. */
  maxKeys: number;
  /** Clock in milliseconds. Defaults to `Date.now`. */
  now?: () => number;
}

export interface TakeResult {
  allowed: boolean;
  /** Whole seconds until the take would be allowed: 0 when allowed, at least 1 when refused. */
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  updated: number;
}

/** Room for the rounding of a refill computed in floating point. */
const EPSILON = 1e-9;

function positive(name: string, value: number): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new RangeError(`${name} must be a positive number`);
  return value;
}

export class TokenBucket {
  readonly #capacity: number;
  readonly #refillPerSecond: number;
  readonly #maxKeys: number;
  readonly #now: () => number;
  /** A Map keeps insertion order: a key is moved to the end at each take, so the first is the oldest. */
  readonly #buckets = new Map<string, Bucket>();

  constructor(options: TokenBucketOptions) {
    this.#capacity = positive('capacity', options.capacity);
    this.#refillPerSecond = positive('refillPerSecond', options.refillPerSecond);
    if (!Number.isInteger(options.maxKeys) || options.maxKeys < 1) {
      throw new RangeError('maxKeys must be a whole number from 1');
    }
    this.#maxKeys = options.maxKeys;
    this.#now = options.now ?? Date.now;
  }

  /** Takes `cost` tokens (1 by default) from the key's bucket when it holds them. */
  take(key: string, cost = 1): TakeResult {
    positive('cost', cost);
    if (cost > this.#capacity) throw new RangeError('cost must not exceed the capacity');
    const now = this.#now();

    let bucket = this.#buckets.get(key);
    if (bucket) {
      this.#buckets.delete(key);
      const elapsed = Math.max(0, now - bucket.updated);
      bucket.tokens = Math.min(
        this.#capacity,
        bucket.tokens + (elapsed * this.#refillPerSecond) / 1000,
      );
      bucket.updated = now;
    } else {
      bucket = { tokens: this.#capacity, updated: now };
      while (this.#buckets.size >= this.#maxKeys) {
        const oldest = this.#buckets.keys().next();
        if (oldest.done === true) break;
        this.#buckets.delete(oldest.value);
      }
    }
    this.#buckets.set(key, bucket);

    if (bucket.tokens + EPSILON >= cost) {
      bucket.tokens = Math.max(0, bucket.tokens - cost);
      return { allowed: true, retryAfterSeconds: 0 };
    }
    const seconds = Math.ceil((cost - bucket.tokens) / this.#refillPerSecond - EPSILON);
    return { allowed: false, retryAfterSeconds: Math.max(1, seconds) };
  }
}

/** A refusal for a limit: 429 with `Retry-After` in whole seconds, at least 1. */
export function tooManyRequests(retryAfterSeconds: number): Response {
  const seconds = Number.isFinite(retryAfterSeconds)
    ? Math.max(1, Math.ceil(retryAfterSeconds))
    : 1;
  return new Response(null, { status: 429, headers: { 'Retry-After': String(seconds) } });
}
