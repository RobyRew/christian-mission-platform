/**
 * The post of the rates page (docs/slices/P3-03.md; docs/slices/P1-23.md, section 5), run inside the page's transaction
 * under `expenses.review` through `@platform/season/finance/rates`, which refuses with a `FinanceError`. A post that names
 * another action is `UnknownAction`.
 */
import { FinanceError } from '@platform/season/finance/errors';
import { readDay } from '@platform/season/finance/money';
import {
  enterRate,
  listRates,
  RATE_CURRENCIES,
  type RateCurrency,
  type RateInput,
  readRateInput,
  readRateValue,
  trimRate,
} from '@platform/season/finance/rates';
import type { Queryable } from '@platform/db/context';

import { UnknownAction } from '../../staff/form.ts';

/** The action of the form of a day. */
export const RATE_DAY = 'rate.day';
/** The field that holds the rate of a currency, and the one with the id of the rate that stood there. */
export const rateField = (currency: RateCurrency): string => `rate-${currency}`;
export const replacesField = (currency: RateCurrency): string => `replaces-${currency}`;

/** What a post of the rates wrote: the day, and how many of its rates. */
export interface RatesDone {
  day: string;
  written: number;
}

/**
 * `rate.day`: the rates of one day as they stand in its form, with one reason for what was changed. A rate that was
 * changed becomes the correction of the one it stood for (`replaces-<currency>`); one that was not there is entered; one
 * that is as it was is left alone, and so is an empty field where nothing stood. All of them are written or none.
 *
 * Refused: `invalid` by field (an empty one where a rate stood; a new day without any rate, at the first of them),
 * `stale` when somebody corrected the rate meanwhile, and what `enterRate` refuses.
 */
export async function performRateAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<RatesDone> {
  if (form.get('action') !== RATE_DAY) throw new UnknownAction();
  const day = readDay(form.get('day'), 'day');
  const kept = await listRates(client, day, day);
  const faults = new Set<string>();
  const wanted: RateInput[] = [];
  let stood = false;
  for (const currency of RATE_CURRENCIES) {
    const typed = form.get(rateField(currency)) ?? '';
    const replaces = form.get(replacesField(currency)) ?? '';
    const before = kept.find(
      (rate) => rate.current && rate.id === replaces && rate.currency === currency,
    );
    if (replaces !== '' && before === undefined) throw new FinanceError('stale');
    stood ||= before !== undefined;
    if (before === undefined && typed.trim() === '') continue;
    try {
      const rate = readRateValue(typed, rateField(currency));
      if (before !== undefined && trimRate(before.mdlPerUnit) === rate) continue;
      wanted.push(readRateInput({ day, currency, rate, note: form.get('note'), replaces }));
    } catch (error) {
      if (!(error instanceof FinanceError) || error.code !== 'invalid') throw error;
      for (const field of error.fields ?? []) faults.add(field);
    }
  }
  if (!stood && wanted.length === 0 && faults.size === 0) faults.add(rateField(RATE_CURRENCIES[0]));
  if (faults.size > 0) throw new FinanceError('invalid', [...faults]);
  for (const input of wanted) await enterRate(client, input);
  return { day, written: wanted.length };
}
