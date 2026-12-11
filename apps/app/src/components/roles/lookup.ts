/**
 * The limit of a granter's lookups of an account by email (docs/slices/P1-02.md, part 2, ruling 17): 30 in
 * ten minutes for each person, through P0-10's `TokenBucket`, counted in this process and emptied at a
 * restart. A token is taken only for a lookup the screen is about to send, after the form's fields and
 * the granter's reach for the role have been read, so a refused form costs none.
 */
import { type TakeResult, TokenBucket } from '@platform/core/http/rate-limit';

/** The figures of ruling 17. */
export const LOOKUP_LIMIT = {
  capacity: 30,
  /** Thirty tokens in ten minutes. */
  refillPerSecond: 30 / 600,
  maxKeys: 10_000,
} as const;

/** A bucket with the figures of ruling 17, on the clock `now` (milliseconds; the system clock by default). */
export function lookupBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...LOOKUP_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, keyed by the granter's person id. */
export const LOOKUP_BUCKET: TokenBucket = lookupBucket();

/** Takes one token for a lookup by `person` from `bucket` (the process's one by default). */
export function takeLookup(person: string, bucket: TokenBucket = LOOKUP_BUCKET): TakeResult {
  return bucket.take(person);
}

/** A lookup refused by the limit: answered 429 with `Retry-After`. */
export class LookupLimited extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super('The lookups of this granter are over their limit');
    this.name = 'LookupLimited';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
