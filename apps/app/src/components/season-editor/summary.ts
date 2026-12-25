/**
 * What the closed rows of a season's page say (pages/admin/seasons/[season]/index.astro): its dates, the
 * age it says, the contribution of each region, the words of its states. Read without opening a row, so they are short.
 */
import { siteDateLocale } from '@platform/content/dates';
import { PUBLIC_STATES } from '@platform/core/season/states';
import type { Locale, Translate } from '@platform/i18n';
import { yearsText } from '@platform/i18n/dates';
import { CURRENCIES } from '@platform/season/finance/money';
import { isCurrency } from '@platform/season/input';
import type { Season, SeasonCost, SeasonWords } from '@platform/season/store';

import { textIn } from '../staff/words.ts';

import { amountText, dayText, languageName } from './words.ts';

/** The days of the mission, "2–13 August 2027", or that there are none yet. */
export function datesText(t: Translate, locale: Locale, season: Season): string {
  const { startsOn, endsOn } = season;
  if (startsOn === null) return t('season.list.noDates');
  if (endsOn === null) return dayText(locale, startsOn);
  return new Intl.DateTimeFormat(siteDateLocale(locale), {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).formatRange(new Date(`${startsOn}T00:00:00Z`), new Date(`${endsOn}T00:00:00Z`));
}

/**
 * The age the season says, or that it says none. The lowest age that is taken is not named here: it stands in its
 * own field alone (docs/slices/P1-22.md, P-297).
 */
export function agesText(t: Translate, locale: Locale, season: Season): string {
  return season.statedAge === null
    ? t('season.ages.none')
    : t('season.fromAge', { age: yearsText(season.statedAge, locale) });
}

/** What one region is asked for: an amount with its note, a voluntary contribution, or nothing set. */
export function costText(t: Translate, locale: Locale, cost: SeasonCost | undefined): string {
  if (cost === undefined) return t('season.cost.none');
  const note = cost.note === null ? '' : textIn(cost.note, locale);
  if (cost.amountMinor === null || cost.currency === null) {
    return note === '' ? t('season.cost.isVoluntary') : note;
  }
  const amount = amountText(locale, cost.amountMinor, cost.currency);
  return note === '' ? amount : `${amount} · ${note}`;
}

/** Every region's contribution on one line: "€100 · $300 · 1 voluntary · 1 not set". */
export function costsText(
  t: Translate,
  locale: Locale,
  rows: readonly { cost: SeasonCost | undefined }[],
): string {
  const amounts: string[] = [];
  let voluntary = 0;
  let unset = 0;
  for (const { cost } of rows) {
    if (cost === undefined) unset += 1;
    else if (cost.amountMinor === null || cost.currency === null) voluntary += 1;
    else amounts.push(amountText(locale, cost.amountMinor, cost.currency));
  }
  return [
    ...amounts,
    ...(voluntary > 0 ? [t('season.cost.countVoluntary', { count: String(voluntary) })] : []),
    ...(unset > 0 ? [t('season.cost.countUnset', { count: String(unset) })] : []),
  ].join(' · ');
}

/** The currencies the menu offers: the ones the platform's money knows, and one stored that is not. */
export function currencyChoices(chosen: string): string[] {
  const known: string[] = [...CURRENCIES];
  return chosen === '' || known.includes(chosen) ? known : [...known, chosen];
}

/** A currency as the menu names it: its code, which is what the site writes, and its name. */
export function currencyText(locale: Locale, currency: string): string {
  const name = isCurrency(currency)
    ? new Intl.DisplayNames(locale, { type: 'currency' }).of(currency)
    : undefined;
  return name === undefined || name === currency ? currency : `${currency} · ${name}`;
}

const TRANSLATIONS = ['ro', 'es'] as const;

/** The languages in which the words of a state lack a text its English has. */
export function missingIn(words: SeasonWords | undefined): ('ro' | 'es')[] {
  if (words === undefined) return [];
  return TRANSLATIONS.filter(
    (language) =>
      (words.headline[language] ?? '') === '' ||
      (words.sentence !== null && (words.sentence[language] ?? '') === ''),
  );
}

/** How many states have words of their own, and in how many a language is missing. */
export function wordsText(t: Translate, words: readonly SeasonWords[]): string {
  const parts = [
    t('season.words.count', { count: String(words.length), total: String(PUBLIC_STATES.length) }),
  ];
  for (const language of TRANSLATIONS) {
    const count = words.filter((state) => missingIn(state).includes(language)).length;
    if (count > 0) {
      parts.push(
        t('season.words.missingIn', {
          language: languageName(t, language),
          count: String(count),
        }),
      );
    }
  }
  return parts.join(' · ');
}
