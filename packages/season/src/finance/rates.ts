/**
 * Exchange rates and the conversion of expenses (docs/slices/P3-03.md, FIN-08, 07 §4). A rate is MDL per unit
 * of EUR, USD or RON on one day, kept as written: the bank's, stored by the job under the system context
 * `fx-rates`, or one a person enters or corrects under `expenses.review` held plainly, which the database
 * holds and the audit trail records. Each revision of an expense has its conversion into the season's base
 * currency, written by the database; the views recalculate amounts in another currency or at the rates of
 * another day without storing anything. Every function runs in its caller's transaction and sends raw SQL
 * with bound values only.
 */
import { isId } from '@platform/core/access/scopes';
import { organisationDay } from '@platform/core/season/time';
import type { Queryable } from '@platform/db/context';
import { recordChange } from '@platform/db/records';

import { FinanceError, refusing } from './errors.ts';
import {
  type Currency,
  CURRENCIES,
  isCurrency,
  type Money,
  readDay,
  readText,
  rowsOf,
} from './money.ts';

/** The currencies that have a rate: MDL is the unit the rates are written in. */
export const RATE_CURRENCIES = ['EUR', 'USD', 'RON'] as const;
export type RateCurrency = (typeof RATE_CURRENCIES)[number];

export function isRateCurrency(value: unknown): value is RateCurrency {
  return (RATE_CURRENCIES as readonly unknown[]).includes(value);
}

/** Where a stored rate came from: the National Bank of Moldova, or a person. */
export type RateSource = 'bnm' | 'entered';

/** Where a conversion's rate came from: `same` when no rate was needed, `none` when none was known. */
export type ConversionSource = 'same' | RateSource | 'none';

/** The longest note of an entered rate, in characters. */
export const RATE_NOTE_MOST = 500;

/** The days back the job looks for a day without a rate, today included (the slice's choice 7). */
export const RATE_DAYS_BACK = 7;

/** A rate as a person writes it: whole units and up to six decimals after a point or a comma. */
const RATE_FORM = /^([0-9]{1,5})(?:[.,]([0-9]{1,6}))?$/;

/**
 * The MDL per unit a person typed in `field`, as a decimal text with a point: `invalid` for a text that is no
 * rate, zero, or 100,000 and above.
 */
export function readRateValue(value: unknown, field = 'rate'): string {
  const written = typeof value === 'string' ? value.trim().replaceAll(' ', '') : '';
  const match = RATE_FORM.exec(written);
  if (match === null) throw new FinanceError('invalid', [field]);
  const units = String(Number(match[1] ?? '0'));
  const decimals = (match[2] ?? '').replace(/0+$/, '');
  if (Number(units) === 0 && decimals === '') throw new FinanceError('invalid', [field]);
  return decimals === '' ? units : `${units}.${decimals}`;
}

/** The day after `day`, or before it for a negative `count`, `YYYY-MM-DD`. */
export function dayAfter(day: string, count = 1): string {
  const moment = new Date(`${day}T00:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + count);
  return moment.toISOString().slice(0, 10);
}

/** The day of `now` where the organisation is, `YYYY-MM-DD`. */
export const dayOf = organisationDay;

/** One stored rate. */
export interface FxRate {
  id: string;
  day: string;
  currency: RateCurrency;
  /** MDL per unit, as the database writes the number. */
  mdlPerUnit: string;
  source: RateSource;
  note: string | null;
  /** The rate this one corrects. */
  replaces: string | null;
  createdAt: Date;
  /** Whether it is the rate of its day now: no other replaces it. */
  current: boolean;
}

interface FxRateSqlRow {
  id: string;
  day: string;
  currency: RateCurrency;
  mdl_per_unit: string;
  source: RateSource;
  note: string | null;
  replaces: string | null;
  created_at: Date;
  current: boolean;
}

function rateOf(row: FxRateSqlRow): FxRate {
  return {
    id: row.id,
    day: row.day,
    currency: row.currency,
    mdlPerUnit: row.mdl_per_unit,
    source: row.source,
    note: row.note,
    replaces: row.replaces,
    createdAt: row.created_at,
    current: row.current,
  };
}

/** The first and the last day of the month `YYYY-MM`. */
export function monthDays(month: string): { from: string; to: string } {
  const from = `${month}-01`;
  const next = new Date(`${from}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: dayAfter(next.toISOString().slice(0, 10), -1) };
}

/** A month `YYYY-MM` an address names, or nothing for one it does not. */
export function readMonth(value: string | null): string | undefined {
  if (value === null || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)) return undefined;
  return value;
}

/**
 * Every rate of the days from `from` to `to`, the latest day first, each currency in its order, a day's
 * corrections after the rate they replace. Rates are the organisation's facts and name no person.
 */
