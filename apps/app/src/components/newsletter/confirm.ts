/**
 * The page of a newsletter confirmation link (docs/slices/P1-S3.md, decisions 11 and 15): what it draws for
 * each request, decided here so that the page only draws it.
 *
 * - `GET` changes nothing: a link with a token in form asks for one press (`ask`); one without is
 *   `incomplete`. Mail scanners open links, and a confirmation made by opening one would be made by a machine.
 * - `POST` takes one token of the process's bucket per network address (20 at once, 20 more an hour), then
 *   uses the token posted in the body through `confirm_newsletter` under the system context
 *   `newsletter-confirm`: `confirmed`, `expired` or `unknown`. The database failing is `unavailable`.
 *
 * Nothing logged names the address or the token.
 */
import {
  type LimitContext,
  limitKey,
  type TrustedProxies,
} from '@platform/core/http/client-address';
import { TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger, type Logger } from '@platform/core/log';
import { isLinkToken, useConfirmation } from '@platform/email/campaigns/confirm';
import { withContext } from '@platform/db/context';
import type pg from 'pg';

import { failureFields } from '../../database.ts';
import { FormRefusal, readForm } from '../../staff.ts';

/** The field of the page's form that carries the link's token. */
export const TOKEN_FIELD = 't';

/** The figures of decision 15: 20 posts at once per address, 20 more an hour. */
export const CONFIRM_LIMIT = { capacity: 20, refillPerSecond: 20 / 3600, maxKeys: 10_000 } as const;

/** A bucket with the figures of decision 15, on the clock `now` (milliseconds; the system clock by default). */
export function confirmBucket(now?: () => number): TokenBucket {
  return new TokenBucket({ ...CONFIRM_LIMIT, ...(now === undefined ? {} : { now }) });
}

/** The one bucket of this process. It is counted in memory only and empties at a restart. */
const CONFIRM_BUCKET: TokenBucket = confirmBucket();

const defaultLog = createLogger({ service: 'app' });

/** What the page draws, with its status. */
export type ConfirmState =
  | { view: 'ask'; status: 200; token: string }
  | { view: 'confirmed'; status: 200 }
  | { view: 'expired'; status: 410 }
  | { view: 'unknown'; status: 404 }
  | { view: 'incomplete'; status: 400 }
  | { view: 'limit'; status: 429; retryAfter: number }
  | { view: 'unavailable'; status: 503 };

export interface ConfirmContext extends LimitContext {
  readonly request: Request;
  readonly url: URL;
}

/**
 * What the page of a confirmation link draws for this request. `pool` is asked only for a post that passed the
 * token's form and the limit.
 */
export async function handleConfirm(
  context: ConfirmContext,
  services: { pool: () => pg.Pool; trustedProxies: TrustedProxies },
  options: { bucket?: TokenBucket; log?: Logger } = {},
): Promise<ConfirmState> {
  const log = options.log ?? defaultLog;
  if (context.request.method !== 'POST') {
    const token = context.url.searchParams.get(TOKEN_FIELD) ?? '';
    return isLinkToken(token)
      ? { view: 'ask', status: 200, token }
      : { view: 'incomplete', status: 400 };
  }

  let token: string;
  try {
    token = (await readForm(context.request, 1_024)).get(TOKEN_FIELD) ?? '';
  } catch (error) {
    if (error instanceof FormRefusal) return { view: 'incomplete', status: 400 };
    throw error;
  }
  if (!isLinkToken(token)) return { view: 'incomplete', status: 400 };

  const taken = (options.bucket ?? CONFIRM_BUCKET).take(limitKey(context, services.trustedProxies));
  if (!taken.allowed) {
    log.info('newsletter confirm refused', { reason: 'limit' });
    return { view: 'limit', status: 429, retryAfter: Math.max(1, taken.retryAfterSeconds) };
  }

  try {
    const outcome = await withContext(services.pool(), { system: 'newsletter-confirm' }, (client) =>
      useConfirmation(client, token),
    );
    log.info('newsletter confirm', { outcome });
    if (outcome === 'confirmed') return { view: 'confirmed', status: 200 };
    if (outcome === 'expired') return { view: 'expired', status: 410 };
    return { view: 'unknown', status: 404 };
  } catch (error) {
    log.error('newsletter confirm failed', failureFields(error));
    return { view: 'unavailable', status: 503 };
  }
}
