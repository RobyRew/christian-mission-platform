/**
 * What the page of the exchange rates is drawn from (docs/slices/P3-03.md; docs/slices/P1-23.md, section 5), at
 * `/money/rates` and at the address that takes its posts, `/admin/money/rates`.
 */
import type { Actor } from '@platform/core/access/authorize';

import { failure } from '../../staff/refusal.ts';
import { loadRatesPage, type RatesPage } from './load.ts';

/** The form of a new rate, among those a refused post may have come from; the others are named by their day. */
export const NEW_RATE = 'new';
/** The value of `?done=`, and the parameter with the day whose rates were saved. */
export const RATES_DONE = 'rates';
export const DAY_PARAMETER = 'day';

/** The page, or nothing when it could not be read, which is logged. */
export async function readRates(
  locals: App.Locals,
  actor: Actor,
  url: URL,
): Promise<RatesPage | undefined> {
  try {
    return await loadRatesPage(locals.services().pool, actor, url.searchParams, new Date());
  } catch (error) {
    failure(error, 'rates not read', { requestId: locals.requestId, page: 'money.rates' });
    return undefined;
  }
}
