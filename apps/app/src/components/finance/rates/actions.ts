/**
 * The posts of the rates page (docs/slices/P3-03.md), run inside the page's transaction under
 * `expenses.review` through `@platform/season/finance/rates`, which refuses with a `FinanceError`. Each gives
 * the word of the line `?done=` shows after it. A post that names no action of the page is `UnknownAction`.
 */
import { enterRate, type RateField, readRateInput } from '@platform/season/finance/rates';
import type { Queryable } from '@platform/db/context';

import { UnknownAction } from '../../staff/form.ts';

/** The fields of the rate form, as the form names them. */
const RATE_FIELDS: readonly RateField[] = ['day', 'currency', 'rate', 'note', 'replaces'];

/**
 * A post of the rates page: `rate.enter` (a day's rate the bank did not give) and `rate.correct` (a new rate
 * that replaces the current one it names). Returns the action done.
 */
export async function performRateAction(
  client: Queryable,
  form: URLSearchParams,
): Promise<'rate.enter' | 'rate.correct'> {
  const action = form.get('action');
  if (action !== 'rate.enter' && action !== 'rate.correct') throw new UnknownAction();
  const values = Object.fromEntries(
    RATE_FIELDS.map((field) => [
      field,
      action === 'rate.enter' && field === 'replaces' ? '' : form.get(field),
    ]),
  ) as Record<RateField, unknown>;
  const input = readRateInput(values);
  if (action === 'rate.correct' && input.replaces === null) throw new UnknownAction();
  await enterRate(client, input);
  return action;
}
