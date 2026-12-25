/**
 * How often one person may search the panel (docs/slices/P1-22.md, 3.2): sixty at once, which the pauses of somebody
 * who types do not use up, and one more a second. A search reads names within the person's own reach and no further, so
 * this bounds how fast an account in other hands could read them out, and how many rows a search a second would leave
 * in the history. It is counted in the memory of the process, by the id of the person, and empties at a restart, as
 * the limits of src/limit.ts do.
 */
import { type TakeResult, TokenBucket } from '@platform/core/http/rate-limit';

export const SEARCH_LIMIT = { capacity: 60, refillPerSecond: 1, maxKeys: 2000 } as const;

/** A bucket with these figures, on the clock `now` (milliseconds; the system clock by default). */
export function searchBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...SEARCH_LIMIT, ...(now === undefined ? {} : { now }) });
}

const BUCKET = searchBucket();

/** Takes one search of `person`. */
export function takeSearch(person: string, bucket: TokenBucket = BUCKET): TakeResult {
  return bucket.take(person);
}
