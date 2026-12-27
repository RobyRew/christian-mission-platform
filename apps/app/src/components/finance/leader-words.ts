/**
 * The words of the money as its leader reads it (docs/slices/P1-23.md, section 4), where they are not those of ./words.ts:
 * an amount with its number first and its currency after it, as on the paper it is counted on, a day with its weekday,
 * and several days or names in one phrase.
 */
import { siteDateLocale } from '@platform/content/dates';
import { MINOR_DIGITS, type Money } from '@platform/season/finance/money';
import type { Locale } from '@platform/i18n';

import { dayHeading } from './words.ts';

/** An amount in two parts: the number, and the currency that stands after it, smaller where the number is large. */
export interface AmountParts {
  number: string;
  /** Nothing for a sign that the language writes before the number ("$12.00"): it is part of `number`. */
  currency: string | undefined;
}

/**
 * The parts of an amount. English writes a code before the number ("MDL 12.00"), which put the currency where the eye
 * looks for the sum: a code goes after it in every language. What leaves the envelope has a real minus sign.
 */
export function amountParts(locale: Locale, { amountMinor, currency }: Money): AmountParts {
  const parts = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: MINOR_DIGITS,
    maximumFractionDigits: MINOR_DIGITS,
  })
    .formatToParts(amountMinor / 10 ** MINOR_DIGITS)
    .map((part) => (part.type === 'minusSign' ? { ...part, value: '−' } : part));
  const at = parts.findIndex((part) => part.type === 'currency');
  const sign = parts[at]?.value ?? currency;
  const leads = at < parts.findIndex((part) => part.type === 'integer');
  if (leads && sign !== currency) {
    return { number: parts.map((part) => part.value).join(''), currency: undefined };
  }
  const number = parts
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
  return { number, currency: sign };
}

/** An amount in a line of words: "8,000.00 MDL". */
export function amountText(locale: Locale, money: Money): string {
  const { number, currency } = amountParts(locale, money);
  return currency === undefined ? number : `${number}\u00a0${currency}`;
}

/** An amount in a row, without its currency where the page says once which it is (`bare`). */
export function rowAmount(locale: Locale, money: Money, bare: boolean): string {
  return bare ? amountParts(locale, money).number : amountText(locale, money);
}

/** Several names, days or amounts in one phrase: "28 July and 5 August". */
export function listed(locale: Locale, words: readonly string[]): string {
  return new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(words);
}

/** The day over the expenses of that day, with its weekday: "Wednesday 4 August". */
export function weekdayHeading(locale: Locale, day: string, now: Date = new Date()): string {
  const weekday = new Intl.DateTimeFormat(siteDateLocale(locale), {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
  const written = `${weekday.charAt(0).toLocaleUpperCase(locale)}${weekday.slice(1)}`;
  return `${written}${locale === 'en' ? ' ' : ', '}${dayHeading(locale, day, now)}`;
}
