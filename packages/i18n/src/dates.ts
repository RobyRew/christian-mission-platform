/**
 * How the platform writes a day and an hour. A module of its own, with no other import, so the browser
 * script of the home page's countdown takes it without the messages.
 */
import type { Locale } from './locales.ts';

/**
 * The `Intl` locale a day and an hour are written in, for a page, a file or an email in `locale`: English as
 * British English, so a day reads "15 July 2027" and an hour "10:00", as the design writes them (concept C,
 * D-44); Romanian and Spanish as they are, which already put the day first and use a 24-hour clock.
 */
export function siteDateLocale(locale: Locale): string {
  return locale === 'en' ? 'en-GB' : locale;
}

/**
 * A number of years with its word: "16 years", "16 ani", "16 años". The word is the language's own business:
 * Romanian writes "21 de ani" from twenty on.
 */
export function yearsText(years: number, locale: Locale): string {
  return new Intl.NumberFormat(siteDateLocale(locale), {
    style: 'unit',
    unit: 'year',
    unitDisplay: 'long',
  }).format(years);
}