export async function listRates(client: Queryable, from: string, to: string): Promise<FxRate[]> {
  return rowsOf<FxRateSqlRow>(
    await client.query(
      `select r.id::text as id, to_char(r.rate_on, 'YYYY-MM-DD') as day, r.currency,
              r.mdl_per_unit::text as mdl_per_unit, r.source, r.note, r.replaces::text as replaces,
              r.created_at,
              not exists (select from fx_rate n where n.replaces = r.id) as current
         from fx_rate r
        where r.rate_on between $1::date and $2::date
        order by r.rate_on desc, array_position(array['EUR', 'USD', 'RON'], r.currency), r.created_at`,
      [from, to],
    ),
  ).map(rateOf);
}

/** The current rate of each currency for `day`: the latest on or before it (the slice's choice 4). */
export async function ratesAt(
  client: Queryable,
  day: string,
): Promise<Partial<Record<RateCurrency, FxRate>>> {
  const found: Partial<Record<RateCurrency, FxRate>> = {};
  for (const currency of RATE_CURRENCIES) {
    const [row] = rowsOf<FxRateSqlRow>(
      await client.query(
        `select a.id::text as id, to_char(a.rate_on, 'YYYY-MM-DD') as day, $1::text as currency,
                a.mdl_per_unit::text as mdl_per_unit, a.source, r.note, r.replaces::text as replaces,
                r.created_at, true as current
           from fx_rate_at($1, $2::date) a
           join fx_rate r on r.id = a.id`,
        [currency, day],
      ),
    );
    if (row !== undefined) found[currency] = rateOf(row);
  }
  return found;
}

/** What a person enters: a rate of a day, or the correction of the rate it names. */
export interface RateInput {
  day: string;
  currency: RateCurrency;
  /** MDL per unit, a decimal text with a point. */
  rate: string;
  note: string;
  /** The rate this one corrects. */
  replaces: string | null;
}

/** The fields of the rate form, by their names in it. */
export type RateField = 'day' | 'currency' | 'rate' | 'note' | 'replaces';

/**
 * The values of the rate form: a day that exists, EUR, USD or RON, a rate above zero, a note on why it is
 * entered (07 §4 names the bank as the source; a person's rate says why), and the id of the rate it corrects
 * when it corrects one. `invalid` names every field at fault.
 */
export function readRateInput(input: Readonly<Record<RateField, unknown>>): RateInput {
  const faults: string[] = [];
  const attempt = <T>(read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      if (error instanceof FinanceError) faults.push(...(error.fields ?? []));
      else throw error;
      return undefined;
    }
  };
  const day = attempt(() => readDay(input.day, 'day'));
  const currency =
    typeof input.currency === 'string' && isRateCurrency(input.currency.trim().toUpperCase())
      ? (input.currency.trim().toUpperCase() as RateCurrency)
      : undefined;
  if (currency === undefined) faults.push('currency');
  const rate = attempt(() => readRateValue(input.rate));
  const note = attempt(() => readText(input.note, 'note', RATE_NOTE_MOST, { lines: true }));
  if ((note === null || note === undefined) && !faults.includes('note')) faults.push('note');
  const written = typeof input.replaces === 'string' ? input.replaces.trim().toLowerCase() : '';
  const replaces = written === '' ? null : isId(written) ? written : undefined;
  if (replaces === undefined) faults.push('replaces');
  if (
    faults.length > 0 ||
    day === undefined ||
    currency === undefined ||
    rate === undefined ||
    note === undefined ||
    note === null ||
    replaces === undefined
  ) {
    throw new FinanceError('invalid', [...new Set(faults)]);
  }
  return { day, currency, rate, note, replaces };
}

/**
 * Enters a rate, or the correction of the current rate of its day and currency, in a context made for
 * `expenses.review` held plainly; the database refuses anyone else (`not_found`), a day after tomorrow
 * (`invalid` on `day`), a first rate of a day that has one (`taken`) and a correction of a rate that is not
 * the current one (`stale`). The change is recorded in the audit trail. Returns the new rate's id.
 */
export async function enterRate(client: Queryable, input: RateInput): Promise<string> {
  const [row] = await refusing(async () =>
    rowsOf<{ id: string }>(
      await client.query(
        `insert into fx_rate (rate_on, currency, mdl_per_unit, note, replaces)
         values ($1::date, $2, $3::numeric, $4, $5::uuid)
         returning id::text as id`,
        [input.day, input.currency, input.rate, input.note, input.replaces],
      ),
    ),
  );
  if (row === undefined) throw new FinanceError('not_found');
  await recordChange(client, {
    action: input.replaces === null ? 'fx_rate.enter' : 'fx_rate.correct',
    entity: 'fx_rate',
    entityId: row.id,
    fields: [
      'rate_on',
      'currency',
      'mdl_per_unit',
      'note',
      ...(input.replaces === null ? [] : ['replaces']),
    ],
  });
  return row.id;
}

