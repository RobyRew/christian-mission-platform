/**
 * The limit per network address of the two public forms (docs/slices/P1-09.md, decision 9): one bucket in
 * the process for both forms, five posts at once and five more an hour, at most 10,000 addresses held. It
 * is counted in memory only and empties at a restart; the reverse proxy's limit on the two routes holds
 * across one (P0-07).
 *
 * The key is read by `limitKey` of `packages/core`, which `app` reads its sign-in limit with too
 * (docs/slices/P0-02c.md, part 2, ruling 3): the socket's peer, or the rightmost entry of
 * `X-Forwarded-For` no trusted proxy covers when the peer is a trusted proxy (P0-10 decision 7, P0-07
 * decision 12), and an IPv6 address counted by its /64.
 */
import {
  type LimitContext,
  limitKey,
  type TrustedProxies,
} from '@platform/core/http/client-address';
import { type TakeResult, TokenBucket } from '@platform/core/http/rate-limit';

export type { LimitContext };

/** The figures of decision 9. */
export const FORM_LIMIT = {
  capacity: 5,
  /** Five tokens an hour. */
  refillPerSecond: 5 / 3600,
  maxKeys: 10_000,
} as const;

/** A bucket with the figures of decision 9, on the clock `now` (milliseconds; the system clock by default). */
export function formBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...FORM_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, which both forms take from. */
export const FORM_BUCKET: TokenBucket = formBucket();

/**
 * Takes one token for the request from `bucket` (the process's one by default). `trusted` is the proxies of
 * `WEB_TRUSTED_PROXIES`; when it trusts none, the peer is the key whatever `X-Forwarded-For` says.
 */
export function takeFor(
  context: LimitContext,
  trusted: TrustedProxies,
  bucket: TokenBucket = FORM_BUCKET,
): TakeResult {
  return bucket.take(limitKey(context, trusted));
}

/**
 * The limit of the newsletter box (docs/slices/P1-S3.md, decision 5): a bucket of its own, five posts at once
 * and five more an hour per address, so that a visitor who writes to the contact page spends nothing of it.
 */
export const NEWSLETTER_LIMIT = FORM_LIMIT;

/** The one bucket of this process that the newsletter box takes from. */
export const NEWSLETTER_BUCKET: TokenBucket = formBucket();
