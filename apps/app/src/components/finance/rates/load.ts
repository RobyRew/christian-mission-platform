/**
 * What the pages of rates and conversions read (docs/slices/P3-03.md; FIN-08), each in one transaction
 * under `money.view`, the permission their routes were guarded by: the rates of a month and the converter of
 * the rates page, the shown amounts of the expense list, and the conversion of one expense. Rates are the
 * organisation's facts; a conversion is read as its expense is. Nothing here decides access beyond saying
 * whether the reader may also enter rates, which only decides whether the forms are drawn: each post is
 * guarded on its own and held by the database.
 */
import { type Actor, contextsFor } from '@platform/core/access/authorize';
import type { ExpenseRow } from '@platform/season/finance/expenses';
import {
  type Currency,
  isCurrency,
  type Money,
  readDay,
  readMinor,
} from '@platform/season/finance/money';
import {
  type ConversionAsk,
  type Conversion,
  type Converted,
  convertAll,
  dayAfter,
  dayOf,
  type ExpenseConversion,
  expenseConversion,
  type FxRate,
  listRates,
  monthDays,
  type RateCurrency,
  ratesAt,
  readConversions,
  readMonth,
} from '@platform/season/finance/rates';
import type pg from 'pg';

import { asStaff } from '../../../staff.ts';

/**
 * Whether the actor enters and corrects rates: `expenses.review` held plainly in some place (the slice's
 * choice 1). The database holds the same rule (`fx_rate_writer`).
 */
export function entersRates(actor: Actor): boolean {
  return contextsFor(actor, 'expenses.review').some((context) => context.conditions.length === 0);
}

/** The rates of one day: the current one of each currency, and all that were kept for it. */
export interface RateDay {
  day: string;
  current: Partial<Record<RateCurrency, FxRate>>;
  /** Every rate kept for the day, each correction after the rate it replaced. */
  all: FxRate[];
}

/** The rates of `rates` by day, the latest day first, as `listRates` orders them. */
export function rateDays(rates: readonly FxRate[]): RateDay[] {
  const days: RateDay[] = [];
  for (const rate of rates) {
    let day = days.find((each) => each.day === rate.day);
    if (day === undefined) {
      day = { day: rate.day, current: {}, all: [] };
      days.push(day);
    }
    day.all.push(rate);
    if (rate.current) day.current[rate.currency] = rate;
  }
  return days;
}

/** What the converter of the rates page asks: an amount in a currency, the currency wanted and the day. */
export interface ConverterAsk {
  money: Money;
  to: Currency;
  day: string;
}

/**
 * The converter's ask an address gives (`amount`, `from`, `to`, `on`): nothing when the address asks
 * nothing, `invalid` naming every field at fault otherwise.
 */
export function converterAskOf(parameters: URLSearchParams): ConverterAsk | undefined | string[] {
  const amount = parameters.get('amount');
  if (amount === null || amount.trim() === '') return undefined;
  const faults: string[] = [];
  let minor: number | undefined;
  try {
    minor = readMinor(amount, 'amount', { positive: true });
  } catch {
    faults.push('amount');
  }
  const from = parameters.get('from')?.toUpperCase() ?? '';
  const to = parameters.get('to')?.toUpperCase() ?? '';
  if (!isCurrency(from)) faults.push('from');
  if (!isCurrency(to)) faults.push('to');
  let day: string | undefined;
  try {
    day = readDay(parameters.get('on'), 'on');
  } catch {
    faults.push('on');
  }
  if (faults.length > 0 || minor === undefined || day === undefined) return faults;
  if (!isCurrency(from) || !isCurrency(to)) return faults;
  return { money: { amountMinor: minor, currency: from }, to, day };
}

export interface RatesPage {
  /** The month shown, `YYYY-MM`. */
  month: string;
  /** The month before and after it, for the page's links; none after the last a rate may have. */
  previous: string;
  next: string | undefined;
  today: string;
  /** The rate of each currency that counts today: the latest on or before it. */
  now: Partial<Record<RateCurrency, FxRate>>;
  days: RateDay[];
  /** Whether the reader enters and corrects rates: the forms are drawn. */
  canEnter: boolean;
  /** The converter's ask and answer, when the address asks it. */
  converter: { ask: ConverterAsk; answer: Converted | undefined } | undefined;
  /** The fields of the converter at fault, when the address asks it out of form. */
  converterFaults: string[];
}

