/**
 * The limit per network address of the two public forms (docs/slices/P1-09.md, decision 9): one bucket in
 * the process for both forms, five posts at once and five more an hour, at most 10,000 addresses held. It
 * is counted in memory only and empties at a restart; the reverse proxy's limit on the two routes holds
 * across one (P0-07).
 *
 * The address is read as P0-10 decision 7 and P0-07 decision 12 say: the socket's peer, or the rightmost
 * entry of `X-Forwarded-For` no trusted proxy covers when the peer is a trusted proxy, and an IPv6 address
 * counted by its /64. The framework's
 * `clientAddress` is the peer here: the site trusts no host, so the framework reads no forwarded header.
 */
import { addressKey, clientAddress, type TrustedProxies } from '@platform/core/http/client-address';
import { type TakeResult, TokenBucket } from '@platform/core/http/rate-limit';

/** The figures of decision 9. */
export const FORM_LIMIT = {
  capacity: 5,
  /** Five tokens an hour. */
  refillPerSecond: 5 / 3600,
  maxKeys: 10_000,
} as const;

/** The key of a request whose peer the framework cannot give: such requests share one bucket. */
const UNKNOWN_PEER = 'unknown';

/** What `takeFor` reads of a request: the framework's peer address and the request's headers. */
export interface LimitContext {
  readonly clientAddress: string;
  readonly request: Request;
}

/** A bucket with the figures of decision 9, on the clock `now` (milliseconds; the system clock by default). */
export function formBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...FORM_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process, which both forms take from. */
export const FORM_BUCKET: TokenBucket = formBucket();

/** The socket's peer as the framework gives it, or `null` when it has none to give. */
function peerOf(context: LimitContext): string | null {
  try {
    const peer = context.clientAddress;
    return typeof peer === 'string' && peer !== '' ? peer : null;
  } catch {
    // The framework throws when its adapter gives no address for a request.
    return null;
  }
}

/** The key the request is counted under: its client's address, an IPv6 address by its /64. */
export function limitKey(context: LimitContext, trusted: TrustedProxies): string {
  const peer = peerOf(context);
  if (peer === null) return UNKNOWN_PEER;
  return addressKey(clientAddress(peer, context.request.headers.get('x-forwarded-for'), trusted));
}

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