/** A day's rates as the bank gives them. */
export interface BankRate {
  currency: RateCurrency;
  /** MDL per unit, a decimal text with a point. */
  mdlPerUnit: string;
}

/**
 * The days from `today` back over `back` days that lack a current rate of any of the three currencies, the
 * oldest first: what the job asks the bank for. Read under the system context `fx-rates`.
 */
export async function daysWithoutRate(
  client: Queryable,
  today: string,
  back = RATE_DAYS_BACK,
): Promise<string[]> {
  const first = dayAfter(today, 1 - back);
  const rows = rowsOf<{ day: string; count: number }>(
    await client.query(
      `select to_char(rate_on, 'YYYY-MM-DD') as day, count(distinct currency)::integer as count
         from fx_rate
        where rate_on between $1::date and $2::date
        group by rate_on`,
      [first, today],
    ),
  );
  const complete = new Set(
    rows.filter((row) => row.count >= RATE_CURRENCIES.length).map((row) => row.day),
  );
  const days: string[] = [];
  for (let day = first; day <= today; day = dayAfter(day)) {
    if (!complete.has(day)) days.push(day);
  }
  return days;
}

/**
 * Stores the bank's rates of `day` under the system context `fx-rates`: a currency that has a rate of that
 * day already keeps it (the slice's choice 3). Each stored rate is recorded in the audit trail as the job's.
 * Returns how many were stored.
 */
export async function storeBankRates(
  client: Queryable,
  day: string,
  rates: readonly BankRate[],
): Promise<number> {
  let stored = 0;
  for (const rate of rates) {
    if (!isRateCurrency(rate.currency)) continue;
    const [row] = rowsOf<{ id: string }>(
      await client.query(
        `insert into fx_rate (rate_on, currency, mdl_per_unit)
         select $1::date, $2, $3::numeric
          where not exists (
                  select from fx_rate r where r.rate_on = $1::date and r.currency = $2
                )
         on conflict do nothing
         returning id::text as id`,
        [day, rate.currency, rate.mdlPerUnit],
      ),
    );
    if (row === undefined) continue;
    stored += 1;
    await recordChange(client, {
      action: 'fx_rate.fetch',
      entity: 'fx_rate',
      entityId: row.id,
      fields: ['rate_on', 'currency', 'mdl_per_unit'],
    });
  }
  return stored;
}

/** The conversion of one revision of an expense into its season's base currency, as the database keeps it. */
export interface Conversion {
  base: Currency;
  /** The amount in the base currency; null while no rate is known. */
  baseMinor: number | null;
  /** Units of the base currency per unit of the original, to ten decimals. */
  rate: string | null;
  /** The day of the rates used. */
  rateOn: string | null;
  source: ConversionSource;
  /** The rate of the day was not known yet: a later rate may change it (the slice's choice 4). */
  provisional: boolean;
}

/** A revision of an expense, by its expense and number. */
export interface RevisionKey {
  expense: string;
  number: number;
}

/**
 * The stored conversion of each revision of `keys` the context reaches, by `expense:number`; a revision it
 * does not reach is left out.
 */
export async function readConversions(
  client: Queryable,
  keys: readonly RevisionKey[],
): Promise<Map<string, Conversion>> {
  const found = new Map<string, Conversion>();
  const wanted = keys.filter((key) => isId(key.expense));
  if (wanted.length === 0) return found;
  const rows = rowsOf<{
    expense: string;
    number: number;
    base_currency: Currency;
    base_minor: string | null;
    rate: string | null;
    rate_on: string | null;
    source: ConversionSource;
    provisional: boolean;
  }>(
    await client.query(
      `select k.expense_id::text as expense, k.number, k.base_currency, k.base_minor::text as base_minor,
              k.rate::text as rate, to_char(k.rate_on, 'YYYY-MM-DD') as rate_on, k.source, k.provisional
         from expense_rate k
         join unnest($1::uuid[], $2::integer[]) as w(expense, number)
           on w.expense = k.expense_id and w.number = k.number`,
      [wanted.map((key) => key.expense), wanted.map((key) => key.number)],
    ),
  );
  for (const row of rows) {
    found.set(`${row.expense}:${String(row.number)}`, {
      base: row.base_currency,
      baseMinor: row.base_minor === null ? null : Number(row.base_minor),
      rate: row.rate === null ? null : trimRate(row.rate),
      rateOn: row.rate_on,
      source: row.source,
      provisional: row.provisional,
    });
  }
  return found;
}

