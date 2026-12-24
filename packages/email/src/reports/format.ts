/**
 * How the reports write a figure in a reader's language (docs/slices/P2-13.md; I18N-03): a whole number, a
 * share as a percentage, a size in bytes with the unit `Intl.NumberFormat` gives the locale, a moment near
 * now by its day and hour. The panel's
 * pages and the two emails write figures through these alone.
 */
import type { Locale } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/** A whole number as the locale writes it. */
export function numberText(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale).format(value);
}

/** A share of 1 as a percentage, with one decimal at most. */
export function shareText(locale: Locale, share: number): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
    share,
  );
}

/** A size in bytes in the largest unit of 1,000 that leaves at least 1, with one decimal at most. */
export function bytesText(locale: Locale, bytes: number): string {
  let value = Math.max(bytes, 0);
  let unit = 0;
  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: UNITS[unit] ?? 'byte',
    unitDisplay: 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1,
  }).format(value);
}

const DAY_MS = 86_400_000;

/**
 * A moment as `Today, 03:10` or `Yesterday, 03:10`, else by its date, read at `now`. In UTC, as every hour the
 * panel writes; what shows it names the zone.
 */
export function nearText(locale: Locale, at: Date, now: Date): string {
  const back = Math.floor(now.getTime() / DAY_MS) - Math.floor(at.getTime() / DAY_MS);
  const day =
    back === 0 || back === 1
      ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-back, 'day')
      : new Intl.DateTimeFormat(siteDateLocale(locale), {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }).format(at);
  const hour = new Intl.DateTimeFormat(siteDateLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(at);
  return `${day.charAt(0).toLocaleUpperCase(locale)}${day.slice(1)}, ${hour}`;
}
