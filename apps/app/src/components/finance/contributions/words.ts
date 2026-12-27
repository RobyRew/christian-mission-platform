/**
 * The words of the contributions (docs/slices/P1-22.md, 3.6): the chips, the sums, who marked a row and when, and the
 * line after a mark. A sum is written without a fraction it does not have, and sums of several currencies stand side by
 * side.
 */
import type { ContributionRow, ContributionState, Money } from '@platform/apply/trip/contributions';
import { siteDateLocale } from '@platform/i18n/dates';
import { type Locale, type MessageKey, plural, type Translate } from '@platform/i18n';

import { countText } from '../../applications/words.ts';
import { dayOf } from '../../audit/words.ts';
import { dayText } from '../../today/words.ts';
import { plainMoneyText } from '../../trip/words.ts';

export const CHIPS: Readonly<Record<ContributionState, MessageKey>> = {
  pending: 'contributions.chip.pending',
  paid: 'contributions.chip.paid',
  scholarship: 'contributions.chip.scholarship',
  waived: 'contributions.chip.waived',
};

/** What an empty chip says. */
export const NOBODY: Readonly<Record<ContributionState, MessageKey>> = {
  pending: 'contributions.none.pending',
  paid: 'contributions.none.paid',
  scholarship: 'contributions.none.scholarship',
  waived: 'contributions.none.waived',
};

export const nameOf = ({
  givenName,
  familyName,
}: Pick<ContributionRow, 'givenName' | 'familyName'>): string => `${givenName} ${familyName}`;

export function moneyIn(locale: Locale, currency: string, amountMinor: number): string {
  return plainMoneyText(locale, { currency, amountMinor });
}

/** "1,000 RON and 120 EUR": the sums of `amounts`, one for each currency. */
export function togetherText(locale: Locale, amounts: readonly Money[]): string {
  const sums = new Map<string, number>();
  for (const { currency, amountMinor } of amounts) {
    sums.set(currency, (sums.get(currency) ?? 0) + amountMinor);
  }
  return new Intl.ListFormat(siteDateLocale(locale), { type: 'conjunction' }).format(
    [...sums]
      .sort(([one], [other]) => one.localeCompare(other))
      .map(([currency, amountMinor]) => moneyIn(locale, currency, amountMinor)),
  );
}

const onDay = (locale: Locale, at: Date): string => dayText(locale, dayOf(at));

/** "Reminded 1 June", "Reminded today"; nothing for whoever was never reminded. */
export function remindedText(
  t: Translate,
  locale: Locale,
  at: Date | undefined,
  now: Date,
): string | undefined {
  if (at === undefined) return undefined;
  return dayOf(at) === dayOf(now)
    ? t('contributions.remindedToday')
    : t('contributions.reminded', { day: onDay(locale, at) });
}

/** "Marked by Teo Example, 8 June". */
export function markedText(
  t: Translate,
  locale: Locale,
  { setBy }: ContributionRow,
): string | undefined {
  return setBy === null
    ? undefined
    : t('contributions.markedBy', { name: nameOf(setBy), day: onDay(locale, setBy.at) });
}

/** "3 people are marked paid, 1,500 RON.", or one of them by name. */
export function paidText(t: Translate, locale: Locale, rows: readonly ContributionRow[]): string {
  const [first] = rows;
  const amounts = rows.flatMap(({ expected }) => (expected === null ? [] : [expected]));
  // A contribution of which nothing is asked was marked: there is no sum to say.
  if (first === undefined || amounts.length === 0) return t('trip.done.contribution');
  const amount = togetherText(locale, amounts);
  return rows.length === 1
    ? t('contributions.done.named', { name: nameOf(first), amount })
    : t(plural(locale, 'contributions.done.paid', rows.length), {
        count: countText(locale, rows.length),
        amount,
      });
}