/** A rate without the zeros its last decimals carry. */
export function trimRate(rate: string): string {
  return rate.includes('.') ? rate.replace(/0+$/, '').replace(/\.$/, '') : rate;
}

/** An amount recalculated for a view: nothing stored changes. */
export interface Converted {
  /** The amount in the currency asked; null when a rate is missing. */
  money: Money | null;
  /** Units of the currency asked per unit of the original. */
  rate: string | null;
  rateOn: string | null;
  source: ConversionSource;
  provisional: boolean;
}

/** One amount to recalculate: what was spent and the day whose rates it takes. */
export interface ToConvert {
  key: string;
  money: Money;
  day: string;
}

/**
 * Each of `items` in `currency` at the rates of its day (07 §4: through MDL at one day's rates), by key. A
 * view at the rates of another day gives that day to every item.
 */
export async function convertAll(
  client: Queryable,
  items: readonly ToConvert[],
  currency: Currency,
): Promise<Map<string, Converted>> {
  const found = new Map<string, Converted>();
  if (items.length === 0) return found;
  if (!isCurrency(currency)) throw new FinanceError('invalid', ['in']);
  const rows = rowsOf<{
    key: string;
    amount_minor: string | null;
    rate: string | null;
    rate_on: string | null;
    source: ConversionSource;
    provisional: boolean;
  }>(
    await client.query(
      `select i.key, c.amount_minor::text as amount_minor, c.rate::text as rate,
              to_char(c.rate_on, 'YYYY-MM-DD') as rate_on, c.source, c.provisional
         from unnest($1::text[], $2::bigint[], $3::text[], $4::date[]) as i(key, amount, currency, day)
        cross join lateral fx_convert(i.amount, i.currency, $5, i.day) c`,
      [
        items.map((item) => item.key),
        items.map((item) => item.money.amountMinor),
        items.map((item) => item.money.currency),
        items.map((item) => item.day),
        currency,
      ],
    ),
  );
  for (const row of rows) {
    found.set(row.key, {
      money: row.amount_minor === null ? null : { amountMinor: Number(row.amount_minor), currency },
      rate: row.rate === null ? null : trimRate(row.rate),
      rateOn: row.rate_on,
      source: row.source,
      provisional: row.provisional,
    });
  }
  return found;
}

/** What a view of amounts asks: the currency shown and the day whose rates are used. */
export interface ConversionAsk {
  /** The currency shown; the base currency when not asked. */
  in: Currency | undefined;
  /** The day whose rates are used; each expense's stored day when not asked. */
  at: string | undefined;
}

/**
 * The ask an address gives (`?in=` and `?at=`): a currency of the four, and a day that exists and is not
 * after tomorrow; anything else is no ask.
 */
export function conversionAskOf(parameters: URLSearchParams, today: string): ConversionAsk {
  const currency = parameters.get('in')?.toUpperCase() ?? null;
  const at = parameters.get('at');
  let day: string | undefined;
  try {
    day = at === null || at === '' ? undefined : readDay(at, 'at');
  } catch {
    day = undefined;
  }
  return {
    in: isCurrency(currency) ? currency : undefined,
    at: day !== undefined && day <= dayAfter(today) ? day : undefined,
  };
}

/** An expense's figure in every one of the four currencies, at the rates of one day. */
export interface ExpenseConversion {
  /** What the database keeps for its current revision; none for one it does not reach. */
  stored: Conversion | undefined;
  /** The day whose rates the table uses: the one asked, else the stored rate's, else the day spent. */
  day: string;
  /** Whether `day` is the one the address asked. */
  asked: boolean;
  /** The amount in each of the four currencies, the original's own first. */
  shown: (Converted & { currency: Currency })[];
}

/**
 * The conversion of the current revision of an expense the context reaches, and its amount in each of the
 * four currencies at the rates of `at`, or of the stored rate's day.
 */
export async function expenseConversion(
  client: Queryable,
  expense: { id: string; current: { number: number; money: Money; spentOn: string } },
  at: string | undefined,
): Promise<ExpenseConversion> {
  const conversions = await readConversions(client, [
    { expense: expense.id, number: expense.current.number },
  ]);
  const stored = conversions.get(`${expense.id}:${String(expense.current.number)}`);
  const day = at ?? stored?.rateOn ?? expense.current.spentOn;
  const order = [
    expense.current.money.currency,
    ...CURRENCIES.filter((currency) => currency !== expense.current.money.currency),
  ];
  const shown: (Converted & { currency: Currency })[] = [];
  for (const currency of order) {
    const converted = await convertAll(
      client,
      [{ key: currency, money: expense.current.money, day }],
      currency,
    );
    const one = converted.get(currency);
    if (one !== undefined) shown.push({ ...one, currency });
  }
  return { stored, day, asked: at !== undefined, shown };
}
