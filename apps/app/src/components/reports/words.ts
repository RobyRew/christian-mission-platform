/**
 * The words and figures of the pages of statistics and the system panels (docs/slices/P2-13.md): a status, an
 * age band, a region, a country and a day in the reader's language. The words of the audit are in
 * components/audit/words.ts. Figures are written by `@platform/email/reports/format`, as the emails
 * write them.
 */
import { siteDateLocale } from '@platform/content/dates';
import type { AgeBand, SentStatus } from '@platform/db/reports/statistics';
import type { Locale, Translate } from '@platform/i18n';

import type { RegionNames } from './load.ts';

export { bytesText, nearText, numberText, shareText } from '@platform/email/reports/format';

export function statusText(t: Translate, status: SentStatus): string {
  return t(`applications.status.${status}`);
}

export function ageText(t: Translate, band: AgeBand): string {
  return t(`statistics.age.${band}`);
}

/** A region by its key in the reader's language; the empty key is "no region". */
export function regionText(
  t: Translate,
  regions: RegionNames,
  key: string,
  locale: Locale,
): string {
  if (key === '') return t('statistics.region.none');
  const name = regions.get(key);
  return name?.[locale] ?? name?.['en'] ?? key;
}

/** A country by its code in the reader's language; `ZZ` is "not known". */
export function countryText(t: Translate, code: string, locale: Locale): string {
  if (code === 'ZZ') return t('statistics.country.none');
  return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
}

/** The files of a kind (`image`, `pdf`) and a visibility (`public`, `private`) of the store. */
export function storageKindText(t: Translate, kind: string, visibility: string): string {
  const pdf = kind === 'pdf';
  if (visibility === 'public') {
    return t(pdf ? 'system.storage.pdf.public' : 'system.storage.image.public');
  }
  return t(pdf ? 'system.storage.pdf.private' : 'system.storage.image.private');
}

/** A referrer host as the counter keeps it: empty for no site, `other` past its bound. */
export function referrerText(t: Translate, host: string): string {
  if (host === '') return t('statistics.referrer.none');
  if (host === 'other') return t('statistics.referrer.other');
  return host;
}

/** A day `YYYY-MM-DD` as the locale writes a short date. */
export function dayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day `YYYY-MM-DD` with its month in full. */
export function longDayText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day `YYYY-MM-DD` with its year. */
export function dateText(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}