/** The month before or after `month`. */
function monthNear(month: string, step: number): string {
  const moment = new Date(`${month}-01T00:00:00Z`);
  moment.setUTCMonth(moment.getUTCMonth() + step);
  return moment.toISOString().slice(0, 7);
}

/**
 * The rates of the month the address names (`?month=`, else the current one) and the converter's answer,
 * under `money.view`.
 */
export async function loadRatesPage(
  pool: pg.Pool,
  actor: Actor,
  parameters: URLSearchParams,
  now: Date,
): Promise<RatesPage> {
  const today = dayOf(now);
  const current = today.slice(0, 7);
  const asked = readMonth(parameters.get('month'));
  // A rate may be entered for tomorrow, which on the last day of a month is a day of the next one.
  const last = dayAfter(today).slice(0, 7);
  const month = asked !== undefined && asked <= last ? asked : current;
  const ask = converterAskOf(parameters);
  return asStaff(pool, actor, 'money.view', async (client) => {
    const { from, to } = monthDays(month);
    const days = rateDays(await listRates(client, from, to));
    let converter: RatesPage['converter'];
    if (ask !== undefined && !Array.isArray(ask)) {
      const answers = await convertAll(
        client,
        [{ key: 'ask', money: ask.money, day: ask.day }],
        ask.to,
      );
      converter = { ask, answer: answers.get('ask') };
    }
    const next = monthNear(month, 1);
    return {
      month,
      previous: monthNear(month, -1),
      next: next <= last ? next : undefined,
      today,
      now: await ratesAt(client, today),
      days,
      canEnter: entersRates(actor),
      converter,
      converterFaults: Array.isArray(ask) ? ask : [],
    };
  });
}

/** An expense of a list with what it is shown as. */
export interface ShownAmount {
  /** The stored conversion of its current revision. */
  stored: Conversion | undefined;
  /** The amount in the currency shown, at the stored day or at the day asked. */
  shown: Converted | undefined;
}

/** The amounts of a list of expenses: the currency shown, and each expense's figure in it, by id. */
export interface ShownAmounts {
  currency: Currency;
  /** The day asked, when the view is at the rates of one day. */
  at: string | undefined;
  byExpense: Map<string, ShownAmount>;
}

/**
 * Each expense of `rows` in the currency `ask.in` (else the base currency they were rated in, else the
 * default `base`): the stored figure when the view asks neither another currency nor another day, else the
 * amount recalculated at the stored rate's day, or at `ask.at`. Under `money.view`.
 */
export async function loadShownAmounts(
  pool: pg.Pool,
  actor: Actor,
  rows: readonly ExpenseRow[],
  ask: ConversionAsk,
  base: Currency,
): Promise<ShownAmounts> {
  return asStaff(pool, actor, 'money.view', async (client) => {
    const stored = await readConversions(
      client,
      rows.map((row) => ({ expense: row.id, number: row.current.number })),
    );
    const storedOf = (row: ExpenseRow): Conversion | undefined =>
      stored.get(`${row.id}:${String(row.current.number)}`);
    const currency = ask.in ?? rows.map(storedOf).find((each) => each !== undefined)?.base ?? base;
    const recalculated = rows.filter((row) => {
      const kept = storedOf(row);
      return ask.at !== undefined || kept?.base !== currency;
    });
    const converted = await convertAll(
      client,
      recalculated.map((row) => ({
        key: row.id,
        money: row.current.money,
        day: ask.at ?? storedOf(row)?.rateOn ?? row.current.spentOn,
      })),
      currency,
    );
    const byExpense = new Map<string, ShownAmount>();
    for (const row of rows) {
      const kept = storedOf(row);
      const again = converted.get(row.id);
      byExpense.set(row.id, {
        stored: kept,
        shown:
          again ??
          (kept === undefined
            ? undefined
            : {
                money:
                  kept.baseMinor === null
                    ? null
                    : { amountMinor: kept.baseMinor, currency: kept.base },
                rate: kept.rate,
                rateOn: kept.rateOn,
                source: kept.source,
                provisional: kept.provisional,
              }),
      });
    }
    return { currency, at: ask.at, byExpense };
  });
}

/**
 * The conversion of one expense the reader reaches and its amount in the four currencies at the stored
 * rate's day, or at `at`. Under `money.view`.
 */
export async function loadExpenseConversion(
  pool: pg.Pool,
  actor: Actor,
  expense: ExpenseRow,
  at: string | undefined,
): Promise<ExpenseConversion> {
  return asStaff(pool, actor, 'money.view', (client) => expenseConversion(client, expense, at));
}
