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
import { createHash } from 'node:crypto';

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
 * the database (`editOne`).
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
 * P2-15.md, choice 11): `/feeds/[token].ics` and `/unsubscribe`, two buckets in the process apart from the
 * sign-in's. A calendar that polls a feed then never takes from the tokens of a person's sign-ins. Each request
 * takes from both:
 *
 * - `LINK_LIMIT`, per client address and token together: 120 at once and 120 more an hour. A hosted calendar
 *   or a mail provider fetches the links of many people from the same addresses, so one party polling its own
 *   link through such a service does not use up what every other link fetched through it relies on
 *   (docs/hardening.md, review H4, P2-15.2: the key was the address alone).
 * - `LINK_ADDRESS_LIMIT`, per client address alone, for every token together: 3,000 at once and 3,000 more an
 *   hour, room for a hosted calendar service that polls a few thousand people's feeds from one address. The
 *   key by token alone let one address send any number of requests, each with a token it made up and each a
 *   lookup in the database (docs/hardening.md, review H4, second round); this bucket bounds them again.
 *
 * The bucket by token is taken first, so one link fetched past its own budget is refused without spending the
 * address's. A link's token is a random secret (the feed's 32 bytes, the message's own), so counting per token
 * does not let one be guessed.
 */
export const LINK_LIMIT = { capacity: 120, refillPerSecond: 120 / 3600, maxKeys: 10_000 } as const;

/** The budget of one client address for every link together. */
export const LINK_ADDRESS_LIMIT = {
  capacity: 3_000,
  /** Three thousand tokens an hour. */
  refillPerSecond: 3_000 / 3600,
  maxKeys: 10_000,
} as const;

/** The two buckets of the linked addresses: by address and token, and by address alone. */
export interface LinkBuckets {
  token: TokenBucket;
  address: TokenBucket;
}

/**
 * The buckets of `LINK_LIMIT` and `LINK_ADDRESS_LIMIT`, on the clock `now` (milliseconds; the system clock by
 * default).
 */
export function linkBuckets(now?: () => number): LinkBuckets {
  const clock = now === undefined ? {} : { now };
  return {
    token: new TokenBucket({ ...LINK_LIMIT, ...clock }),
    address: new TokenBucket({ ...LINK_ADDRESS_LIMIT, ...clock }),
  };
}

/**
 * The key of a request to a linked address in the bucket by token: the client address and a digest of the
 * token the address carries, so the bucket holds no token itself. A request with no token keys by the address
 * alone.
 */
export function linkKey(context: LimitContext, trusted: TrustedProxies, token: string): string {
  const address = limitKey(context, trusted);
  if (token === '') return address;
  return `${address} ${createHash('sha256').update(token).digest('base64url')}`;
}

/**
 * Takes one token for a request to a linked address: from `buckets.token` keyed by `linkKey`, then, when that
 * one allows it, from `buckets.address` keyed by the client address alone. Refused when either is empty.
 */
export function takeLink(
  context: LimitContext,
  trusted: TrustedProxies,
  buckets: LinkBuckets,
  token: string,
): TakeResult {
  const byToken = buckets.token.take(linkKey(context, trusted, token));
  if (!byToken.allowed) return byToken;
  return buckets.address.take(limitKey(context, trusted));
}

/**
 * The limit of the page of an invitation to a role, `/invite/[token]` (docs/hardening.md, review H6,
 * P1-S5.5): two buckets in the process apart from the links' and the sign-in's, taken as the links' are
 * (`takeLink`), by client address and token, then by client address alone, for every request, read or post.
 * The page takes one more for each typed address that is not the invitation's, so whoever holds a link and
 * tries addresses runs out after about ten tries an hour.
 *
 * - `INVITE_LIMIT`, per client address and token: 20 at once and 20 more an hour. A person opens their link a
 *   few times: through the sign-in and back, then the post.
 * - `INVITE_ADDRESS_LIMIT`, per client address for every token together: 300 at once and 300 more an hour,
 *   which bounds made-up tokens, each a lookup in the database, as `LINK_ADDRESS_LIMIT` does.
 */
export const INVITE_LIMIT = { capacity: 20, refillPerSecond: 20 / 3600, maxKeys: 10_000 } as const;

/** The budget of one client address for every invitation's link together. */
export const INVITE_ADDRESS_LIMIT = {
  capacity: 300,
  refillPerSecond: 300 / 3600,
  maxKeys: 10_000,
} as const;

/**
 * The buckets of `INVITE_LIMIT` and `INVITE_ADDRESS_LIMIT`, on the clock `now` (milliseconds; the system clock
 * by default), in the shape `takeLink` takes.
 */
export function inviteBuckets(now?: () => number): LinkBuckets {
  const clock = now === undefined ? {} : { now };
  return {
    token: new TokenBucket({ ...INVITE_LIMIT, ...clock }),
    address: new TokenBucket({ ...INVITE_ADDRESS_LIMIT, ...clock }),
  };
}

/**
 * The limits of a code that proves an applicant's address (docs/slices/P1-19.md, rule 4), beside the ones of the
 * mailbox itself, which the database holds (`applicant_code_ask`), and apart from the other limits. A refused
 * request spends the buckets before the one that refused it.
 *
 * - Asking sends a message to an address someone typed. 40 at once and 40 more an hour from one client address,
 *   room for a church that applies together on one connection; 120 an hour from one IPv6 /48, since a rented
 *   server has the /64 of one by the thousand, each a client address of its own; and 500 an hour in all, so that
 *   nobody makes the organisation's address a sender of unwanted mail.
 * - Trying: 100 an hour from one client address, and 3,000 in all. The second is taken only for a try in a
 *   browser that asked for a code (`takeTryOfAll`): one that names no code would spend everybody's.
 */
