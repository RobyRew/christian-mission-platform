/**
 * The source of the daily rates (docs/slices/P3-03.md, choice 7; 07 §4): the National Bank of Moldova's
 * official list of a day, MDL per unit of each currency, asked by the worker's `fx-rates` job.
 *
 * - `FX_RATES_URL`: the address of a day's list, `https://` (or `http://` on the machine itself, where the
 *   stand-in answers), holding `{date}` where the day goes as `DD.MM.YYYY`. Without it the job does not run
 *   and the rates are entered by hand.
 *
 * The list read is the bank's XML form: a `ValCurs` element whose `Date` attribute is the day, holding one
 * `Valute` element per currency with `CharCode`, `Nominal` (the units the value is for) and `Value` (MDL,
 * with a comma or a point). Only EUR, USD and RON are taken; anything else in it is left alone.
 */
import { LOOPBACK_HOSTS } from '@platform/core/origin';
import { type Environment, SettingsError } from '@platform/core/settings';

import { type BankRate, isRateCurrency, type RateCurrency } from './rates.ts';

/** Where the daily list is asked. */
export interface RateSourceSettings {
  /** The address, holding `{date}`. */
  address: string;
}

/** The place of the day in the address. */
export const DATE_MARK = '{date}';

function addressOk(value: string): boolean {
  if (!value.includes(DATE_MARK)) return false;
  let url: URL;
  try {
    url = new URL(value.replace(DATE_MARK, '01.01.2026'));
  } catch {
    return false;
  }
  const reachable =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
  return reachable && url.username === '' && url.password === '';
}

/**
 * The worker's setting: nothing when it is not set; `SettingsError` naming `FX_RATES_URL` when it is set out
 * of form.
 */
export function readRateSourceSettings(env: Environment): RateSourceSettings | undefined {
  const value = env['FX_RATES_URL']?.trim() ?? '';
  if (value === '') return undefined;
  if (!addressOk(value)) throw new SettingsError(['FX_RATES_URL']);
  return { address: value };
}

/** The address of the list of `day` (`YYYY-MM-DD`). */
export function rateAddress(settings: RateSourceSettings, day: string): string {
  const [year, month, date] = day.split('-');
  return settings.address.replace(DATE_MARK, `${date ?? ''}.${month ?? ''}.${year ?? ''}`);
}

/** A day's list as it was read: the day it states, and the three currencies' rates it holds. */
export interface DailyRates {
  /** The day the list states, `YYYY-MM-DD`; null when it states none in form. */
  day: string | null;
  rates: BankRate[];
}

/** The longest answer read, in characters: the bank's list of a day is a few kilobytes. */
const MOST_ANSWER = 1_000_000;

function textOf(block: string, element: string): string | undefined {
  const match = new RegExp(`<${element}>\\s*([^<]*?)\\s*</${element}>`).exec(block);
  return match?.[1];
}

/** A number of the list (`19,6543` or `19.6543`) as a decimal text with a point; nothing when out of form. */
function decimalOf(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const written = value.replace(',', '.');
  return /^[0-9]{1,6}(?:\.[0-9]{1,8})?$/.test(written) ? written : undefined;
}

/** `value` MDL for `nominal` units, per unit, to six decimals. */
function perUnit(value: string, nominal: number): string {
  if (nominal === 1) return value;
  return (Number(value) / nominal).toFixed(6);
}

/** `YYYY-MM-DD` when it names a day of the calendar; nothing for `2026-02-31` and the like. */
function calendarDay(year: string, month: string, date: string): string | undefined {
  const text = `${year}-${month}-${date}`;
  const moment = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(moment.getTime()) || moment.toISOString().slice(0, 10) !== text
    ? undefined
    : text;
}

/**
 * The day and the EUR, USD and RON rates of a list in the bank's XML form. A currency whose value or nominal
 * is out of form, zero, or too large is left out; a currency named twice keeps its first.
 *
 * A list that states a day the calendar does not have (`31.02.2026`) is malformed, and refused with a
 * `RateSourceError` of reason `form`: its day was checked for its digits only, and the job filed the round's
 * rates under `2026-02-31`, which the database then refused in the transaction of the whole round
 * (hardening review H5, P3-03.5).
 */
