/**
 * The limit of the sign-in per client address (docs/slices/P0-02c.md, part 2, decision 26): one bucket in
 * the process for `/auth/sign-in`, `/auth/callback` and, with the second factor, `/auth/step-up`
 * (docs/slices/P1-02.md, part 2, ruling 25), 20 tokens at once and 20 more an hour, at most 10,000 addresses
 * held. Each sign-in writes a row of `app_session` that only its expiry removes, so the
 * number of rows one address can write is bounded here. It is counted in memory only and empties at a
 * restart.
 *
 * The address is the one `limitKey` of `packages/core` reads, behind the proxies of `APP_TRUSTED_PROXIES`
 * (P0-10 decision 7, P0-07 decision 12). A refusal is answered by `tooManyRequests`: 429 with
 * `Retry-After`.
 */
import {
  type LimitContext,
  limitKey,
  type TrustedProxies,
} from '@platform/core/http/client-address';
import { type TakeResult, TokenBucket } from '@platform/core/http/rate-limit';

export type { LimitContext };

/** The figures of decision 26. */
export const SIGN_IN_LIMIT = {
  capacity: 20,
  /** Twenty tokens an hour. */
  refillPerSecond: 20 / 3600,
  maxKeys: 10_000,
} as const;

/** A bucket with the figures of decision 26, on the clock `now` (milliseconds; the system clock by default). */
export function signInBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...SIGN_IN_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, which the sign-in and the callback take from. */
export const SIGN_IN_BUCKET: TokenBucket = signInBucket();

/**
 * Takes one token for the request from `bucket` (the process's one by default). `trusted` is the proxies of
 * `APP_TRUSTED_PROXIES`; when it trusts none, the peer is the key whatever `X-Forwarded-For` says.
 */
export function takeSignIn(
  context: LimitContext,
  trusted: TrustedProxies,
  bucket: TokenBucket = SIGN_IN_BUCKET,
): TakeResult {
  return bucket.take(limitKey(context, trusted));
}

/**
 * The limit of the posts an applicant's pages take per client address (docs/slices/P1-12.md, decision 15):
 * one bucket in the process, 120 at once and 120 more an hour. The saves of one person are counted apart, in
 * the database (`saveStep`).
 */
export const APPLY_LIMIT = { capacity: 120, refillPerSecond: 120 / 3600, maxKeys: 10_000 } as const;

/** A bucket with the figures of decision 15, on the clock `now` (milliseconds; the system clock by default). */
export function applyBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...APPLY_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, which every post under `/apply` takes from. */
export const APPLY_BUCKET: TokenBucket = applyBucket();

/** Takes one token for a post under `/apply` from `bucket` (the process's one by default), as `takeSignIn` does. */
export function takeApply(
  context: LimitContext,
  trusted: TrustedProxies,
  bucket: TokenBucket = APPLY_BUCKET,
): TakeResult {
  return bucket.take(limitKey(context, trusted));
}

/**
 * The limit of the addresses a link of an email or a calendar opens without a session (docs/slices/
 * P2-15.md, choice 11): `/feeds/[token].ics` and `/unsubscribe`, one bucket in the process apart from the
 * sign-in's, 120 at once and 120 more an hour per client address. A calendar that polls a feed then never
 * takes from the tokens of a person's sign-ins, and a token cannot be guessed at speed.
 */
export const LINK_LIMIT = { capacity: 120, refillPerSecond: 120 / 3600, maxKeys: 10_000 } as const;

/** A bucket with the figures of `LINK_LIMIT`, on the clock `now` (milliseconds; the system clock by default). */
export function linkBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...LINK_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** Takes one token for a request to a linked address from `bucket`, as `takeSignIn` does. */
export function takeLink(
  context: LimitContext,
  trusted: TrustedProxies,
  bucket: TokenBucket,
): TakeResult {
  return bucket.take(limitKey(context, trusted));
}
