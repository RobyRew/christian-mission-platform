/**
 * What one unit of the budget's currency is in the others today, as the last line of Money says it (docs/slices/P1-23.md,
 * picture 32): "$1 is 17.50 MDL, 4.55 RON". For the reader's eye alone: every sum is converted by the database.
 */
import { CURRENCIES, type Currency } from '@platform/season/finance/money';
import type { FxRate, RateCurrency } from '@platform/season/finance/rates';
import type { Locale, Translate } from '@platform/i18n';

/** The line, or nothing while a rate it needs is missing. A leu is too little to count by: the euro stands for it. */
export function rateLine(
  t: Translate,
  locale: Locale,
  base: Currency,
  rates: Partial<Record<RateCurrency, Pick<FxRate, 'mdlPerUnit'>>>,
): string | undefined {
  const unit = base === 'MDL' ? 'EUR' : base;
  const lei = (currency: Currency): number | undefined => {
    if (currency === 'MDL') return 1;
    const rate = Number(rates[currency]?.mdlPerUnit);
    return Number.isFinite(rate) && rate > 0 ? rate : undefined;
  };
  const one = lei(unit);
  if (one === undefined) return undefined;
  const others = CURRENCIES.filter((currency) => currency !== unit).flatMap((currency) => {
    const other = lei(currency);
    if (other === undefined) return [];
    const figure = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(one / other);
    return [`${figure}\u00a0${currency}`];
  });
  if (others.length === 0) return undefined;
  const single = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: unit,
    maximumFractionDigits: 0,
  }).format(1);
  return t('finance.money.rateIs', { unit: single, others: others.join(', ') });
}