export function parseDailyRates(text: string): DailyRates {
  const stated = /<ValCurs[^>]*\bDate="([0-9]{2})\.([0-9]{2})\.([0-9]{4})"/.exec(text);
  let day: string | null = null;
  if (stated !== null) {
    day = calendarDay(stated[3] ?? '', stated[2] ?? '', stated[1] ?? '') ?? null;
    if (day === null) throw new RateSourceError('form');
  }
  const rates: BankRate[] = [];
  const seen = new Set<RateCurrency>();
  for (const match of text.matchAll(/<Valute\b[^>]*>([\s\S]*?)<\/Valute>/g)) {
    const block = match[1] ?? '';
    const code = textOf(block, 'CharCode')?.toUpperCase();
    if (!isRateCurrency(code) || seen.has(code)) continue;
    const value = decimalOf(textOf(block, 'Value'));
    const nominal = Number(textOf(block, 'Nominal') ?? '1');
    if (value === undefined || !Number.isSafeInteger(nominal) || nominal < 1) continue;
    const mdlPerUnit = perUnit(value, nominal);
    if (Number(mdlPerUnit) <= 0 || Number(mdlPerUnit) >= 100_000) continue;
    seen.add(code);
    rates.push({ currency: code, mdlPerUnit });
  }
  return { day, rates };
}

/** What the job needs of a fetch: the platform's own `fetch` or the stand-in below. */
export type RateFetcher = (
  address: string,
  init: { signal: AbortSignal; headers: Record<string, string>; redirect: 'error' },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/**
 * Why a day's list was not read: an answer other than 2xx, no answer in time (or a redirect), an answer too
 * long, or a list out of form (a stated day the calendar does not have).
 */
export class RateSourceError extends Error {
  readonly reason: 'status' | 'network' | 'size' | 'form';

  constructor(reason: 'status' | 'network' | 'size' | 'form') {
    super(`The list of rates was not read: ${reason}`);
    this.name = 'RateSourceError';
    this.reason = reason;
  }
}

/** How long one request may take, in milliseconds. */
export const RATE_TIMEOUT_MS = 15_000;

/**
 * Asks the source for the list of `day` and reads it; a `RateSourceError` when it cannot. The address names
 * the day only; nothing of a person goes out.
 *
 * A redirect is an error (`redirect: 'error'`, as the platform's other outbound calls ask): the fetch
 * followed it by default, so a 3xx of the configured host had the job ask any other host, plain `http` on
 * one off the machine included, and store its answer as the bank's (hardening review H5, P3-03.3).
 */
export async function fetchDailyRates(
  settings: RateSourceSettings,
  day: string,
  fetcher: RateFetcher = fetch,
  timeoutMs = RATE_TIMEOUT_MS,
): Promise<DailyRates> {
  let answer: Awaited<ReturnType<RateFetcher>>;
  try {
    answer = await fetcher(rateAddress(settings, day), {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/xml, text/xml' },
      redirect: 'error',
    });
  } catch {
    throw new RateSourceError('network');
  }
  if (!answer.ok) throw new RateSourceError('status');
  let text: string;
  try {
    text = await answer.text();
  } catch {
    throw new RateSourceError('network');
  }
  if (text.length > MOST_ANSWER) throw new RateSourceError('size');
  return parseDailyRates(text);
}

/** A day's list written in the bank's XML form, as the stand-in answers it. */
export function dailyRatesXml(
  day: string,
  rates: Readonly<Partial<Record<RateCurrency, string>>>,
): string {
  const [year, month, date] = day.split('-');
  const entries = Object.entries(rates)
    .map(
      ([code, value]) =>
        `<Valute><CharCode>${code}</CharCode><Nominal>1</Nominal><Value>${value.replace('.', ',')}</Value></Valute>`,
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?><ValCurs Date="${date ?? ''}.${month ?? ''}.${year ?? ''}" name="Official exchange rate">${entries}</ValCurs>`;
}

/**
 * The stand-in of the source for the tests: it answers each day of `days` with its rates in the bank's form,
 * and any other day with 404. The day is read from the address as `rateAddress` writes it.
 */
export function rateStandIn(
  days: Readonly<Record<string, Readonly<Partial<Record<RateCurrency, string>>>>>,
): RateFetcher {
  return (address) => {
    const match = /([0-9]{2})\.([0-9]{2})\.([0-9]{4})/.exec(address);
    const day = match === null ? '' : `${match[3] ?? ''}-${match[2] ?? ''}-${match[1] ?? ''}`;
    const rates = days[day];
    return Promise.resolve({
      ok: rates !== undefined,
      status: rates === undefined ? 404 : 200,
      text: () => Promise.resolve(rates === undefined ? '' : dailyRatesXml(day, rates)),
    });
  };
}
