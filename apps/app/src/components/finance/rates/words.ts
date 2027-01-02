/**
 * The words of rates and conversions (docs/slices/P3-03.md): a rate as the reader's language writes a
 * number, where a rate came from, what was changed on a day and why, and the sentence under a field at fault.
 */
import type { MessageKey, Translate } from '@platform/i18n';
import type { ConversionSource, FxRate } from '@platform/season/finance/rates';

/**
 * A rate (a decimal text with a point) as the reader's language writes it: with two decimals where they say all of it,
 * "19.40", else with four to six, as the bank writes them: "19.7390" beside "17.5424".
 */
export function rateText(locale: string, rate: string): string {
  const decimals = (rate.split('.')[1] ?? '').replace(/0+$/, '').length;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals > 2 ? 4 : 2,
    maximumFractionDigits: 6,
  }).format(Number(rate));
}

/** What was corrected or entered by hand on a day, a line for each, the earliest first, with the reason given. */
export function changesText(t: Translate, locale: string, rates: readonly FxRate[]): string[] {
  return rates.flatMap((rate) => {
    if (rate.note === null) return [];
    const before = rates.find(({ id }) => id === rate.replaces);
    return [
      before === undefined
        ? t('rates.hand', { currency: rate.currency, note: rate.note })
        : t('rates.was', {
            currency: rate.currency,
            rate: rateText(locale, before.mdlPerUnit),
            note: rate.note,
          }),
    ];
  });
}

/**
 * The line of a conversion's rate, `rate` units of `to` per unit of `from`, read the way round whose number
 * is one or more (1 USD is worth 17.0388 MDL rather than 1 MDL is worth 0.0586895791 USD), to four decimals
 * at least and six at most. The stored rate keeps its ten decimals; this is how it is read.
 */
export function rateLineText(
  t: Translate,
  locale: string,
  line: { from: string; to: string; rate: string },
): string {
  const value = Number(line.rate);
  const turned = value > 0 && value < 1;
  const shown = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 4,
    maximumFractionDigits: 6,
  }).format(turned ? 1 / value : value);
  return t('finance.conversion.rateLine', {
    from: turned ? line.to : line.from,
    rate: shown,
    to: turned ? line.from : line.to,
  });
}

const SOURCE_WORDS: Readonly<Record<ConversionSource, MessageKey>> = {
  bnm: 'finance.rates.source.bnm',
  entered: 'finance.rates.source.entered',
  same: 'finance.conversion.source.same',
  none: 'finance.conversion.source.none',
};

/** Where a rate or a conversion's rate came from, in words. */
export function sourceText(t: Translate, source: ConversionSource): string {
  return t(SOURCE_WORDS[source]);
}

/** What is wrong with a field of the form of a day, when the refusal names it. */
export function rateFaultText(
  t: Translate,
  faults: ReadonlySet<string>,
  field: string,
): string | undefined {
  if (!faults.has(field)) return undefined;
  if (field === 'day') return t('finance.rates.fault.day');
  return t(field === 'note' ? 'finance.rates.fault.note' : 'finance.rates.fault.rate');
}
