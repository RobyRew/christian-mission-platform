/**
 * The counter of the donate action (docs/slices/P1-10.md, part 2; docs/plan/04-security-privacy.md §4, point
 * 5): where the visitor came from, the country of the click, the limit per address and the count itself.
 *
 * One click is one more in the row of its day (UTC), its country and its referrer host; the database's
 * function writes it. The visitor's address is read for the limit, which lives in memory, and is stored and
 * logged nowhere. Nothing else about the visitor is read.
 */
import { DONATE_FROM } from '@platform/core/donate';
import {
  type LimitContext,
  limitKey,
  type TrustedProxies,
} from '@platform/core/http/client-address';
import { TokenBucket } from '@platform/core/http/rate-limit';
import type { Logger } from '@platform/core/log';
import type { Queryable } from '@platform/db/context';
import { isCountry } from '@platform/i18n';

import { failureFields, webDatabase } from './database.ts';
import type { WebSettings } from './settings.ts';

/**
 * A host as the counter stores it, the form `stat_counter` holds (migrations/0028_stat_counter.sql): lower
 * case, without a port, at most 253 characters. An IPv6 address is not one.
 */
const HOST = /^[a-z0-9.-]{1,253}$/;

/** `host` when the counter can store it and it is not the site's own; `undefined` otherwise. */
function otherHost(host: string, origin: string): string | undefined {
  return HOST.test(host) && host !== new URL(origin).hostname ? host : undefined;
}

/**
 * The host of the other site the visitor came from, as the `Referer` of the page's request names it, for the
 * address of the donate form (part 2, 3). `undefined` without the header, when it is not a web address, when
 * it is the site's own whatever its port, and when its host is not one the counter stores. `origin` is the
 * site's public origin.
 */
export function visitFrom(request: Request, origin: string): string | undefined {
  const referer = request.headers.get('referer');
  if (referer === null) return undefined;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  // The parser writes the host in lower case and keeps the port apart from it.
  return otherHost(url.hostname, origin);
}

/**
 * The host of the other site the visitor came from on a page that "Donate" leads to: the `Referer`'s, or else
 * the one the link carried in the address (`giveHref`), since on the visitor's second page the `Referer` is
 * this site's own. Held to the same form, as anyone may write an address.
 */
export function cameFrom(request: Request, url: URL, origin: string): string | undefined {
  return visitFrom(request, origin) ?? otherHost(url.searchParams.get(DONATE_FROM) ?? '', origin);
}

/**
 * `cameFrom` for the links to Donate that stand on every page whether or not a gift can be made there. `undefined`
 * where none is counted: the pages do not vary on `Referer` there (src/middleware.ts), so the host in the link would
 * reach the next visitor through a shared cache.
 */
export function countedFrom(
  request: Request,
  url: URL,
  settings: Pick<WebSettings, 'donate' | 'origin' | 'preview'>,
): string | undefined {
  return settings.donate === undefined && !settings.preview
    ? undefined
    : cameFrom(request, url, settings.origin);
}

/** The country of a click when no trusted proxy names one. ISO 3166-1 leaves the code to its users. */
export const UNKNOWN_COUNTRY = 'ZZ';

/** Whether the request comes from one of the trusted proxies. */
function fromTrustedProxy(context: LimitContext, trusted: TrustedProxies): boolean {
  try {
    return trusted.has(context.clientAddress);
  } catch {
    // The framework throws when its adapter gives no address for a request.
    return false;
  }
}

/**
 * The country of a request: the value of the header named by `WEB_COUNTRY_HEADER`, read only from a
 * trusted proxy, since anyone else may write what they like in it, and only when it is the code of a
 * country as `COUNTRIES` writes them. `ZZ` otherwise.
 */
export function countryOf(
  context: LimitContext,
  settings: Pick<WebSettings, 'countryHeader' | 'trustedProxies'>,
): string {
  const { countryHeader, trustedProxies } = settings;
  if (countryHeader === undefined || trustedProxies === undefined) return UNKNOWN_COUNTRY;
  if (!fromTrustedProxy(context, trustedProxies)) return UNKNOWN_COUNTRY;
  const value = context.request.headers.get(countryHeader);
  return isCountry(value) ? value : UNKNOWN_COUNTRY;
}

/**
 * The limit of part 2, 4: one address counts at most 20 clicks at once, and gets 20 more back evenly over an
 * hour; at most 10,000 addresses are held.
 */
export const DONATE_LIMIT = {
  capacity: 20,
  refillPerSecond: 20 / 3600,
  maxKeys: 10_000,
} as const;

/** A bucket with those figures, on the clock `now` (milliseconds; the system clock by default). */
export function donateBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...DONATE_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process. It empties at a restart. */
const BUCKET = donateBucket();

/** What the counter reads of a request: the context of the route holds all of it. */
export interface ClickContext extends LimitContext {
  readonly url: URL;
  readonly locals: {
    readonly settings: Pick<WebSettings, 'countryHeader' | 'origin' | 'trustedProxies'>;
    readonly requestId?: string;
  };
}

/** What a caller may put in place of the process's own: the tests do. */
export interface ClickOptions {
  /** The connection of the role `web_ro`; the process's pool by default. */
  database?: Queryable;
  /** The limit's bucket; the process's one by default. */
  bucket?: TokenBucket;
  /** Where a failure is logged. */
  log?: Logger;
}

/**
 * Counts one click of the donate action, when the site has a database and the address has not passed its
 * limit. The referrer host is the one the form's address carries, held to the same form again, since
 * anyone may write an address; one out of form counts as none.
 *
 * It never rejects, so that the route may leave it running beside its answer: a failure is one log line with
 * the error's name and code, never the address, the host or the country.
 */
export async function countClick(context: ClickContext, options: ClickOptions = {}): Promise<void> {
  const { settings, requestId } = context.locals;
  try {
    const database = options.database ?? webDatabase().pool?.();
    if (database === undefined) return;
    const bucket = options.bucket ?? BUCKET;
    if (!bucket.take(limitKey(context, settings.trustedProxies ?? new Set())).allowed) return;
    const from = otherHost(context.url.searchParams.get(DONATE_FROM) ?? '', settings.origin) ?? '';
    await database.query('select public.count_stat($1, $2, $3)', [
      'donate',
      countryOf(context, settings),
      from,
    ]);
  } catch (error) {
    (options.log ?? webDatabase().log).error('donate count failed', {
      ...(requestId === undefined ? {} : { requestId }),
      ...failureFields(error),
    });
  }
}