export const CODE_ASK_LIMIT = {
  capacity: 40,
  refillPerSecond: 40 / 3600,
  maxKeys: 10_000,
} as const;
export const CODE_ASK_BLOCK_LIMIT = {
  capacity: 120,
  refillPerSecond: 120 / 3600,
  maxKeys: 10_000,
} as const;
export const CODE_ASK_ALL_LIMIT = {
  capacity: 500,
  refillPerSecond: 500 / 3600,
  maxKeys: 1,
} as const;
export const CODE_TRY_LIMIT = {
  capacity: 100,
  refillPerSecond: 100 / 3600,
  maxKeys: 10_000,
} as const;
export const CODE_TRY_ALL_LIMIT = {
  capacity: 3_000,
  refillPerSecond: 3_000 / 3600,
  maxKeys: 1,
} as const;

/** The buckets of the codes, for asking and for trying: by client address, by block, and for everyone together. */
export interface CodeBuckets {
  ask: { address: TokenBucket; block: TokenBucket; all: TokenBucket };
  try: { address: TokenBucket; all: TokenBucket };
}

/** The buckets of the limits above, on the clock `now` (milliseconds; the system clock by default). */
export function codeBuckets(now?: () => number): CodeBuckets {
  const clock = now === undefined ? {} : { now };
  return {
    ask: {
      address: new TokenBucket({ ...CODE_ASK_LIMIT, ...clock }),
      block: new TokenBucket({ ...CODE_ASK_BLOCK_LIMIT, ...clock }),
      all: new TokenBucket({ ...CODE_ASK_ALL_LIMIT, ...clock }),
    },
    try: {
      address: new TokenBucket({ ...CODE_TRY_LIMIT, ...clock }),
      all: new TokenBucket({ ...CODE_TRY_ALL_LIMIT, ...clock }),
    },
  };
}

/** The buckets of this process. */
export const CODE_BUCKETS: CodeBuckets = codeBuckets();

/** The one key of a bucket everyone takes from. */
const EVERYONE = 'all';

/** What a take for a code gave; `all` when it was refused by the bucket of everyone. */
export type CodeTake = TakeResult & { all?: true };

function takeOfAll(bucket: TokenBucket): CodeTake {
  const taken = bucket.take(EVERYONE);
  return taken.allowed ? taken : { ...taken, all: true };
}

/** Takes one token for asking for a code: by client address, by the block of an IPv6 one, then for everyone. */
export function takeAsk(
  context: LimitContext,
  trusted: TrustedProxies,
  buckets: CodeBuckets = CODE_BUCKETS,
): CodeTake {
  const { ask } = buckets;
  const [address, block] = [limitKey(context, trusted), limitKey(context, trusted, 48)];
  const byAddress = ask.address.take(address);
  if (!byAddress.allowed) return byAddress;
  if (block !== address) {
    const byBlock = ask.block.take(block);
    if (!byBlock.allowed) return byBlock;
  }
  return takeOfAll(ask.all);
}

/** Takes one token for trying a code, by client address. */
export function takeTry(
  context: LimitContext,
  trusted: TrustedProxies,
  buckets: CodeBuckets = CODE_BUCKETS,
): CodeTake {
  return buckets.try.address.take(limitKey(context, trusted));
}

/** Takes one token for trying a code from everyone's budget: of a try in a browser that asked for one. */
export function takeTryOfAll(buckets: CodeBuckets = CODE_BUCKETS): CodeTake {
  return takeOfAll(buckets.try.all);
}

/**
 * How many bytes of large bodies this process holds at once: a form is read into memory whole, on a server the
 * services share (`readUploadForm` of ./upload.ts), and takes about three times its size while it is parsed. Room
 * for one picture or PDF at the largest its kind may be, or for several of a phone's photographs; a recording may be
 * larger and is taken when nothing else is held. One room for every upload of `app`: an application's files, held
 * by the client address, and every other upload, held by the person (docs/hardening.md, review H7, files).
 */
export const LARGE_BODIES_AT_ONCE = 28_311_552;

/** The large bodies being read: their bytes in all, and whom they come from. */
export class LargeBodies {
  readonly #most: number;
  #held = 0;
  readonly #from = new Set<string>();

  constructor(most: number = LARGE_BODIES_AT_ONCE) {
    this.#most = most;
  }

  /**
   * Makes room for a body of `bytes` from `key`, one at a time for each: gives what lets the room go, or
   * `undefined` when there is none. Slow senders of one address hold one place and not every place. A body larger
   * than the whole room is taken when nothing else is held, and nothing beside it until it is let go: refused, it
   * would be refused for ever. How large a body may be at all is the caller's to say.
   */
  hold(key: string, bytes: number): (() => void) | undefined {
    if (this.#from.has(key)) return undefined;
    if (this.#held > 0 && this.#held + bytes > this.#most) return undefined;
    this.#from.add(key);
    this.#held += bytes;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.#from.delete(key);
      this.#held -= bytes;
    };
  }
}

/** The large bodies of this process. */
export const LARGE_BODIES: LargeBodies = new LargeBodies();
